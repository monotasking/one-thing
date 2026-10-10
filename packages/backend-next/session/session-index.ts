/**
 * 会话列表的派生索引:`sessions-index.json`,一行一个会话的元数据与账本进度。它由账本重算得出(derived),
 * 缺了或坏了就全扫重建;每条追加后更新一行。启动时与每本账的文件 stat 比对,只重扫对不上的那几本。
 * JSON、主线程单写者;写用原子写。元数据的规则不另写,就是调契约包的 `fold`。
 */
import { promises as fs } from 'node:fs'
import { emptyFold, fold, foldMeta, type FoldedMeta } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { parseLedgerText, type Storage } from '@onething/backend-next/storage'
import type { SessionAppended } from './session-ledger.js'

export interface SessionIndexRow {
  readonly meta: FoldedMeta
  readonly lastSeq: number
  readonly byteLength: number
}

interface SessionIndexFile {
  readonly version: 1
  readonly rows: Readonly<Record<string, SessionIndexRow>>
}

export class SessionIndex {
  private rows: Record<string, SessionIndexRow>
  private writing: Promise<void> = Promise.resolve()

  private constructor(private readonly storage: Storage, rows: Record<string, SessionIndexRow>) {
    this.rows = rows
  }

  /** 读索引文件;没有或版本不对就从空开始(随后 `reconcile` 会重建)。 */
  static async load(storage: Storage): Promise<SessionIndex> {
    const parsed = await storage.readJson<SessionIndexFile>(storage.pathOf('sessions-index.json'))
    const rows = parsed !== null && parsed.version === 1 ? { ...parsed.rows } : {}
    return new SessionIndex(storage, rows)
  }

  list(): SessionIndexRow[] {
    return Object.values(this.rows).sort((a, b) => (b.meta.updatedAt ?? 0) - (a.meta.updatedAt ?? 0))
  }

  get(sessionId: string): SessionIndexRow | null {
    return this.rows[sessionId] ?? null
  }

  /** 与磁盘对账:目录里有、索引里没有或长度对不上的重扫;索引里有、目录里没有的删掉。返回重扫了几本。 */
  async reconcile(): Promise<number> {
    const sessionsDir = this.storage.pathOf('sessions')
    const ids = await fs.readdir(sessionsDir).then((names) => names.filter((n) => !n.startsWith('.')), () => [])
    let rescanned = 0
    const next: Record<string, SessionIndexRow> = {}
    for (const id of ids) {
      const file = this.storage.pathOf('sessions', id, 'ledger.jsonl')
      const size = await fs.stat(file).then((s) => s.size, () => -1)
      if (size < 0) continue
      const row = this.rows[id]
      if (row && row.byteLength === size) {
        next[id] = row
        continue
      }
      next[id] = await this.rescan(id, file)
      rescanned += 1
    }
    const changed = rescanned > 0 || Object.keys(next).length !== Object.keys(this.rows).length
    this.rows = next
    if (changed) await this.write()
    return rescanned
  }

  /** 一条追加后更新那一行:元数据用与折账同一只归约器算。 */
  async update(info: SessionAppended): Promise<void> {
    const previous = this.rows[info.sessionId]
    const state = { ...emptyFold(info.sessionId), meta: previous?.meta ?? emptyFold(info.sessionId).meta }
    const meta = fold(state, info.record).meta
    this.rows = { ...this.rows, [info.sessionId]: { meta, lastSeq: info.seq, byteLength: info.byteLength } }
    await this.write()
  }

  private async rescan(id: string, file: string): Promise<SessionIndexRow> {
    const { records, goodLength } = parseLedgerText(await fs.readFile(file, 'utf8'))
    const sealed = records as SealedSessionRecord[]
    return { meta: foldMeta(id, sealed), lastSeq: sealed.length > 0 ? sealed[sealed.length - 1].seq : 0, byteLength: goodLength }
  }

  private write(): Promise<void> {
    const snapshot: SessionIndexFile = { version: 1, rows: this.rows }
    this.writing = this.writing.then(() => this.storage.writeJson(this.storage.pathOf('sessions-index.json'), snapshot))
    return this.writing
  }
}
