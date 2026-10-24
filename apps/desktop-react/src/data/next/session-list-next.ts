import type { ContractClient } from '@onething/client-next/client-next-client'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { PAGE_MAX_LIMIT } from '@onething/contract/shapes'
import type { SessionSummary } from '../../expose/types'
import { getLogger } from '../../services/log'
import { messageOf } from '../kernel'
import type { SessionsBackend, SessionsPushTarget } from '../sessions-backend'
import type { CreateSessionOutcome } from '../sessions-source'
import { cardToSummary } from './card-summary'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'
import { syncNextSpaces } from './spaces-next'

/**
 * **新后端那一套会话列表实现**(S4-b 笔 2「借旧列表」;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 2)。
 *
 * 接缝 `SessionsBackend`(`../sessions-backend.ts`)的三口:
 *  · 取数 —— `session.list` **只拉第一页**(每页最多 200;置顶在前、缺省不含归档),卡片经
 *    `card-summary.ts` 换成旧树认的 `SessionSummary`。分页拉齐是笔 5 新列表的事;
 *  · 推送判据 —— 全局流上每一条账本记录过一遍 `judgeRecord`(下面),结论经 `SessionsPushTarget` 落回
 *    `sessions-source.ts`:全库账、1 秒合并窗、两条「被摘 / 被删」接缝都还是那边那一份;流断过又接上时
 *    整表重拉一次;
 *  · 建会话 —— `session.create`。有目录就带 `workdir`(后端据此定成编程会话),没有就是聊天会话。
 *
 * **空间兜底**(笔 3):取全库账时并行拉一次新后端的空间清单交给工作区 store(`spaces-next.ts`),第一次投影之前
 * 「当前空间」就已解析到新后端认得的那一个 —— 壳记着的旧后端空间 id 不在清单里时落回缺省空间,列表不会按旧 id
 * 筛成空的,新建也不会带着它去撞 `SPACE_NOT_FOUND`。清单读不到不挡列表(记一句,下次整表重拉再对齐)。
 */
export interface NextSessionsDeps {
  readonly api: () => Promise<ContractClient<SessionContract>>
  readonly stream: () => NextStream
  /** 对齐「有哪些空间」。缺省 `syncNextSpaces()`;不给就不对齐(测试)。 */
  readonly spaces?: () => Promise<void>
}

const DEFAULT_DEPS: NextSessionsDeps = {
  api: () => nextApi(sessionContract),
  stream: nextStream,
  spaces: () => syncNextSpaces(),
}

const log = getLogger('next.sessions')

/**
 * 说明列表「哪一格变了、整表重拉最省事」的那几种记录。正本只点了建 / 改名 / 删 / 置顶四种;
 * 归档、换目录、换模型同样改卡片上的一格,一并整表重拉(经 1 秒合并窗,一次流里几十条也只拉一次)。
 */
const CARD_RECORDS = new Set([
  'session/created',
  'session/renamed',
  'session/pinned',
  'session/archived',
  'session/workdir-changed',
  'session/model-changed',
])

/** 一轮的开头与收场:这两种记录把那张卡的「最近活动」往前抬(就地一格,不重拉)。 */
const ACTIVITY_RECORDS = new Set(['message/user', 'run/end'])

/**
 * 一条记录对列表意味着什么。纯判据,按次序:
 *  1. 删了 → 摘(`removeSessions`:停靠池与伴随面才会忘掉它);
 *  2. 全库账上没有这条会话 → 有人新建了 / 它在第一页之外 → 整表重拉;
 *  3. 卡片上的那几格变了 → 整表重拉;
 *  4. 一轮开头或收场 → 把它的时间抬到这条记录的时刻(抬不动就原样返回,连重投影都不发);
 *  5. 其余不管。
 */
export function judgeRecord(target: SessionsPushTarget, sessionId: string, record: SealedSessionRecord): void {
  if (!sessionId) return
  if (record.type === 'session/deleted') {
    target.removeSessions(new Set([sessionId]))
    return
  }
  const known = target.ledger().some((s) => s.id === sessionId)
  if (!known || CARD_RECORDS.has(record.type)) {
    target.scheduleRefresh()
    return
  }
  if (ACTIVITY_RECORDS.has(record.type)) {
    target.patchLedger((all) =>
      all.some((s) => s.id === sessionId && s.updatedAt < record.time)
        ? all.map((s) => (s.id === sessionId ? { ...s, updatedAt: record.time } : s))
        : all,
    )
  }
}

export class NextSessionsBackend implements SessionsBackend {
  readonly #deps: NextSessionsDeps

  constructor(deps: NextSessionsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  async fetchSessions(): Promise<SessionSummary[]> {
    const api = await this.#deps.api()
    const [page] = await Promise.all([api.queries.list({ limit: PAGE_MAX_LIMIT }), this.#syncSpaces()])
    return page.items.map(cardToSummary)
  }

  async #syncSpaces(): Promise<void> {
    try {
      await this.#deps.spaces?.()
    } catch (error) {
      log.warn('spaces.list failed; current space left as is', messageOf(error))
    }
  }

  async listen(target: SessionsPushTarget): Promise<() => void> {
    const stream = this.#deps.stream()
    const offRecord = stream.onRecord((sessionId, record) => judgeRecord(target, sessionId, record))
    // 流断过又接上:断线期间的记录没收到,整表重拉一次(经 1 秒合并窗;按 seq 补齐是笔 4 的事)。
    const offReady = stream.onReady(({ first }) => {
      if (!first) target.scheduleRefresh()
    })
    await stream.ready()
    return () => {
      offRecord()
      offReady()
    }
  }

  async create(input: { spaceId: string; projectId: string | null }): Promise<CreateSessionOutcome> {
    const api = await this.#deps.api()
    try {
      const created = await api.commands.create({
        spaceId: input.spaceId,
        ...(input.projectId ? { workdir: input.projectId } : {}),
      })
      return { ok: true, sessionId: created.id }
    } catch (error) {
      // 具名错误(`SPACE_NOT_FOUND` …)的 message 就是后端那句原话,原样交出去。
      return { ok: false, error: messageOf(error) }
    }
  }
}
