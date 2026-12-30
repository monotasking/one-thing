import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { SESSION_ID_PATTERN, type SessionCard, type SessionStatus } from '@onething/contract/session'
import { messagesOnBranch } from '@onething/contract/session-branch'
import { ownSettings, ownWorkdir, type FoldedMessage, type FoldedSession } from '@onething/contract/session-fold'
import type { Inline } from '@onething/contract/shapes'
import { ContractError } from '@onething/contract/contract-define'
import type { ExtRecord, PermissionDecision, SealedSessionRecord, SessionChannel, SessionKind, SessionOrigin } from '@onething/contract/session-records'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import type { ModelChoice, ModelMessage, SessionTask, TaskIdentity } from '@onething/contract/stages'
import type { Spaces } from '@onething/backend-next/space'
import { parseLedgerText, type Storage } from '@onething/backend-next/storage'
import { Session, type CompactionInput, type SendInput, type SessionDeps } from './session-commands.js'
import { currentToolCall } from '@onething/backend-next/toolkit'
import { branchOfRun, hopsInto } from './session-hops.js'
import type { HeldMessage, SendResult } from './session-delivery.js'
import { forkDestination, movedTo, recordsBeforeCall, type ForkPoint } from './session-fork.js'
import { relativeNames, relativeSource } from './session-relatives.js'
import { SessionIndex, cardOf, type SessionIndexRow } from './session-index.js'
import { SessionLedger, type SessionAppended } from './session-ledger.js'
import type { NoticeBoard, NoticeDraft, NoticeTarget } from './session-notices.js'
import { runOneShot } from './session-oneshot.js'
import { SessionSettings, registerCoreSettings, requireWorkdir, type SettingsChange } from './session-settings.js'
import type { SettingRow } from '@onething/contract/task'
import type { OneShotInput, OneShotResult, SessionSetting } from '@onething/backend-next/extension'

export interface CreateSessionInput {
  readonly id?: string
  readonly kind?: SessionKind
  readonly spaceId?: string
  readonly title?: string
  readonly workdir?: string
  readonly parentSessionId?: string
  readonly settings?: Readonly<Record<string, unknown>>
  readonly channel?: SessionChannel
  readonly origin?: SessionOrigin
  readonly fork?: ForkPoint
}

export interface SessionListFilter {
  readonly parent?: string
  readonly channel?: { readonly id: string; readonly peerId?: string }
  readonly spaceId?: string
}

interface ThreadPlace {
  readonly parentSessionId: string
  readonly ordinal: number
  readonly workdir: string | undefined
  readonly spaceId: string
}

export type SessionsListener = (info: SessionAppended) => void

type SessionsDeps = Omit<SessionDeps, 'index' | 'notices' | 'settings'> & { readonly defaultYolo: () => boolean; readonly spaces: Pick<Spaces, 'requireLive'> }

const TASK_INPUT_RECORDS = new Set<SealedSessionRecord['type']>(['session/configured'])
const NAME_RECORDS = new Set<SealedSessionRecord['type']>(['session/created', 'session/renamed', 'session/deleted', 'session/exited', 'session/reopened', 'message/user'])

export class Sessions implements NoticeBoard {
  private readonly open_ = new Map<string, Promise<Session>>()
  private readonly listeners = new Set<SessionsListener>()
  private readonly deps: SessionsDeps
  private readonly settings = new SessionSettings()
  private contributionRevision = 0
  private lineage: Promise<unknown> = Promise.resolve()
  private closed = false

  private constructor(private readonly storage: Storage, private readonly index: SessionIndex, deps: SessionsDeps) {
    this.deps = { ...deps, extensionsRevision: () => `${deps.extensionsRevision()}#${this.contributionRevision}` }
    registerCoreSettings(this.settings, {
      info: (spaceId, providerId, modelId) => deps.models.info(spaceId, providerId, modelId),
      resolveTools: (selection) => deps.toolkit.resolve(selection),
    })
    deps.handleSources.registerNamer(relativeNames(() => this.index.list()))
    deps.handleSources.register(relativeSource({
      rows: () => this.index.list(),
      fold: async (id) => (await this.require(id)).fold(),
      identity: async (id) => (await this.require(id)).task().identity,
      namesOf: (identity) => deps.handleSources.namesOf(identity),
      send: (from, id, input) => this.relay(from, id, input),
      stop: async (from, id) => (await this.require(id)).stopFor(from),
      receive: async (id, gift, arrival) => (await this.require(id)).receive(gift, arrival),
      texts: deps.texts,
    }))
  }

