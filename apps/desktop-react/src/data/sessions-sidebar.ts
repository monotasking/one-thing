import type { StoreApi } from 'zustand/vanilla'
import { chooseBackend } from './backends'
import { NextSessionSidebar } from './next/session-sidebar-next'

/**
 * **新会话列表的数据层**(S4-b 笔 5;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §5、§6「笔 5」,
 * 交接 U58)。
 *
 * 它是一门**只有新实现**的业务:新会话列表是新设计,只接新后端;开关关着时 `sessionSidebar()` 答 `undefined`,
 * 调用方照旧画旧的那棵树(§2 末段)。挑的那一下走 `chooseBackend` 的 `NextOnlyChoice` 形 —— 而不是能力表的
 * `requires`:能力表答的是「这一份契约在不在」,旧后端恒答「全有」,说不出「此处该换成另一张列表」这种**互斥**的选择;
 * 何况这张列表要的不只是一句有没有,还要一份数据对象(卡片、目录清单、线程状态、写命令),那正是 `chooseBackend`
 * 交出来的东西。判据仍只在 `data/backends.ts` 那一处。
 *
 * 接缝按壳的领域说话:卡片是 `SidebarCard`(不是契约的 `SessionCard`),契约词汇只在 `data/next/` 里出现。
 * 分组、排序、筛选都不在这里 —— 那是 `expose/sidebar-model.ts` 的纯函数,这里只交事实与写路。
 */

/** 会话的种类(与后端同名三种)。线程是 `coding` 带 `parentId`。 */
export type SidebarCardKind = 'chat' | 'coding' | 'project'

/** 列表认的一张卡片。 */
export interface SidebarCard {
  readonly id: string
  readonly kind: SidebarCardKind
  readonly spaceId: string
  /** 标题;还没起标题是 `null`(界面给一句占位,不编一个名字)。 */
  readonly title: string | null
  /** 工作目录,已按绝对路径字面归一(与后端目录清单同一条归一);chat 会话是 `null`。 */
  readonly workdir: string | null
  /** 项目里的线程:父项目的 id;别的都是 `null`。 */
  readonly parentId: string | null
  /** 线程在项目里的短号(T1、T2…,按建立顺序,后端写在 `session/created` 里);别的是 `null`。 */
  readonly ordinal: number | null
  readonly pinned: boolean
  readonly archived: boolean
  /** 这一条最后用的服务商（卡片上的 `providerId`；没选过 / 还没跑过为 null）。 */
  readonly providerId?: string | null
  readonly modelId?: string | null
  /** 接 IM 的渠道会话(卡片上 `channel` 不为空)。 */
  readonly channel: boolean
  readonly createdAt: number
  /** 账本最后被写的时刻。**它回答「有人动过这条账」,不回答「人最近说了话」**。 */
  readonly updatedAt: number
  /**
   * **用户最后一次发消息的时刻**(2026-10-27)。列表的排序与「今天 / 昨天」分组读它 ——
   * `updatedAt` 会被 `run/end`、`permission/waived`、改名这些推高,于是 AI 每回一句,
   * 前端就把那条会话在组内重排一次(用户:「AI 在回复的过程中它也会来回上下排序」)。
   * 从没发过消息的为 `null`。
   */
  readonly lastUserMessageAt?: number | null
  /** 折到的最后一条账本记录的 seq(推送接不接得上、页与推送谁新,都按它判)。 */
  readonly lastSeq: number
}

/** 编程目录清单的一项(按空间分,后端算好的:手动加的 + 有会话的 − 隐藏的)。 */
export interface SidebarDir {
  readonly path: string
  /** 手动加的时刻;不是手动加的为 `null`。 */
  readonly addedAt: number | null
  /** 这个目录里会话最近一次更新与 `addedAt` 里大的那个。 */
  readonly activeAt: number
}

/** 线程的状态(与后端 `threads` 契约同名六种)。 */
export type SidebarThreadStatus = 'running' | 'waiting-approval' | 'blocked' | 'completed' | 'failed' | 'idle'

