import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { sessionContract, type SessionCard, type SessionContract } from '@onething/contract/session'
import { emptyFold, fold } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { PAGE_MAX_LIMIT } from '@onething/contract/shapes'
import { normalizeWorkingDirectory } from '../../expose/projection'
import type { SessionSummary } from '../../expose/types'
import { getLogger } from '../../services/log'
import { messageOf } from '../kernel'
import type { SessionsBackend, SessionsPushTarget } from '../sessions-backend'
import { sidebarErrorText } from '../../expose/sidebar-errors'
import { t } from '../../i18n'
import type { CreateSessionOutcome, WorkdirOutcome } from '../sessions-source'
import { cardToSummary } from './card-summary'
import { newSessionModelOf, useNewSessionModels } from './model-defaults-next'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'
import { settleNewSessionPermission } from './permission-mode-next'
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
  /**
   * 建好之后、把 id 交出去之前要做完的事(永不抛)。缺省 `settleNewSessionPermission`:草稿态里切过的权限开关在这里兑现,
   * 第一句话起的那一轮就已经是切过的那一档(`permission-mode-next.ts` 文件头);不给就不做(测试)。
   */
  readonly afterCreate?: (sessionId: string) => Promise<void>
}

const DEFAULT_DEPS: NextSessionsDeps = {
  api: () => nextApi(sessionContract),
  stream: nextStream,
  spaces: () => syncNextSpaces(),
  afterCreate: (sessionId) => settleNewSessionPermission(sessionId),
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
/*
 * **只有「用户发消息」算活动**(2026-10-27,与后端 `session-index.list()` 同一把尺)。
 * 从前这里还有 `run/end` —— 助手回完一条就把会话顶到最上面,而用户当时可能正在
 * 另一条会话里说话,屏幕上就是列表来回跳。后端排序已经改成读 `lastUserMessageAt`,
 * 前端这一格必须跟着收窄,否则「本地先动一下、重拉又弹回去」。
 */
const ACTIVITY_RECORDS = new Set(['message/user'])

/** 一条 `session/created` 用契约 `fold` 折出的卡片(与后端 `session-index.ts` 的 `cardOf` 同形)。 */
function cardOfCreated(sessionId: string, record: SealedSessionRecord): SessionCard {
  const meta = fold(emptyFold(sessionId), record).meta
  return {
    id: meta.id,
    kind: meta.kind,
    spaceId: meta.spaceId,
    title: meta.title,
    workdir: meta.workdir,
    parentSessionId: meta.parentSessionId ?? null,
    ordinal: meta.ordinal ?? null,
    channel: meta.channel ?? null,
    providerId: meta.providerId,
    modelId: meta.modelId,
    pinned: meta.pinned,
    archived: meta.archived,
    deleted: meta.deleted,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    lastSeq: record.seq,
  }
}

/**
 * 一条卡片记录就地落进全库账(纯函数;没东西可改就原样交回那张表):不认识的 `session/created` 折出一行新的,
 * 认识的改名 / 置顶 / 换目录 / 换模型改那一格。别的(归档这类让它离开列表的)等整表重拉。
 */
function patchSummaryWith(all: readonly SessionSummary[], sessionId: string, record: SealedSessionRecord): readonly SessionSummary[] {
  const index = all.findIndex((s) => s.id === sessionId)
  if (index < 0) return record.type === 'session/created' ? [...all, cardToSummary(cardOfCreated(sessionId, record))] : all
  const data = record.data as Record<string, unknown>
  const current = all[index]
  let next: SessionSummary = current
  if (record.type === 'session/renamed' && typeof data.title === 'string') next = { ...current, title: data.title }
  else if (record.type === 'session/pinned' && typeof data.pinned === 'boolean') next = { ...current, isPinned: data.pinned }
  else if (record.type === 'session/workdir-changed' && typeof data.workdir === 'string') {
    next = { ...current, projectId: normalizeWorkingDirectory(data.workdir) }
  } else if (record.type === 'session/model-changed' && typeof data.modelId === 'string' && typeof data.providerId === 'string') {
    next = { ...current, model: data.modelId, provider: data.providerId }
  }
  if (next === current) return all
  const out = all.slice()
  out[index] = next
  return out
}

/**
 * 一条记录对列表意味着什么。纯判据,按次序:
 *  1. 删了 → 摘(`removeSessions`:停靠池与伴随面才会忘掉它);
 *  2. 全库账上没有这条会话 → 有人新建了 / 它在第一页之外 → 是建会话那一条就先就地落一行,再整表重拉;
 *  3. 卡片上的那几格变了 → 改名 / 置顶 / 换目录 / 换模型先就地改那一格,再整表重拉;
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
    /*
     * 先就地落一格,再整表重拉(笔 5 加):新会话列表按推送就地折,一条会话一建好它的行就在屏上了;而聊天区、终端瓦
     * 这些读的是这张全库账(「这条会话的工作目录」—— `content/dir-open.sessionDirOf`),要等 1 秒合并窗的那一发
     * 才知道它,于是「刚点开就点终端」开在了家目录。建 / 改名 / 置顶 / 换目录 / 换模型这几格就地落,重拉照旧兜底。
     */
    target.patchLedger((all) => patchSummaryWith(all, sessionId, record))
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
  /** 没有工作目录的就是聊天会话,契约不许它后补(`CHAT_WITH_WORKDIR`)。 */
  readonly workdirCanBeAddedLater = false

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

  /**
   * `session.create`。带上这个工作区记着的「新会话用哪一型」(`model-defaults-next.ts`;没挑过就不带,后端用它的缺省)。
   * 记着的那一型后端已经不认(`MODEL_NOT_FOUND`:扩展关了、端点删了)时把这一格忘掉、不带模型再建一次 —— 一型记错了
   * 不该让人建不出会话。建好之后先跑完 `afterCreate`(草稿态切过的权限开关在那里兑现)再交出 id。
   */
  async create(input: { spaceId: string; projectId: string | null; sessionKind?: 'project' }): Promise<CreateSessionOutcome> {
    const api = await this.#deps.api()
    const base = {
      spaceId: input.spaceId,
      ...(input.projectId ? { workdir: input.projectId } : {}),
      ...(input.sessionKind ? { kind: input.sessionKind } : {}),
    }
    const model = newSessionModelOf(input.spaceId)
    try {
      let sessionId: string
      try {
        sessionId = (await api.commands.create(model ? { ...base, providerId: model.providerId, modelId: model.modelId } : base)).id
      } catch (error) {
        if (!model || !(error instanceof ContractError) || error.code !== 'MODEL_NOT_FOUND') throw error
        useNewSessionModels.getState().forget(input.spaceId)
        sessionId = (await api.commands.create(base)).id
      }
      await this.#deps.afterCreate?.(sessionId)
      return { ok: true, sessionId }
    } catch (error) {
      // 具名错误(`SPACE_NOT_FOUND` …)的 message 就是后端那句原话,原样交出去;码一并交出去(笔 5:建会话失败
      // 与列表上的写失败经同一张表转人话,`expose/sidebar-errors.ts`)。
      return { ok: false, error: messageOf(error), ...(error instanceof ContractError ? { code: error.code } : {}) }
    }
  }

  /**
   * `session.setWorkdir`。换成了不必自己改列表:后端记一条 `session/workdir-changed`,推送那一路(`judgeRecord`)把
   * 卡片的工作目录就地换掉。没成按错误码换成新会话列表那张表里的一句(`expose/sidebar-errors.ts`,换目录那几种:
   * 跑着、线程跟项目、项目还有线程、目录不在 …),表里没有的退回后端原话。
   */
  async setWorkdir(sessionId: string, workdir: string): Promise<WorkdirOutcome> {
    try {
      await (await this.#deps.api()).commands.setWorkdir({ sessionId, workdir })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: sidebarErrorText({ code: error instanceof ContractError ? error.code : null, message: messageOf(error) }, t) }
    }
  }
}