  registerSetting<Value>(setting: SessionSetting<Value>): () => void {
    const off = this.settings.register(setting)
    this.invalidate()
    return () => {
      off()
      this.invalidate()
    }
  }

  invalidate(sessionId?: string): void {
    if (sessionId !== undefined) {
      this.recompute(sessionId, (session) => { session.invalidate() })
      return
    }
    this.contributionRevision += 1
    for (const id of this.open_.keys()) this.recompute(id, (session) => { if (session.isLive()) session.task() })
  }

  private recompute(sessionId: string, again: (session: Session) => void): void {
    this.open_.get(sessionId)?.then(again).catch((err: unknown) => { this.deps.log.warn('session task recompute failed', { sessionId, err }) })
  }

  static async open(storage: Storage, deps: SessionsDeps): Promise<Sessions> {
    const index = await SessionIndex.load(storage)
    await index.reconcile()
    return new Sessions(storage, index, deps)
  }

  list(filter: SessionListFilter = {}): readonly SessionIndexRow[] {
    const { channel, spaceId } = filter
    const rows = this.index.list().filter((row) => (spaceId === undefined || row.meta.spaceId === spaceId)
      && (channel === undefined || (row.meta.channel?.id === channel.id && (channel.peerId === undefined || row.meta.channel.peer.id === channel.peerId))))
    if (filter.parent === undefined) return rows
    return rows
      .filter((row) => row.meta.parentSessionId === filter.parent)
      .sort((a, b) => (a.meta.ordinal ?? 0) - (b.meta.ordinal ?? 0))
  }

  async children(id: string): Promise<SessionCard[]> {
    this.requireExisting(id)
    return this.list({ parent: id }).filter((row) => !row.meta.deleted).map(cardOf)
  }

  async cards(filter: SessionListFilter = {}): Promise<SessionCard[]> {
    return this.list(filter).filter((row) => !row.meta.deleted).map(cardOf)
  }

  spaceOf(id: string): string {
    const row = this.index.get(id)
    if (row === null) throw new ContractError('SESSION_NOT_FOUND', `没有这个会话:${id}`)
    return row.meta.spaceId
  }

  channelOf(id: string): SessionChannel | null {
    const meta = this.index.get(id)?.meta
    const parent = meta?.parentSessionId === undefined ? undefined : this.index.get(meta.parentSessionId)?.meta
    return meta?.channel ?? parent?.channel ?? null
  }

  exists(id: string): boolean {
    return this.index.get(id) !== null || this.open_.has(id)
  }

  async readLedger(id: string, options: { after?: number } = {}): Promise<SealedSessionRecord[]> {
    return (await this.require(id)).records(options)
  }

  async appendRecord(id: string, record: ExtRecord): Promise<number> {
    return (await this.require(id)).appendExt(record)
  }

  /** 跑一轮不带会话的 loop（扩展 API `api.sessions.runOneShot` 的实现）。 */
  async runOneShot(input: OneShotInput): Promise<OneShotResult> {
    return runOneShot(this.deps, input)
  }

  async fold(id: string): Promise<FoldedSession> {
    return (await this.require(id)).fold()
  }

  async messagesOnBranch(id: string, asked?: string): Promise<FoldedMessage[]> {
    const fold = await this.fold(id)
    const branchId = asked ?? fold.currentBranchId
    if (!Object.hasOwn(fold.branches, branchId)) throw new ContractError('BRANCH_NOT_FOUND', `会话 ${id} 里没有分支 ${branchId}`)
    return messagesOnBranch(fold, branchId)
  }

  async task(id: string): Promise<SessionTask> {
    return (await this.require(id)).task()
  }

