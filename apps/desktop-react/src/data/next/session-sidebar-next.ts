import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { sessionContract, type SessionCard, type SessionContract } from '@onething/contract/session'
import { emptyFold, fold, ownModel, ownWorkdir, type FoldedMeta, type FoldedSettings } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { PAGE_MAX_LIMIT } from '@onething/contract/shapes'
import { taskContract, type TaskContract, type TaskRow } from '@onething/contract/task'
import { workspaceContract, type WorkspaceCodingDir, type WorkspaceContract } from '@onething/contract/workspace'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { getLogger } from '../../services/log'
import { messageOf } from '../kernel'
import { runFaultOf } from '../run-fault'
import type {
  SessionSidebarBackend,
  SessionSidebarState,
  SidebarCard,
  SidebarDir,
  SidebarOutcome,
  SidebarThreadDoing,
  SidebarThreadEnding,
  SidebarThreadRow,
  SidebarThreadStatus,
} from '../sessions-sidebar'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'


export interface NextSessionSidebarDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly workspace: () => Promise<ContractClient<WorkspaceContract>>
  readonly task: () => Promise<ContractClient<TaskContract>>
  readonly stream: () => NextStream
  readonly idle: (run: () => void) => void
  readonly refetchWindowMs: number
  readonly dirsWindowMs: number
}

const DEFAULT_DEPS: NextSessionSidebarDeps = {
  session: () => nextApi(sessionContract),
  workspace: () => nextApi(workspaceContract),
  task: () => nextApi(taskContract),
  stream: nextStream,
  idle: (run) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => run(), { timeout: 1000 })
    else setTimeout(run, 0)
  },
  refetchWindowMs: 1000,
  dirsWindowMs: 150,
}

const log = getLogger('next.session-sidebar')

const THREAD_RECORDS: ReadonlySet<string> = new Set([
  'run/start',
  'run/end',
  'permission/asked',
  'permission/answered',
  'session/exited',
  'session/reopened',
  'session/renamed',
])

const DIR_RECORDS: ReadonlySet<string> = new Set([
  'session/created',
  'session/archived',
  'session/deleted',
])

export function normalizeDirPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/')) return trimmed
  const out: string[] = []
  for (const part of trimmed.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return `/${out.join('/')}`
}

export function sidebarCardOf(card: SessionCard): SidebarCard {
  return {
    id: card.id,
    kind: card.kind,
    spaceId: card.spaceId,
    title: card.title,
    workdir: card.workdir === null ? null : normalizeDirPath(card.workdir),
    parentId: card.parentSessionId,
    ordinal: card.ordinal,
    pinned: card.pinned,
    archived: card.archived,
    providerId: card.lastProviderId ?? card.providerId,
    modelId: card.lastModelId ?? card.modelId,
    channel: card.channel !== null,
    createdAt: card.createdAt ?? 0,
    updatedAt: card.updatedAt ?? card.createdAt ?? 0,
    lastUserMessageAt: card.lastUserMessageAt ?? null,
    lastSeq: card.lastSeq,
  }
}

function cardOfMeta(meta: FoldedMeta, lastSeq: number, previous: SidebarCard | undefined): SidebarCard {
  const workdir = ownWorkdir(meta)
  const { providerId, modelId } = ownModel(meta)
  return {
    id: meta.id,
    kind: meta.kind,
    spaceId: meta.spaceId,
    title: meta.title,
    workdir: workdir === null ? null : normalizeDirPath(workdir),
    parentId: meta.parentSessionId ?? null,
    ordinal: meta.ordinal ?? previous?.ordinal ?? null,
    pinned: meta.pinned,
    archived: meta.archived,
    providerId: providerId ?? previous?.providerId ?? null,
    modelId: modelId ?? previous?.modelId ?? null,
    channel: meta.channel !== undefined || (previous?.channel ?? false),
    createdAt: meta.createdAt ?? previous?.createdAt ?? 0,
    updatedAt: meta.updatedAt ?? previous?.updatedAt ?? 0,
    lastUserMessageAt: meta.lastUserMessageAt ?? previous?.lastUserMessageAt ?? null,
    lastSeq,
  }
}

function settingsOfCard(card: SidebarCard): FoldedSettings {
  return {
    ...(card.workdir === null ? {} : { workdir: { value: card.workdir, by: 'user' } }),
    ...(card.modelId ? { model: { value: { providerId: card.providerId ?? null, modelId: card.modelId }, by: 'user' } } : {}),
  }
}