/**
 * 看板上的一行(S4-b 笔 5b;后端 `threads.board` 那一行的壳形)。状态的来历见 `docs/design/rewrite-2026-10/project.md` §2:
 * 等同意 / 进行中是核心事实(没有起始时刻),卡住 / 完成是线程自己的声明(`since` 是声明落账的时刻),失败是上一轮的收场。
 */
export interface SidebarThreadRow {
  readonly id: string
  /** 短号 T<n>。 */
  readonly ordinal: number
  readonly title: string | null
  readonly status: SidebarThreadStatus
  /** 卡住的原因 / 失败的报错;别的状态是 `null`。 */
  readonly reason: string | null
  /** 完成时的摘要;别的状态是 `null`。 */
  readonly summary: string | null
  /** 卡住 / 完成那条声明落账的时刻;别的状态是 `null`(后端不给)。 */
  readonly since: number | null
}

export interface SessionSidebarState {
  /** `initial` = 第一页还没回来;`ready` = 手上至少有第一页。 */
  readonly phase: 'initial' | 'ready'
  /** 所有页都拉齐了(第一页之后的页在空闲时补)。 */
  readonly complete: boolean
  /** 最近一次取列表失败的原话;成功一次就清掉。手上的卡片照旧留着(律②)。 */
  readonly error: string | null
  /** 全部空间、没删的会话(含线程;归档的只在「刚被归档」那一刻留着,投影会滤掉)。 */
  readonly cards: ReadonlyMap<string, SidebarCard>
  /** 当前空间的编程目录清单(后端缺省次序);还没拉到 / 刚换空间是 `null`。 */
  readonly dirs: { readonly spaceId: string; readonly items: readonly SidebarDir[] } | null
  /** 项目 id → 它的线程 id → 看板那一行(项目那一行亮不亮点、项目视图的看板、线程顶栏的状态都读它)。 */
  readonly threads: ReadonlyMap<string, ReadonlyMap<string, SidebarThreadRow>>
}

/**
 * 一次写的结局。失败是**返回值**而不是抛出(与 `sessionMutation` 同一条接缝纪律):`code` 是后端的错误码
 * (连不上之类没有码的是 `null`),`message` 是后端原话 —— 调用方按 `expose/sidebar-errors.ts` 那张表转人话,
 * 表里没有的退回原话。
 */
export type SidebarOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string | null; readonly message: string }

export interface SessionSidebarBackend {
  readonly store: StoreApi<SessionSidebarState>
  /** 起:订推送、拉第一页、其余页空闲时补。幂等(谁先挂上谁起,之后的是恒等)。 */
  start(): void
  /** 当前空间是它(第一次 / 换了):拉它的目录清单。同一个空间重复说是恒等。 */
  watchSpace(spaceId: string): void
  /** 目录清单可能变了(别处新建了编程会话之类):合并窗里重拉一次。 */
  refreshDirs(): void
  rename(sessionId: string, title: string): Promise<SidebarOutcome>
  setPinned(sessionId: string, pinned: boolean): Promise<SidebarOutcome>
  setArchived(sessionId: string, archived: boolean): Promise<SidebarOutcome>
  remove(sessionId: string): Promise<SidebarOutcome>
  setWorkdir(sessionId: string, workdir: string): Promise<SidebarOutcome>
  addDir(spaceId: string, path: string): Promise<SidebarOutcome>
  removeDir(spaceId: string, path: string): Promise<SidebarOutcome>
  /** 收掉订阅与计时器(这只模块被热更换掉时)。 */
  dispose(): void
}

/**
 * 造出来的那一份(热更换掉这只模块时要把它的订阅收掉;一个 `const` 持有器,不是模块级 `let`)。
 * `chooseBackend` 自己按工厂身份记住它,这里只为 dispose 再记一份。
 */
const built: { current?: SessionSidebarBackend } = {}

/** 模块级常量工厂(`chooseBackend` 按工厂身份记住造出来的那一份)。 */
const nextSidebar = (): SessionSidebarBackend => {
  built.current = new NextSessionSidebar()
  return built.current
}

/** 新会话列表那一份;旧后端下答 `undefined`(调用方画旧的那棵树)。只许在连通之后问。 */
export function sessionSidebar(): SessionSidebarBackend | undefined {
  return chooseBackend<SessionSidebarBackend>({ next: nextSidebar })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => built.current?.dispose())
}