  async history(id: string, branchId?: string): Promise<{ readonly messages: ModelMessage[]; readonly seq: number }> {
    return (await this.require(id)).history(branchId)
  }

  async compact(id: string, input: CompactionInput): Promise<void> {
    await (await this.require(id)).compact(input)
  }

  async rename(id: string, title: string, by: 'user' | `ext:${string}`): Promise<void> {
    await (await this.require(id)).rename(title, by)
  }

  async stop(id: string, by: `ext:${string}`): Promise<boolean> {
    return (await this.require(id)).abort(by)
  }

  async delete(id: string): Promise<{ deleted: true; aborted: boolean }> {
    const session = await this.require(id)
    const aborted = await this.inLineage(() => session.stopForDeletion())
    await session.finishDeletion()
    return { deleted: true, aborted }
  }

  async deleteSpace(spaceId: string): Promise<void> {
    const rows = await this.inLineage(async () => this.list({ spaceId }).filter((row) => !row.meta.deleted))
    const threadsFirst = [...rows.filter((row) => row.meta.parentSessionId !== undefined), ...rows.filter((row) => row.meta.parentSessionId === undefined)]
    for (const row of threadsFirst) {
      if (this.closed) throw new Error(`后端在收尾,会话 ${row.meta.id} 起还没删`)
      try {
        const session = await this.open(row.meta.id)
        await this.inLineage(async () => (session.isLive() ? session.stopForDeletion() : false))
        await session.finishDeletion()
      } catch (err) {
        throw new Error(`会话 ${row.meta.id} 没删掉:${err instanceof Error ? err.message : String(err)}`, { cause: err })
      }
    }
  }

  configure(id: string, change: SettingsChange): Promise<{ settingRows: SettingRow[] }> {
    return this.inLineage(async () => (await this.require(id)).configure(change))
  }

  async send(id: string, input: SendInput): Promise<SendResult> {
    return (await this.require(id)).send(input)
  }

  async relay(from: string, id: string, input: SendInput): Promise<SendResult | HeldMessage> {
    const [sender, target] = await Promise.all([this.require(from), this.require(id)])
    const call = currentToolCall()
    const writingBranch = call?.sessionId === from ? branchOfRun(sender.fold(), call.runId) : null
    return target.relay(input, hopsInto(sender.standing(writingBranch ?? undefined), target.standing(input.branchId)))
  }

  async textOf(id: string, content: Inline): Promise<string> {
    if (typeof content === 'string') return content
    const blob = await (await this.require(id)).blob(content.ref.hash)
    return 'text' in blob ? blob.text : ''
  }

  async status(id: string): Promise<SessionStatus> {
    return (await this.require(id)).status()
  }

  async respondPermission(id: string, requestId: string, decision: PermissionDecision, by: `ext:${string}`): Promise<boolean> {
    return (await this.require(id)).respondPermission(requestId, decision, by)
  }

  async postNotice(to: NoticeTarget, notice: NoticeDraft): Promise<void> {
    if (!this.reachable(to.sessionId)) {
      this.deps.log.warn('notice dropped: target session missing or deleted', { to: to.sessionId, kind: notice.kind, from: notice.from.sessionId })
      return
    }
    const title = this.index.get(notice.from.sessionId)?.meta.title ?? null
    await (await this.open(to.sessionId)).postNotice(to.messageId, { ...notice, from: { ...notice.from, ...(title === null ? {} : { title }) } })
  }

  private reachable(id: string): boolean {
    return this.exists(id) && this.index.get(id)?.meta.deleted !== true
  }

  private require(id: string): Promise<Session> {
    this.requireExisting(id)
    return this.open(id)
  }

  private requireExisting(id: string): void {
    if (!this.exists(id)) throw new ContractError('SESSION_NOT_FOUND', `没有这个会话:${id}`)
  }

