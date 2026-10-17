import { randomUUID } from 'node:crypto'
import type { FoldedSession } from '@onething/contract/session-fold'
import { ContractError } from '@onething/contract/contract-define'
import type { ExtRecord, SealedSessionRecord, SessionKind } from '@onething/contract/session-records'
import type { SessionEnvironment } from '@onething/contract/stages'
import type { Storage } from '@onething/backend-next/storage'
import { Session, type SessionDeps } from './session-commands.js'
import { SessionIndex, type SessionIndexRow } from './session-index.js'
import { SessionLedger, type SessionAppended } from './session-ledger.js'

export interface CreateSessionInput {
  readonly id?: string
  readonly kind?: SessionKind
  readonly title?: string
  readonly workdir?: string
  readonly providerId?: string
  readonly modelId?: string
}

export type SessionsListener = (info: SessionAppended) => void

export class Sessions {
  private readonly open_ = new Map<string, Promise<Session>>()
  private readonly listeners = new Set<SessionsListener>()
  private readonly deps: Omit<SessionDeps, 'index'>
  private contributionRevision = 0

  private constructor(private readonly storage: Storage, private readonly index: SessionIndex, deps: Omit<SessionDeps, 'index'>) {
    this.deps = { ...deps, extensionsRevision: () => `${deps.extensionsRevision()}#${this.contributionRevision}` }
  }

  invalidate(): void {
    this.contributionRevision += 1
    for (const pending of this.open_.values()) void pending.then((session) => { session.environment() })
  }

  static async open(storage: Storage, deps: Omit<SessionDeps, 'index'>): Promise<Sessions> {
    const index = await SessionIndex.load(storage)
    await index.reconcile()
    return new Sessions(storage, index, deps)
  }

  list(): readonly SessionIndexRow[] {
    return this.index.list()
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

  async fold(id: string): Promise<FoldedSession> {
    return (await this.require(id)).fold()
  }

  async environment(id: string): Promise<SessionEnvironment> {
    return (await this.require(id)).environment()
  }

  async rename(id: string, title: string, by: 'user' | `ext:${string}`): Promise<void> {
    await (await this.require(id)).appendMeta({ type: 'session/renamed', data: { title, by } })
  }

  private require(id: string): Promise<Session> {
    if (!this.exists(id)) throw new Error(`没有这个会话:${id}`)
    return this.open(id)
  }

  onAppended(listener: SessionsListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async create(input: CreateSessionInput = {}): Promise<Session> {
    const kind = input.kind ?? (input.workdir === undefined ? 'chat' : 'coding')
    if (kind === 'coding' && input.workdir === undefined) throw new ContractError('CODING_WITHOUT_WORKDIR', 'coding 会话必须带工作目录')
    if (kind === 'chat' && input.workdir !== undefined) throw new ContractError('CHAT_WITH_WORKDIR', 'chat 会话不带工作目录;要工作目录就建 coding 会话')
    const id = input.id ?? randomUUID()
    const session = await this.open(id)
    await session.appendMeta({ type: 'session/created', data: {
      kind,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.workdir === undefined ? {} : { workdir: input.workdir }),
      ...(input.providerId === undefined ? {} : { providerId: input.providerId }),
      ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
    } })
    return session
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
          for (const listener of this.listeners) listener(info)
        },
      })
      session = await Session.open(id, ledger, { ...this.deps, index: this.index })
      return session
    })()
    this.open_.set(id, opening)
    return opening
  }

  async close(): Promise<void> {
    for (const pending of this.open_.values()) await (await pending).close()
    this.open_.clear()
  }
}