export function foldSidebarCard(card: SidebarCard | undefined, sessionId: string, record: SealedSessionRecord): SidebarCard {
  const base = emptyFold(sessionId)
  const meta: FoldedMeta = card
    ? {
        ...base.meta,
        kind: card.kind,
        spaceId: card.spaceId,
        title: card.title,
        settings: settingsOfCard(card),
        ...(card.parentId === null ? {} : { parentSessionId: card.parentId }),
        ...(card.ordinal === null ? {} : { ordinal: card.ordinal }),
        pinned: card.pinned,
        archived: card.archived,
        createdAt: card.createdAt,
        updatedAt: card.updatedAt,
      }
    : base.meta
  const folded = cardOfMeta(fold({ ...base, meta }, record).meta, record.seq, card)
  return record.type === 'run/start'
    ? { ...folded, providerId: record.data.providerId, modelId: record.data.modelId }
    : folded
}

function dirOf(item: WorkspaceCodingDir): SidebarDir {
  return { path: normalizeDirPath(item.path), addedAt: item.addedAt, activeAt: item.activeAt }
}

function threadOwnersOf(cards: ReadonlyMap<string, SidebarCard>): ReadonlySet<string> {
  const owners = new Set<string>()
  for (const card of cards.values()) {
    if (card.kind === 'project') owners.add(card.id)
    if (card.parentId !== null && cards.has(card.parentId)) owners.add(card.parentId)
  }
  return owners
}

function threadsLeftIn(error: unknown): readonly string[] {
  if (!(error instanceof ContractError) || error.code !== 'SESSION_HAS_CHILDREN') return []
  const threads = (error.details as { threads?: unknown } | undefined)?.threads
  return Array.isArray(threads) ? threads.filter((id): id is string => typeof id === 'string') : []
}

function failureOf(error: unknown): SidebarOutcome {
  return { ok: false, code: error instanceof ContractError ? error.code : null, message: messageOf(error) }
}

export function threadStatusOf(row: TaskRow): SidebarThreadStatus {
  if (row.state === 'running') return 'running'
  if (row.state === 'waiting') return row.waitingOn?.kind === 'person' ? 'blocked' : 'waiting-approval'
  if (row.state === 'ended') return row.end?.outcome === 'completed' ? 'completed' : 'blocked'
  return row.end?.outcome === 'failed' ? 'failed' : 'idle'
}

const TOOL_CALL_TEXT = /^第 \d+ 次工具调用[:：](\S+)(?: ([\s\S]+))?$/
const ANSWERING_TEXT = '模型在回答'
const APPROVAL_PREFIX = /^等你批准[:：]/

export function threadDoingOf(text: string | null): SidebarThreadDoing | null {
  if (text === null) return null
  if (text === ANSWERING_TEXT) return { kind: 'answering' }
  const call = TOOL_CALL_TEXT.exec(text)
  return call === null ? null : { kind: 'tool', tool: call[1], detail: call[2] ?? null }
}

function doingOfCall(toolId: string, args: unknown): SidebarThreadDoing {
  const values = typeof args === 'object' && args !== null ? Object.values(args) : []
  const detail = values.find((value): value is string => typeof value === 'string')?.replace(/\s+/g, ' ').trim()
  return { kind: 'tool', tool: toolId, detail: detail ? detail.slice(0, DOING_DETAIL_LIMIT) : null }
}

const DOING_DETAIL_LIMIT = 120

export function threadRowOf(row: TaskRow, card: SidebarCard | undefined): SidebarThreadRow {
  const status = threadStatusOf(row)
  const ended = row.state === 'ended'
  return {
    id: row.id,
    ordinal: card?.ordinal ?? 0,
    title: card?.title ?? null,
    status,
    doing: status === 'running' ? threadDoingOf(row.doing) : null,
    wants: status === 'waiting-approval' ? (row.waitingOn?.label.replace(APPROVAL_PREFIX, '').trim() || null) : null,
    reason: status === 'blocked' || status === 'failed' ? (row.end?.summary ?? row.waitingOn?.label ?? null) : null,
    summary: status === 'completed' ? (row.end?.summary ?? null) : null,
    since: ended ? row.endedAt : null,
    ending: endingOf(row),
  }
}