  onAppended(listener: SessionsListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  create(input: CreateSessionInput = {}): Promise<Session> {
    return this.inLineage(() => this.createNow(input))
  }

  private inLineage<T>(task: () => Promise<T>): Promise<T> {
    const next = this.lineage.then(task)
    this.lineage = next.catch(() => null)
    return next
  }

  private async createNow(input: CreateSessionInput): Promise<Session> {
    const id = input.id ?? randomUUID()
    if (!SESSION_ID_PATTERN.test(id)) throw new ContractError('SESSION_ID_INVALID', `会话 id 只能是 1–128 个字母、数字、_ 或 -(收到的是 ${JSON.stringify(id)});不给 id 就由后端生成`)
    if (this.exists(id)) throw new ContractError('SESSION_EXISTS', `会话 ${id} 已经有了(删了的也算);不给 id 就由后端生成`)
    const kind = input.kind ?? (input.workdir === undefined && input.parentSessionId === undefined ? 'chat' : 'coding')
    if (kind === 'project' && input.parentSessionId !== undefined) throw new ContractError('PROJECT_WITH_PARENT', `project 会话不能有父会话(给了 parentSessionId ${input.parentSessionId})`)
    const thread = input.parentSessionId === undefined ? null : await this.threadPlace(kind, input.parentSessionId, input.workdir)
    if (thread !== null && input.spaceId !== undefined && input.spaceId !== thread.spaceId) throw new ContractError('THREAD_SPACE_MISMATCH', `线程的空间 ${input.spaceId} 与项目 ${thread.parentSessionId} 的空间 ${thread.spaceId} 不同;spaceId 不写就是项目的`)
    const spaceId = thread === null ? input.spaceId ?? DEFAULT_SPACE_ID : thread.spaceId
    this.deps.spaces.requireLive(spaceId)
    const workdir = thread === null ? input.workdir : thread.workdir
    if (kind === 'coding' && thread === null && workdir === undefined) throw new ContractError('CODING_WITHOUT_WORKDIR', 'coding 会话必须带工作目录')
    if (kind === 'chat' && workdir !== undefined) throw new ContractError('CHAT_WITH_WORKDIR', 'chat 会话不带工作目录;要工作目录就建 coding 会话')
    if (workdir !== undefined) await requireWorkdir(workdir)
    if (input.channel !== undefined) requireChannel(input.channel)
    const memory = input.fork === undefined ? null : await this.memoryOf(input.fork, id, input.settings ?? {})
    const settings = await this.checkedAtCreation({ ...memory?.settings, ...input.settings }, { id, spaceId, kind, parentId: thread?.parentSessionId ?? null, ordinal: thread?.ordinal ?? null, channel: input.channel ?? null }, workdir ?? null)
    const session = await this.open(id)
    await session.appendMeta({ type: 'session/created', data: {
      kind,
      spaceId,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(workdir === undefined ? {} : { workdir }),
      ...(thread === null ? {} : { parentSessionId: thread.parentSessionId, ordinal: thread.ordinal }),
      ...(input.channel === undefined ? {} : { channel: input.channel }),
      ...(input.origin === undefined ? {} : { origin: input.origin }),
    } })
    if (Object.keys(settings).length > 0) await session.appendMeta({ type: 'session/configured', data: { set: settings, by: 'user' } })
    if (thread === null && settings.yolo === undefined && this.deps.defaultYolo()) await session.appendMeta({ type: 'session/configured', data: { set: { yolo: true }, by: 'creation-default' } })
    if (memory !== null) await this.inherit(session, memory.records)
    return session
  }

  private async memoryOf(point: ForkPoint, newId: string, given: Readonly<Record<string, unknown>>): Promise<{ readonly settings: Record<string, unknown>; readonly records: readonly SealedSessionRecord[] }> {
    const source = await this.require(point.sessionId)
    const destination = forkDestination({ storage: this.storage, outputs: this.deps.outputs }, point.sessionId, newId)
    return {
      settings: this.settings.keptByFork(ownSettings(source.fold().meta), given),
      records: await movedTo(destination, recordsBeforeCall(await source.records(), point)),
    }
  }

  private async inherit(session: Session, records: readonly SealedSessionRecord[]): Promise<void> {
    const appended = await session.inherit(records)
    await this.index.update(...appended)
    for (const info of appended) for (const listener of this.listeners) listener(info)
  }

  private checkedAtCreation(settings: Readonly<Record<string, unknown>>, identity: TaskIdentity, workdir: string | null): Promise<Record<string, unknown>> {
    if (settings.workdir !== undefined) throw new ContractError('SETTING_INVALID', '建会话时工作目录写在 workdir 参数里,不写进 settings')
    return this.settings.checked(settings, { identity, workdir, model: settings.model === undefined ? null : settings.model as ModelChoice })
  }

  private async threadPlace(kind: SessionKind, parentSessionId: string, workdir: string | undefined): Promise<ThreadPlace> {
    if (kind !== 'coding') throw new ContractError('PARENT_NOT_ALLOWED', `${kind} 会话不能带 parentSessionId:只有 coding 会话能做线程`)
    const parent = this.index.get(parentSessionId)
    const openedParent = this.open_.get(parentSessionId)
    const parentBeingDeleted = openedParent !== undefined && !(await openedParent).isLive()
    if (parent === null || parent.meta.deleted || parentBeingDeleted) throw new ContractError('PARENT_NOT_FOUND', `父会话不存在或已删除:${parentSessionId}`)
    if (parent.meta.parentSessionId !== undefined) throw new ContractError('PARENT_CANNOT_HAVE_THREADS', `父会话 ${parentSessionId} 自己是线程;线程不能再开线程`)
    if (parent.meta.kind === 'chat') throw new ContractError('PARENT_CANNOT_HAVE_THREADS', `父会话 ${parentSessionId} 是 chat 会话;线程只能开在项目或编程会话下`)
    const projectWorkdir = ownWorkdir(parent.meta) ?? undefined
    if (workdir !== undefined && workdir !== projectWorkdir) throw new ContractError('THREAD_WORKDIR_MISMATCH', `线程的工作目录 ${workdir} 与项目的 ${projectWorkdir ?? '(无)'} 不同;不写就继承项目的`)
    const ordinal = this.index.list().filter((row) => row.meta.parentSessionId === parentSessionId).length + 1
    return { parentSessionId, ordinal, workdir: projectWorkdir, spaceId: parent.meta.spaceId }
  }

  open(id: string): Promise<Session> {
    const existing = this.open_.get(id)
    if (existing) return existing
    const opening = (async () => {
      let session: Session | null = null
      const ledger = await SessionLedger.open(this.storage, id, {
        onAppended: async (info) => {
          session?.onAppended(info)
          await this.index.update(info)
          if (TASK_INPUT_RECORDS.has(info.record.type)) this.refreshTasks(info.sessionId)
          if (NAME_RECORDS.has(info.record.type)) this.refreshRelatives(info.sessionId)
          for (const listener of this.listeners) listener(info)
        },
      })
      session = await Session.open(id, ledger, { ...this.deps, index: this.index, notices: this, settings: this.settings })
      await session.endInterruptedRun()
      session.resumeQueued()
      return session
    })()
    this.open_.set(id, opening)
    opening.catch(() => { if (this.open_.get(id) === opening) this.open_.delete(id) })
    return opening
  }

  alreadyOpen(id: string): Promise<Session | null> | null {
    return this.open_.get(id)?.catch(() => null) ?? null
  }

  private refreshRelatives(sessionId: string): void {
    const parentId = this.index.get(sessionId)?.meta.parentSessionId
    const relatives = [...(parentId === undefined ? [] : [parentId]), ...this.list({ parent: sessionId }).map((row) => row.meta.id)]
    for (const id of relatives) this.recompute(id, (session) => { session.task() })
  }

  private refreshTasks(sessionId: string): void {
    const threadIds = this.list({ parent: sessionId }).map((row) => row.meta.id)
    for (const id of [sessionId, ...threadIds]) this.recompute(id, (session) => { session.task() })
  }

  async close(): Promise<void> {
    this.closed = true
    for (const pending of this.open_.values()) await (await pending).close()
    this.open_.clear()
  }
}

function requireChannel(channel: SessionChannel): void {
  if (channel.id.length === 0 || channel.peer.id.length === 0) throw new Error('渠道会话要有渠道 id 与对方 id')
  if (channel.peer.kind !== 'user' && channel.peer.kind !== 'group') throw new Error(`渠道会话的对方只能是 user 或 group,不是 ${String(channel.peer.kind)}`)
}
