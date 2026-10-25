import type { SessionSummary } from '../expose/types'
import type { CreateSessionOutcome, WorkdirOutcome } from './sessions-source'

/**
 * **会话列表的接缝**(S4-b 笔 1;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.2)。
 *
 * `sessions-source.ts` 里随后端而变的只有两处:**取数**(全库账从哪来、长什么样)与
 * **推送判据**(哪条推送说明列表脏了、该就地改哪一格、哪几条会话被删了)。这两处经这里
 * 走,各后端一套实现(旧的在 `sessions-backend-legacy.ts`);全库账、屏幕投影、1 秒合并窗、
 * 三张按需缓存、写路、两条「被摘 / 被删」接缝都留在 `sessions-source.ts`,两套实现共用。
 *
 * 判据判出来的结论经 `SessionsPushTarget` 落回去:实现只说「这条会话改名了 / 消息动了 /
 * 这几条被删了 / 来了一条不认识的」,不碰账本与缓存本身。
 */
export interface SessionsBackend {
  /**
   * 取一次**全库账**:这台机器上的全部会话,不按工作区过滤。后端说不行就抛,
   * 原话放在 `message` 里(调用方要把它与上一份列表一起留在屏上)。
   */
  fetchSessions: () => Promise<SessionSummary[]>
  /**
   * 订上推送,按这一侧的词汇判,结论经 `target` 落账。推送接上了才 resolve
   * (调用方先订上再拉,拉的那一刻起的推送不能漏),交回的函数把这一次订的全部退掉。
   */
  listen: (target: SessionsPushTarget) => Promise<() => void>
  /**
   * 建一条会话(S4-b 笔 2 加;改名 / 置顶 / 删 / 换目录这几口写留给笔 5)。`spaceId` 是调用方此刻
   * 站着的空间(后端不认识「当前空间」),`projectId` 是要落的工作目录,null = 不属于任何项目。
   *
   * 失败是**返回值**而不是抛出,与 `sessionMutation` 的接缝纪律同一条(判词在那只 mutation 头上):
   * 后端的原话要原样交给调用方去说。拿不到端口那一档照旧抛(调用方那一层把它收成同一种答案)。
   */
  create: (input: {
    spaceId: string
    projectId: string | null
    /**
     * 建成哪一种(10-25 方案一侧栏「在某目录开项目」):缺席 = 后端的缺省(有工作目录是编程会话,没有是聊天);
     * `project` = 项目会话(要有工作目录)。只有新后端认识项目,旧实现不读这一格。
     */
    sessionKind?: 'project'
  }) => Promise<CreateSessionOutcome>
  /**
   * 给一条已在的会话换工作目录(S4-d:目录瓦告知条上的「绑定…」与输入框上那枚目录丸)。失败是**返回值**,
   * `error` 是一句能直接画给人看的话(旧后端是它的原话,新后端按错误码换成字典里那一句,表里没有的退回原话)。
   */
  setWorkdir: (sessionId: string, workdir: string) => Promise<WorkdirOutcome>
  /**
   * 一条**还没有**工作目录的会话能不能补一个。旧后端能(会话不分种类);新后端不能 —— 没有工作目录的就是聊天会话,
   * 契约不许它有(`CHAT_WITH_WORKDIR`:要工作目录就建编程会话,正本 `desktop-data-layer.md` §4 ③)。界面据此决定
   * 告知条上画不画「绑定…」、输入框上画不画那颗「选择工作目录」。
   */
  readonly workdirCanBeAddedLater: boolean
}

/**
 * 列表那一侧交给判据的几只手。名字与 `sessions-source.ts` 文件头「SSE 的判据」那一节的
 * 判据 a–e 一一对得上:a 走 `scheduleRefresh`,b / c 走 `patchLedger`,c / d 走三只作废,
 * 删除走 `removeSessions`。
 */
export interface SessionsPushTarget {
  /** 全库账此刻那一份(判据 a 问「认不认识这条会话」)。还没拉到手时是一张空表。 */
  ledger: () => readonly SessionSummary[]
  /** 整表重拉,经 1 秒合并窗(一次流里几十条推送不该变成几十次取数)。 */
  scheduleRefresh: () => void
  /** 就地打一格增量到全库账上;`next` 没东西可改时必须原样返回那张表。 */
  patchLedger: (next: (all: readonly SessionSummary[]) => readonly SessionSummary[]) => void
  /** 这条会话的首页消息旧了(标脏,有人看着就后台补拉)。 */
  invalidateMessages: (sessionId: string) => void
  /** 这条会话的用户锚点旧了。 */
  invalidateMarkers: (sessionId: string) => void
  /** 这条会话的章节旧了(章是一轮跑完才推导出来的)。 */
  invalidateChapters: (sessionId: string) => void
  /** 这几条会话真的被删了(含级联的子会话):摘账、丢缓存、发「被摘」与「被删」两条接缝。 */
  removeSessions: (gone: ReadonlySet<string>) => void
}
