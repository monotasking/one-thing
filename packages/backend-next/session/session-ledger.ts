import { promises as fs } from 'node:fs'
import path from 'node:path'
import { INLINE_LIMIT_BYTES, type Inline } from '@onething/contract/shapes'
import { SESSION_LEDGER_TAIL } from '@onething/contract/session'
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

  readonly onAppended?: (info: SessionAppended) => void | Promise<void>

  readonly tail?: number
}

const DURABLE_BY_DEFAULT = new Set<SessionRecord['type']>([
  'session/created', 'session/renamed', 'session/archived', 'session/deleted', 'session/workdir-changed', 'session/model-changed', 'session/yolo-changed', 'session/pinned', 'session/compacted',
  'branch/created', 'message/user', 'message/deleted', 'run/end', 'run/rejected', 'permission/answered', 'notice/posted',
])

export class SessionLedger {
  private opened: SealedSessionRecord[] | null

  private constructor(
    readonly sessionId: string,
    readonly dir: string,
    readonly blobs: BlobStore,
    private readonly ledger: Ledger<SessionRecord>,
    private readonly options: SessionLedgerOptions,
    opened: SealedSessionRecord[],
  ) {
    this.opened = opened
  }

  static async open(storage: Storage, sessionId: string, options: SessionLedgerOptions = {}): Promise<SessionLedger> {
    const dir = storage.pathOf('sessions', sessionId)
    const { ledger, records } = await storage.openLedgerWithRecords<SessionRecord>(`${dir}/ledger.jsonl`, { ledger: 'session', version: SESSION_LEDGER_VERSION, id: sessionId, tail: options.tail ?? SESSION_LEDGER_TAIL })
    const session = new SessionLedger(sessionId, dir, storage.blobs(`${dir}/blobs`), ledger, options, records)
    await session.clearScratch()
    if (ledger.seq === 1 && options.onAppended) {

      const [opened] = records
      await options.onAppended({ sessionId, seq: opened.seq, byteLength: ledger.length, record: opened })
    }
    return session
  }

  takeOpenedRecords(): SealedSessionRecord[] | null {
    const records = this.opened
    this.opened = null
    return records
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

  recent(): SealedSessionRecord[] {
    return this.ledger.recentRecords()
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

  async close(): Promise<void> {
    await this.clearScratch()
    await this.ledger.close()
  }

  async saveScratch(name: string, text: string): Promise<void> {
    await fs.mkdir(this.scratchDir, { recursive: true })
    await fs.writeFile(path.join(this.scratchDir, scratchFileName(name)), text)
  }

  readScratch(name: string): Promise<string | null> {
    return fs.readFile(path.join(this.scratchDir, scratchFileName(name)), 'utf8').catch(() => null)
  }

  clearScratch(): Promise<void> {
    return fs.rm(this.scratchDir, { recursive: true, force: true })
  }

  private get scratchDir(): string {
    return `${this.dir}/scratch`
  }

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
          ? { ...record, data: { ...record.data, result: { ...record.data.result, text: await this.inline(record.data.result.text) } } }
          : record
      default:
        return record
    }
  }

  private async inline(value: Inline): Promise<Inline> {
    if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') <= INLINE_LIMIT_BYTES) return value
    return { ref: await this.blobs.put(value, 'text/plain') }
  }
}

function scratchFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, '_')
}