function endingOf({ state, end }: TaskRow): SidebarThreadEnding | null {
  if (state === 'running' || state === 'waiting' || end === null || end.outcome === 'lost') return null
  if (end.outcome !== 'failed' || end.run === undefined) return { outcome: end.outcome, runId: null, fault: null }
  const { id, providerId, time } = end.run
  return { outcome: end.outcome, runId: id, fault: runFaultOf({ message: end.summary ?? '', providerId, at: time }) }
}

const INITIAL_STATE: SessionSidebarState = {
  phase: 'initial',
  complete: false,
  error: null,
  cards: new Map(),
  dirs: null,
  threads: new Map(),
}

export class NextSessionSidebar implements SessionSidebarBackend {
  readonly store: StoreApi<SessionSidebarState> = createStore<SessionSidebarState>(() => INITIAL_STATE)
  readonly #deps: NextSessionSidebarDeps
  #started = false
  #offs: Array<() => void> = []
  #loading: Promise<void> | null = null
  #reloadQueued = false
  #touched: Set<string> | null = null
  #gone: Set<string> | null = null
  #refetchTimer: ReturnType<typeof setTimeout> | null = null
  #dirsTimer: ReturnType<typeof setTimeout> | null = null
  #spaceId: string | null = null
  #boards = new Set<string>()
  #boardTimers = new Map<string, ReturnType<typeof setTimeout>>()
  #disposed = false

  constructor(deps: Partial<NextSessionSidebarDeps> = {}) {
    this.#deps = { ...DEFAULT_DEPS, ...deps }
  }

