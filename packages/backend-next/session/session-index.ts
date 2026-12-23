import { promises as fs } from 'node:fs'
import type { SessionCard } from '@onething/contract/session'
import { emptyFold, fold, foldMeta, ownModel, ownWorkdir, type FoldedMeta } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { parseLedgerText, type Storage } from '@onething/backend-next/storage'
import type { SessionAppended } from './session-ledger.js'

export interface SessionIndexRow {
  readonly meta: FoldedMeta
  readonly lastSeq: number
  readonly byteLength: number
  /** 最后一次真正跑过一轮的服务商 / 型号（列表图标读它；老索引没有 = 用 meta 的）。 */
  readonly lastProviderId?: string | null
  readonly lastModelId?: string | null
}

export function cardOf(row: SessionIndexRow): SessionCard {
  const { meta } = row
  return {
    id: meta.id, kind: meta.kind, spaceId: meta.spaceId, title: meta.title, workdir: ownWorkdir(meta), parentSessionId: meta.parentSessionId ?? null, ordinal: meta.ordinal ?? null, channel: meta.channel ?? null,
    ...ownModel(meta), lastProviderId: row.lastProviderId ?? null, lastModelId: row.lastModelId ?? null, pinned: meta.pinned, archived: meta.archived, deleted: meta.deleted, createdAt: meta.createdAt, updatedAt: meta.updatedAt, lastUserMessageAt: meta.lastUserMessageAt ?? null, lastSeq: row.lastSeq,
  }
}

const SESSION_INDEX_VERSION = 5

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

  /**
   * **列表排序:按「用户最后一次发消息」,不是「账本最后一次被写」**(2026-10-27)。
   *
   * 病历:用户在两条会话之间来回处理事情,列表一直上下跳 —— 因为在 A 里没说话,A 也会
   * 因为一条 `permission/waived`(工具被自动放行)或 `session/renamed` 而顶到最上面。
   * 判据:`FoldedMeta.lastUserMessageAt`(只有 `message/user` 会推进它)。
   *
   * 还没开口的会话(新建)按 `createdAt` 兜底,否则它会掉到列表最底下 —— 而它正是
   * 人最可能要写第一句的那一条。
   */
  list(): SessionIndexRow[] {
    const key = (row: SessionIndexRow): number =>
      row.meta.lastUserMessageAt ?? row.meta.createdAt ?? 0
    /*
     * 平局两把尺,依次:`updatedAt`(同一毫秒建出来的一批会话,「最近被碰过的」在前)、
     * 最后 `id`(`Object.values` 的顺序随插入序变,两把都平的时候得有个铁定的次序,
     * 否则同一份数据每次渲染可能换序 —— 那正是用户抱怨的「上下跳」)。
     */
    return Object.values(this.rows).sort(
      (a, b) =>
        key(b) - key(a) ||
        (b.meta.updatedAt ?? 0) - (a.meta.updatedAt ?? 0) ||
        a.meta.id.localeCompare(b.meta.id),
    )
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

  async update(...infos: readonly SessionAppended[]): Promise<void> {
    for (const info of infos) this.take(info)
    await this.write()
  }

  private take(info: SessionAppended): void {
    const previous = this.rows[info.sessionId]
    const state = { ...emptyFold(info.sessionId), meta: previous?.meta ?? emptyFold(info.sessionId).meta }
    const meta = fold(state, info.record).meta
    const last = info.record.type === 'run/start'
      ? { lastProviderId: info.record.data.providerId, lastModelId: info.record.data.modelId }
      : { lastProviderId: previous?.lastProviderId ?? null, lastModelId: previous?.lastModelId ?? null }
    this.rows = { ...this.rows, [info.sessionId]: { meta, lastSeq: info.seq, byteLength: info.byteLength, ...last } }
  }

  private async rescan(id: string, file: string): Promise<SessionIndexRow> {
    const { records, goodLength } = parseLedgerText(await fs.readFile(file, 'utf8'))
    const sealed = records as SealedSessionRecord[]
    const lastRun = [...sealed].reverse().find(record => record.type === 'run/start')
    return {
      meta: foldMeta(id, sealed),
      lastSeq: sealed.length > 0 ? sealed[sealed.length - 1].seq : 0,
      byteLength: goodLength,
      lastProviderId: lastRun?.type === 'run/start' ? lastRun.data.providerId : null,
      lastModelId: lastRun?.type === 'run/start' ? lastRun.data.modelId : null,
    }
  }

  private write(): Promise<void> {
    const snapshot: SessionIndexFile = { version: SESSION_INDEX_VERSION, rows: this.rows }
    this.writing = this.writing.then(() => this.storage.writeJson(this.storage.pathOf('sessions-index.json'), snapshot))
    return this.writing
  }
}
