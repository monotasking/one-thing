import { promises as fs } from 'node:fs'
import type { SessionCard } from '@onething/contract/session'
import { emptyFold, fold, foldMeta, type FoldedMeta } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { parseLedgerText, type Storage } from '@onething/backend-next/storage'
import type { SessionAppended } from './session-ledger.js'

export interface SessionIndexRow {
  readonly meta: FoldedMeta
  readonly lastSeq: number
  readonly byteLength: number
}

export function cardOf(row: SessionIndexRow): SessionCard {
  const { meta } = row
  return {
    id: meta.id, kind: meta.kind, spaceId: meta.spaceId, title: meta.title, workdir: meta.workdir, parentSessionId: meta.parentSessionId ?? null, ordinal: meta.ordinal ?? null, channel: meta.channel ?? null,
    providerId: meta.providerId, modelId: meta.modelId, pinned: meta.pinned, archived: meta.archived, deleted: meta.deleted, createdAt: meta.createdAt, updatedAt: meta.updatedAt, lastSeq: row.lastSeq,
  }
}

const SESSION_INDEX_VERSION = 3

interface SessionIndexFile {
  readonly version: number
  readonly rows: Readonly<Record<string, SessionIndexRow>>
}

export class SessionIndex {
  private rows: Record<string, SessionIndexRow>
  private writing: Promise<void> = Promise.resolve()

  private constructor(private readonly storage: Storage, rows: Record<string, SessionIndexRow>) {
    this.rows = rows
  }

  static async load(storage: Storage): Promise<SessionIndex> {
    const parsed = await storage.readJson<SessionIndexFile>(storage.pathOf('sessions-index.json'))
    const rows = parsed !== null && parsed.version === SESSION_INDEX_VERSION ? { ...parsed.rows } : {}
    return new SessionIndex(storage, rows)
  }

  list(): SessionIndexRow[] {
    return Object.values(this.rows).sort((a, b) => (b.meta.updatedAt ?? 0) - (a.meta.updatedAt ?? 0))
  }

  get(sessionId: string): SessionIndexRow | null {
    return this.rows[sessionId] ?? null
  }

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
    const snapshot: SessionIndexFile = { version: SESSION_INDEX_VERSION, rows: this.rows }
    this.writing = this.writing.then(() => this.storage.writeJson(this.storage.pathOf('sessions-index.json'), snapshot))
    return this.writing
  }
}