  start(): void {
    if (this.#started || this.#disposed) return
    this.#started = true
    const stream = this.#deps.stream()
    this.#offs.push(
      stream.onRecord((sessionId, record) => this.#onRecord(sessionId, record)),
      stream.onReady(({ first }) => {
        if (!first) this.#resync()
      }),
    )
    void this.#load('initial')
  }

  watchSpace(spaceId: string): void {
    if (this.#spaceId === spaceId) return
    this.#spaceId = spaceId
    if (this.store.getState().dirs?.spaceId !== spaceId) this.store.setState({ dirs: null })
    void this.#fetchDirs()
  }

  refreshDirs(): void {
    if (this.#dirsTimer !== null) return
    this.#dirsTimer = setTimeout(() => {
      this.#dirsTimer = null
      void this.#fetchDirs()
    }, this.#deps.dirsWindowMs)
  }

  dispose(): void {
    this.#disposed = true
    for (const off of this.#offs.splice(0)) off()
    if (this.#refetchTimer !== null) clearTimeout(this.#refetchTimer)
    if (this.#dirsTimer !== null) clearTimeout(this.#dirsTimer)
    for (const timer of this.#boardTimers.values()) clearTimeout(timer)
    this.#boardTimers.clear()
    this.#refetchTimer = null
    this.#dirsTimer = null
  }


  async rename(sessionId: string, title: string): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.session()).commands.rename({ sessionId, title })
      this.#patch(sessionId, (card) => ({ ...card, title: done.title }))
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async setPinned(sessionId: string, pinned: boolean): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.session()).commands.pin({ sessionId, pinned })
      this.#patch(sessionId, (card) => ({ ...card, pinned: done.pinned }))
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async setArchived(sessionId: string, archived: boolean): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.session()).commands.archive({ sessionId, archived })
      this.#patch(sessionId, (card) => ({ ...card, archived: done.archived }))
      this.refreshDirs()
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async remove(sessionId: string): Promise<SidebarOutcome> {
    try {
      const { commands } = await this.#deps.session()
      try {
        await commands.delete({ sessionId })
      } catch (error) {
        const threads = threadsLeftIn(error)
        if (threads.length === 0) throw error
        for (const threadId of threads) {
          await commands.delete({ sessionId: threadId })
          this.#drop(threadId)
        }
        await commands.delete({ sessionId })
      }
      this.#drop(sessionId)
      this.refreshDirs()
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async setWorkdir(sessionId: string, workdir: string): Promise<SidebarOutcome> {
    try {
      await (await this.#deps.session()).commands.configure({ sessionId, set: { workdir } })
      this.#patch(sessionId, (card) => ({ ...card, workdir: normalizeDirPath(workdir) }))
      this.refreshDirs()
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async addDir(spaceId: string, path: string): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.workspace()).commands.addCodingDir({ spaceId, path })
      this.#setDirs(spaceId, done.items)
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }

  async removeDir(spaceId: string, path: string): Promise<SidebarOutcome> {
    try {
      const done = await (await this.#deps.workspace()).commands.removeCodingDir({ spaceId, path })
      this.#setDirs(spaceId, done.items)
      return { ok: true }
    } catch (error) {
      return failureOf(error)
    }
  }


  #load(mode: 'initial' | 'resync'): Promise<void> {
    if (this.#loading) {
      this.#reloadQueued = true
      return this.#loading
    }
    const run = (mode === 'initial' ? this.#loadIncrementally() : this.#loadWhole()).finally(() => {
      this.#loading = null
      if (this.#reloadQueued && !this.#disposed) {
        this.#reloadQueued = false
        void this.#load('resync')
      }
    })
    this.#loading = run
    return run
  }

  async #loadIncrementally(): Promise<void> {
    let cursor: string | undefined
    try {
      const api = await this.#deps.session()
      const first = await api.queries.list({ limit: PAGE_MAX_LIMIT })
      this.#mergePage(first.items)
      cursor = first.nextCursor ?? undefined
      this.store.setState({ phase: 'ready', error: null, complete: cursor === undefined })
      while (cursor !== undefined && !this.#disposed) {
        await new Promise<void>((resolve) => this.#deps.idle(resolve))
        const page = await api.queries.list({ limit: PAGE_MAX_LIMIT, cursor })
        this.#mergePage(page.items)
        cursor = page.nextCursor ?? undefined
      }
      if (!this.#disposed) this.store.setState({ complete: true })
    } catch (error) {
      log.warn('session.list failed', messageOf(error))
      this.store.setState({ error: messageOf(error) })
    }
  }

  async #loadWhole(): Promise<void> {
    this.#touched = new Set()
    this.#gone = new Set()
    try {
      const api = await this.#deps.session()
      const fresh: SessionCard[] = []
      let cursor: string | undefined
      do {
        const page = await api.queries.list({ limit: PAGE_MAX_LIMIT, ...(cursor === undefined ? {} : { cursor }) })
        fresh.push(...page.items)
        cursor = page.nextCursor ?? undefined
      } while (cursor !== undefined && !this.#disposed)
      const current = this.store.getState().cards
      const touched = this.#touched
      const gone = this.#gone
      const next = new Map<string, SidebarCard>()
      for (const raw of fresh) {
        const card = sidebarCardOf(raw)
        if (gone.has(card.id)) continue
        const mine = current.get(card.id)
        next.set(card.id, mine && touched.has(card.id) && mine.lastSeq > card.lastSeq ? mine : card)
      }
      for (const id of touched) {
        const mine = current.get(id)
        if (mine && !next.has(id)) next.set(id, mine)
      }
      this.store.setState({ cards: next, phase: 'ready', complete: true, error: null })
      this.#askBoards(next)
    } catch (error) {
      log.warn('session.list (resync) failed', messageOf(error))
      this.store.setState({ error: messageOf(error) })
    } finally {
      this.#touched = null
      this.#gone = null
    }
  }

  #mergePage(items: readonly SessionCard[]): void {
    const next = new Map(this.store.getState().cards)
    let changed = false
    for (const raw of items) {
      const card = sidebarCardOf(raw)
      const mine = next.get(card.id)
      if (mine && mine.lastSeq >= card.lastSeq) continue
      next.set(card.id, card)
      changed = true
    }
    if (changed) this.store.setState({ cards: next })
    this.#askBoards(next)
  }

  async #fetchDirs(): Promise<void> {
    const spaceId = this.#spaceId
    if (spaceId === null) return
    try {
      const done = await (await this.#deps.workspace()).queries.codingDirs({ spaceId })
      this.#setDirs(spaceId, done.items)
    } catch (error) {
      log.warn('workspace.codingDirs failed', messageOf(error))
    }
  }

  #setDirs(spaceId: string, items: readonly WorkspaceCodingDir[]): void {
    if (spaceId !== this.#spaceId) return
    this.store.setState({ dirs: { spaceId, items: items.map(dirOf) } })
  }

  #askBoards(cards: ReadonlyMap<string, SidebarCard>): void {
    for (const id of threadOwnersOf(cards)) {
      if (this.#boards.has(id)) continue
      this.#boards.add(id)
      void this.#fetchBoard(id)
    }
  }

  async #fetchBoard(projectId: string): Promise<void> {
    try {
      const table = await (await this.#deps.task()).queries.list({ parentId: projectId })
      const { cards } = this.store.getState()
      const rows = new Map<string, SidebarThreadRow>()
      for (const row of table.items) if (row.program === 'session') rows.set(row.id, threadRowOf(row, cards.get(row.id)))
      const threads = new Map(this.store.getState().threads)
      threads.set(projectId, rows)
      this.store.setState({ threads })
    } catch (error) {
      this.#boards.delete(projectId)
      log.warn('task.list for project threads failed', messageOf(error))
    }
  }

  #resync(): void {
    this.#boards.clear()
    void this.#load('resync')
    void this.#fetchDirs()
  }

  #scheduleBoard(projectId: string): void {
    if (this.#boardTimers.has(projectId) || this.#disposed) return
    this.#boardTimers.set(
      projectId,
      setTimeout(() => {
        this.#boardTimers.delete(projectId)
        void this.#fetchBoard(projectId)
      }, this.#deps.dirsWindowMs),
    )
  }

  #scheduleRefetch(): void {
    if (this.#refetchTimer !== null) return
    this.#refetchTimer = setTimeout(() => {
      this.#refetchTimer = null
      void this.#load('resync')
    }, this.#deps.refetchWindowMs)
  }


  #onRecord(sessionId: string, record: SealedSessionRecord): void {
    if (!sessionId) return
    this.#touched?.add(sessionId)
    const state = this.store.getState()
    const card = state.cards.get(sessionId)
    if (record.type === 'session/deleted') {
      if (card) this.#drop(sessionId)
      this.refreshDirs()
      return
    }
    if (!card) {
      if (record.type === 'session/created') {
        const created = foldSidebarCard(undefined, sessionId, record)
        this.#setCard(created)
        if (created.kind === 'project') this.#askBoards(new Map([[created.id, created]]))
        if (created.parentId !== null) this.#scheduleBoard(created.parentId)
        if (created.parentId === null && created.kind !== 'chat') this.refreshDirs()
        return
      }
      if (state.complete) this.#scheduleRefetch()
      return
    }
    if (record.seq <= card.lastSeq) return
    if (record.seq > card.lastSeq + 1) this.#scheduleRefetch()
    const next = foldSidebarCard(card, sessionId, record)
    this.#setCard(next)
    if ((DIR_RECORDS.has(record.type) || next.workdir !== card.workdir) && card.kind !== 'chat' && card.parentId === null) this.refreshDirs()
    if (card.parentId !== null && THREAD_RECORDS.has(record.type)) this.#scheduleBoard(card.parentId)
    if (card.parentId !== null && record.type === 'toolCall/call') {
      this.#setDoing(card.parentId, sessionId, doingOfCall(record.data.toolId, record.data.args))
    }
  }

  #setDoing(projectId: string, threadId: string, doing: SidebarThreadDoing): void {
    const boards = this.store.getState().threads
    const rows = boards.get(projectId)
    const row = rows?.get(threadId)
    if (!rows || !row || row.status !== 'running') return
    this.store.setState({ threads: new Map(boards).set(projectId, new Map(rows).set(threadId, { ...row, doing })) })
  }

  #setCard(card: SidebarCard): void {
    const cards = new Map(this.store.getState().cards)
    cards.set(card.id, card)
    this.store.setState({ cards })
  }

  #patch(sessionId: string, next: (card: SidebarCard) => SidebarCard): void {
    const card = this.store.getState().cards.get(sessionId)
    if (card) this.#setCard(next(card))
  }

  #drop(sessionId: string): void {
    const state = this.store.getState()
    const card = state.cards.get(sessionId)
    this.#gone?.add(sessionId)
    const cards = new Map(state.cards)
    cards.delete(sessionId)
    let threads: ReadonlyMap<string, ReadonlyMap<string, SidebarThreadRow>> = state.threads
    if (card?.parentId && threads.get(card.parentId)?.has(sessionId)) {
      const statuses = new Map(threads.get(card.parentId))
      statuses.delete(sessionId)
      const next = new Map(threads)
      next.set(card.parentId, statuses)
      threads = next
    }
    if (threads.has(sessionId)) {
      const next = new Map(threads)
      next.delete(sessionId)
      threads = next
    }
    this.store.setState({ cards, threads })
  }
}
