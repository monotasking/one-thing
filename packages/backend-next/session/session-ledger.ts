/**
 * 会话账本:`Ledger<SessionRecord>` 外面薄薄一层 —— 定路径(`sessions/<id>/ledger.jsonl`)、把超过 64KB 的文本字段
 * 先写进 blob 再落引用、按记录类型决定缺省要不要 fsync、追加后通知索引。折账直接调契约包的 `foldAll`。
 */
import { INLINE_LIMIT_BYTES, type Inline } from '@onething/contract/shapes'
import { SESSION_LEDGER_VERSION, type SealedSessionRecord, type SessionRecord } from '@onething/contract/session-records'
import { foldAll, type FoldOptions, type FoldedSession } from '@onething/contract/session-fold'
import type { BlobStore, Ledger, Storage } from '@onething/backend-next/storage'

export interface SessionAppended {
  readonly sessionId: string
  readonly seq: number
  readonly byteLength: number
  readonly record: SealedSessionRecord
}

export interface SessionLedgerOptions {
  /** 每条追加成功后调一次(派生索引靠它);抛错不影响账本本身。 */
  readonly onAppended?: (info: SessionAppended) => void | Promise<void>
}

/** 这些类型缺省 fsync:它们是用户动作或一轮的收场,丢了用户会发现。流式过程里的记录不刷,退出时统一刷。 */
const DURABLE_BY_DEFAULT = new Set<SessionRecord['type']>([
  'session/created', 'session/renamed', 'session/archived', 'session/deleted', 'session/workdir-changed', 'session/model-changed', 'session/compacted',
  'branch/created', 'message/user', 'message/deleted', 'run/end', 'run/rejected', 'permission/answered',
])

export class SessionLedger {
  private constructor(
    readonly sessionId: string,
    readonly dir: string,
    readonly blobs: BlobStore,
    private readonly ledger: Ledger<SessionRecord>,
    private readonly options: SessionLedgerOptions,
  ) {}

  static async open(storage: Storage, sessionId: string, options: SessionLedgerOptions = {}): Promise<SessionLedger> {
    const dir = storage.pathOf('sessions', sessionId)
    const ledger = await storage.openLedger<SessionRecord>(`${dir}/ledger.jsonl`, { ledger: 'session', version: SESSION_LEDGER_VERSION, id: sessionId })
    const session = new SessionLedger(sessionId, dir, storage.blobs(`${dir}/blobs`), ledger, options)
    if (ledger.seq === 1 && options.onAppended) {
      // 刚新建:第一条 ledger/opened 是 Ledger 自己写的,索引也要看到它
      const [opened] = await ledger.read()
      await options.onAppended({ sessionId, seq: opened.seq, byteLength: ledger.length, record: opened })
    }
    return session
  }

  get seq(): number {
    return this.ledger.seq
  }

  get byteLength(): number {
    return this.ledger.length
  }

  async append(record: SessionRecord, options: { durable?: boolean } = {}): Promise<number> {
    const stored = await this.offload(record)
    const durable = options.durable ?? DURABLE_BY_DEFAULT.has(stored.type)
    const sealed = await this.ledger.appendSealed(stored, { durable })
    if (this.options.onAppended) {
      await this.options.onAppended({ sessionId: this.sessionId, seq: sealed.seq, byteLength: this.ledger.length, record: sealed })
    }
    return sealed.seq
  }

  read(options: { after?: number } = {}): Promise<SealedSessionRecord[]> {
    return this.ledger.read(options)
  }

  async fold(options: FoldOptions = {}): Promise<FoldedSession> {
    return foldAll(this.sessionId, await this.read(), options)
  }

  flush(): Promise<void> {
    return this.ledger.flush()
  }

  close(): Promise<void> {
    return this.ledger.close()
  }

  /** 超过 64KB 的文本字段先写 blob,记录里只留引用。逐字段写明,不做反射。 */
  private async offload(record: SessionRecord): Promise<SessionRecord> {
    switch (record.type) {
      case 'message/user':
        return { ...record, data: { ...record.data, content: await this.inline(record.data.content) } }
      case 'session/compacted':
        return { ...record, data: { ...record.data, summary: await this.inline(record.data.summary) } }
      case 'part/end':
        return typeof record.data.content === 'string'
          ? { ...record, data: { ...record.data, content: await this.inline(record.data.content) } }
          : record
      case 'toolCall/result':
        return 'text' in record.data.result
          ? { ...record, data: { ...record.data, result: { text: await this.inline(record.data.result.text) } } }
          : record
      case 'context/turn-update': {
        const set: Record<string, Inline> = {}
        for (const [key, value] of Object.entries(record.data.set)) set[key] = await this.inline(value)
        return { ...record, data: { ...record.data, set } }
      }
      default:
        return record
    }
  }

  private async inline(value: Inline): Promise<Inline> {
    if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') <= INLINE_LIMIT_BYTES) return value
    return { ref: await this.blobs.put(value, 'text/plain') }
  }
}
