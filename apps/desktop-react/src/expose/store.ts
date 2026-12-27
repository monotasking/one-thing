import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import {
  currentSessions,
  onSessionsRemoved,
  useSessionsSource,
} from '../data/sessions-source'
import { useAgentsSource } from '../data/agents-source'
import { useModelsSource } from '../data/models-source'
import { chatSources } from '../data/chat-source'
import {
  bindNewSessionRef,
  enterSessionInWorkbench,
  openNewSessionPlaceholder,
  openSessionAtHome,
  summonNewSessionPlaceholder,
} from '../content/session-open'
import { sessionRefOf } from '../content/session-ref'
import { sessionPairsOf } from '../content/session-pairs'
import { activateScopeAfterCommit } from '../focus/after-commit'
import { findSession } from './projection'
import { notify } from '../services/notify'
import { t } from '../i18n'
import { useStageStore } from '../stage/store'
import {
  foldFlatIntoDefaultSpace,
  spreadSpace,
  stashSpace,
  type PerSpaceSpec,
  type PerSpaceState,
} from '../workspace/per-space'
import { DEFAULT_SPACE_ID } from '../workspace/types'
import { refId } from '../workbench/kinds'
import { useWorkbenchStore } from '../workbench/store'
import { ALL_SCOPE } from './scopes'
import { sidebarErrorText } from './sidebar-errors'
import * as T from './transitions'
import type { ExposeState, FocusDir, ProjectScope } from './types'

/**
 * 跟着工作区走的那两格(T-W1)。
 *
 * 从前是 `collapsedGroups`(折叠了哪些**项目组**);09-04 换成范围与展开的房间,
 * 而它们算家具的理由与那一格逐字相同:两格的键都是**这个空间里的东西**——
 * 范围里带的是项目目录,展开表里是房间会话 id,别的空间的键在这里连出现的机会
 * 都没有。一张跨空间共享的表,存的是一半永远用不上的键。
 */
/**
 * 置顶那一发的回执 —— **交给 UI 去播报**(设计 §3.3)。
 * store 不碰 `announce`:播报是可感知输出,产地该在渲染层那一侧
 * (`components/pin-announce.ts`),store 只如实说「翻成了哪一面、成没成、谁」。
 */
export interface TogglePinOutcome {
  ok: boolean
  isPinned: boolean
  name: string
}

interface ExposeFurniture {
  scope: ProjectScope
  expandedRooms: string[]
  /**
   * 09-04 第三格:收起来的分节。它算家具的理由与另外两格**不同** ——
   * 分节 id 不带任何空间里的东西(`today` / `month:2026-08` 到处一样),
   * 所以它本可以是一张全局表。跟着工作区分格是因为**这块面的记忆是整片的**:
   * 换个空间看见的是另一摞会话,「我在那边把八月收起来了」不该跟过来。
   */
  collapsedSections: string[]
}

export const EXPOSE_PER_SPACE: PerSpaceSpec<ExposeStore, ExposeFurniture> = {
  pick: (s) => ({
    scope: s.scope,
    expandedRooms: s.expandedRooms,
    collapsedSections: s.collapsedSections,
  }),
  factory: () => ({ scope: ALL_SCOPE, expandedRooms: [], collapsedSections: [] }),
}

/**
 * 状态机问屏幕的那两件事。`now` 每次现读 —— 分节是按「此刻」落的桶,
 * 一个记在模块里的时间会让今天的会话在跨过午夜之后仍然待在「今天」那一节。
 */
function facts(): T.ListFacts {
  return {
    sessions: currentSessions(),
    now: Date.now(),
    // 分屏那一对在列表里只占一行(纯函数 `collapseSessionPairs`,渲染层读同一份)。
    pairs: sessionPairsOf(useWorkbenchStore.getState().regions),
  }
}

interface ExposeStore extends ExposeState, PerSpaceState<ExposeFurniture> {
  /** 开场归位。这块面一挂载就叫一次 —— 「在场即开场」只有挂载这一个时刻。 */
  open: () => void
  escape: () => void
  openQuickLook: (sessionId: string) => void
  closeQuickLook: () => void
  /** 活动行上下走(一维;树的 ←→ 走 treeKey)。 */
  moveFocus: (dir: FocusDir) => void
  /** 树语义的 ←→ 与 Home / End(§3.2)。 */
  treeKey: (intent: T.TreeKeyIntent) => void
  /** 搜索框把键盘交给列表(只点亮锚点,不移动)。 */
  focusGrid: () => void
  quickLookPrev: () => void
  quickLookNext: () => void
  /** 换侧栏那一格范围。 */
  setScope: (scope: ProjectScope) => void
  /** 房间展开 / 收起(子行是 work / agent)。 */
  toggleRoom: (sessionId: string) => void
  expandRoom: (sessionId: string) => void
  collapseRoom: (sessionId: string) => void
  /** 分节收 / 展(09-04 用户报「分组没法收」)。 */
  toggleSection: (sectionId: string) => void
  expandSection: (sectionId: string) => void
  collapseSection: (sectionId: string) => void
  /**
   * ↵ 落在活动行上。**两档由行的形态决定**(纯函数 `T.activateRow` 判),
   * 会话那一档还要接着走 `enterSession` 的整套编排 —— 那一半只有壳做得了。
   */
  activateRow: () => void
  /**
   * 置顶 / 取消置顶。**它不是形态机的一格** —— `isPinned` 是账本上的事实
   * (`sessions.updatePin`),所以这一口直接走数据源的写路,列表由对账重拉带回来。
   * 落在这层壳里的理由与 `newSession` 逐字相同:动作的编排点只该有一个。
   */
  togglePin: (sessionId: string) => Promise<TogglePinOutcome | null>
  setQuery: (query: string) => void
  /**
   * 搜索行的两档(09-12 方向 A §3.1)。它们**不碰焦点** —— 「开什么焦点进什么」
   * 由那块面自己在提交之后 `activate()` 一句(见 NavRows),纯函数与 store
   * 都不认识 DOM。
   */
  openSearch: () => void
  closeSearch: () => void
  /**
   * **离开活动路径那一拍把筛选行收回**(A6)。谁调它:`ExposeView` 里那颗订着
   * 「我在不在活动路径上」的叶子 —— 判据走响应链,**不加 keydown / focusout
   * 监听,不读 `activeElement`**(三条零基线硬闸)。两档全在纯函数里。
   */
  leaveExpose: () => void
  /**
   * 原地改名的两档(A2)。形与搜索行那两档相同(纯函数翻一格形态),但**焦点
   * 这一半不同**:开搜索行的人是那块面自己(落点由 `restingTarget` 自然答对),
   * 而开改名的人是一张**正在卸载的菜单** —— 它卸载时会做一次结构性归还,把焦点
   * 拽回右键之前那个元素。所以 `startRename` 要**点一次名**
   * (`activateScopeAfterCommit('expose')`),病历整段在 `SessionRename.tsx`
   * 的文件头与下面那句实现上。
   */
  startRename: (sessionId: string) => void
  cancelRename: () => void
  /**
   * 落定一次改名。**屏幕上那只框当场收回**(不等往返),写路走数据源的
   * `rename`(就地更新 + 重拉对账);答案原样交出去,由渲染层决定怎么说
   * (与 `togglePin` 逐字同一条接缝纪律:store 不碰 `announce`)。
   *
   * 空串 / 没变在数据源那一层就是「当没改」(答 `{ ok: true }`),所以这里
   * 不再判一遍 —— 判据只有一个产地。
   */
  commitRename: (
    sessionId: string,
    newName: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>
  /**
   * 删一条会话(A2)。**编排点落在这层壳里**,理由与 `newSession` / `enterSession`
   * 逐字相同:这一下要同时碰拼贴台(把开着它的格子摘掉)与数据源(那一发写),
   * 两个谁也不该认识谁。
   *
   * 次序即语义:**先摘格子,再删账本**。反过来的话账本先没了 →
   * `session:removed` 到达 → `sweepRefs` 那条清洗路会把中央区最后一格**原位换成
   * 新播的一格**(种类自述的 `resident.seed`),而那正是「删完之后屏幕上莫名
   * 出现一条新会话」的来路;先摘则那一格是用户点着关的,收场看得懂。
   * 摘不掉(常驻最后一格)也照删 —— 账本的事实与屏幕摆着谁是两件事,
   * 账本没了之后那一格由清洗路换成新播的一格,那是它该有的收场。
   *
   * 确认那一问**不在这里**:它是一次可感知的打断,产地在渲染层(菜单那一行,
   * `ui/Dialog` 的 `useConfirm`)。store 收到的调用就是「已经确认了」。
   */
  deleteSession: (sessionId: string) => Promise<{ ok: true } | { ok: false; error: string }>
  /**
   * 进一条会话。`quiet`(S4-b 笔 5,新会话列表切模式时回到那种模式上次打开的会话):只换会话,**不**把焦点送进
   * 输入面板、**不**把这块面收回 Dock —— 人此刻在列表上切模式,键盘与面板都该留在原处。缺省(不给)与从前逐字相同。
   */
  enterSession: (sessionId: string, options?: { quiet?: boolean }) => void
  /**
   * **新建 = 只开一片空白页,不落库**(2026-12-25 用户裁定:空会话不进账本,
   * 侧栏不该堆一堆没人说过话的空行)。`projectId` = 首次发送兑现时落在哪个项目下
   * (null = 不属于任何项目),那一刻先记在 `newSessionDraft` 上 —— 家按**点新建
   * 那一刻**算,不按发送那一刻算(人可能中间切去了别的项目的会话)。
   *
   * 空白页上已经打的字、贴的附件由 composer 草稿(键 `''`)收着,切走再切回都在;
   * 已经开着空白页时再按新建 = 回到那一片,不再开第二片。
   *
   * 首次发送由 `materializeNewSession` 兑现成真会话 —— **所有新建入口同一路**
   * (2026-12-26 用户裁定:编程模式新建、目录右键开编程 / 开项目、⌘T 也一样,
   * 点多少下都不该有 Untitled 空行进账本)。
   */
  newSession: (projectId: string | null, options?: NewSessionOptions) => Promise<void>
  /** ⌘N 那一条:落在**当前会话所属的项目**下;没有当前会话就不属于任何项目。 */
  newSessionInCurrentProject: (options?: NewSessionOptions) => Promise<void>
  /**
   * **空白页的首次发送:把草稿兑现成真会话**(composer/sink.startSession 唯一调用点)。
   * 落库那一半在模块级 `createSession` 上;座位三格里 bind 固定
   * `carryDraft: false` —— 那句话已经交给新会话了,再带回来就是发完又在框里留一份。
   * 没建成时把 `newSessionDraft` 记回去:人还在空白页里,下一发仍按点新建那一刻的家。
   */
  materializeNewSession: () => Promise<string | undefined>
  /**
   * **⌘T:只占位,不摆**(K2 的「只建不摆」在空白页时代的对应物)。
   *
   * 项目判据与 `newSessionInCurrentProject` 逐字相同,家记在 `newSessionDraft` 上。
   * 返回**保留键**(`session:new` 的 key)由叫它的那片叶摆成相邻一格(⌘T 的语义
   * 是「紧挨着当前那一格再来一格」);已经开着空白页时召唤那一片、返回
   * `undefined`(不再开第二片),首次发送同样由 `materializeNewSession` 兑现。
   */
  newSessionDetached: () => Promise<string | undefined>
}

/**
 * 和 stage/store.ts 一样:store 只是 transitions 的一层壳,
 * 每个 action 都是 set(transitions.f)。逻辑写在这里就测不到了。
 *
 * D1 之后它多了一份职责,而且只有这一份:**把「此刻有哪些组」交给纯函数**。
 * 纯函数不认识数据源(不然它就不纯了),组件也不该为了按一下方向键去取一次数据 ——
 * 所以这层壳是那个唯一的接缝,`currentSessions()`(与「此刻」)只在这里出现。
 *
 * 另外两处「组合」同样只能落在壳里:
 *  - enterSession:换会话之后顺手把这块面收回 Dock(纯函数不认识 Placement);
 *  - openQuickLook / enterSession:顺手让数据源去拉那条会话的首页消息与章节
 *    (「按需」的需求正是在这两个动作发生的)。
 */
/**
 * 「此刻有一次新建正在飞」。模块级而不是 store 字段:它不是可渲染状态,
 * 而且**没有任何一处画它** —— 建会话是一次往返,不该为它长出一个转圈的按钮。
 *
 * 它挡的是按住 ⌘N 不放:键盘自动重复一秒能发十几次,那会真的建出十几条会话。
 * 一次一条,飞着的时候后来的那几下当没按 —— 而不是排队(排队等于延迟发作)。
 */
let creating = false

interface NewSessionDraft {
  readonly projectId: string | null
  readonly options?: NewSessionOptions
}

const newSessionDraft = create<{ readonly draft: NewSessionDraft | null }>()(() => ({ draft: null }))

function setNewSessionDraft(draft: NewSessionDraft | null): void {
  newSessionDraft.setState({ draft })
}

export function resetPendingNewSessionDraft(): void {
  setNewSessionDraft(null)
}

function newSessionDraftNow(): NewSessionDraft {
  return newSessionDraft.getState().draft ?? { projectId: currentProjectIdOf(useExposeStore.getState().envSessionId) }
}

export function newSessionDirNow(): string | null {
  return newSessionDraftNow().projectId
}

export function useNewSessionDir(): string | null {
  const draft = newSessionDraft((st) => st.draft)
  const env = useExposeStore((st) => st.envSessionId)
  const envDir = useSessionsSource((st) => findSession(st.sessions, env)?.projectId ?? null)
  return draft ? draft.projectId : envDir
}

export function chooseNewSessionDir(path: string): void {
  setNewSessionDraft({ ...newSessionDraftNow(), projectId: path })
}

/**
 * **「开会话 → 焦点进输入面板」排在召唤那条落焦之后**(§3.5 规则 2;W7-p 裁定 6 的接缝)。
 *
 * ── 为什么不能是一句同步的 `activateScope` ──────────────────────────────
 * 这一下同时有**两条**落焦规则在跑:
 *  · 召唤那条 —— `stage.summonRef` 的第三态「看得见、焦点不在里面 → 送焦点」,
 *    它经 `workbench/focus-into.focusIntoRefAfterCommit` **排在 React 提交之后**
 *    (一拍微任务 + 一帧,判词写在那只文件上);
 *  · 会话那条 —— 就是这一句,§3.5 规则 2。
 * 同步写在这里的话它**先**跑,随后召唤那条后到,把焦点从输入框拽进聊天正文层 ——
 * `gate:focus` 场景 8 当场红(真机读数:焦点落在 `[chat-stream]`,作用域 `chat`)。
 *
 * ── 谁该赢:会话那条 ────────────────────────────────────────────────────
 * 中央区那一形里,「那格内容自己」与「输入面板」本来就是同一台聊天的两半,而
 * §3.5 规则 2 明写落点是输入面板 —— 点一条会话就是要打字。所以这一句用**同一
 * 副排法**(`focus/after-commit.activateScopeAfterCommit`,唯一产地),于是两条
 * 规则落在同一拍的同两个队列里,而这一条排在后面注册 —— 队列是 FIFO,后注册的
 * 后跑,它因此是最后一句话。次序不是巧合:`summonRef` 那一句就写在这一句上面,
 * 读代码的次序就是落焦的次序。
 *
 * **排法本身不在这只文件里**(W7-p 修一轮裁定 5):它从前在这里抄了一份
 * `focus-into.ts` 的微任务 + 帧,而「为什么是这一副队列」的判词只写在那一头 ——
 * 抄的人看不见判词,改的人也就不知道自己在改什么。今天它整件在 `focus/after-commit.ts`。
 *
 * 架子 / 浮窗那两形不走这里(判词在调用点上):那时输入框不是它自己的。
 */
function focusComposerAfterCommit(owner?: string): void {
  activateScopeAfterCommit('composer', { owner, reason: 'open' })
}

/**
 * **「当前项目」= 环境会话的那个**(W5-b 裁定 3 的第三义)。没有环境会话
 * (刚启动 / 上一条被删)就是 null —— 不去猜一个「最近用过的项目」,那是编。
 *
 * 读 `envSessionId` 而不是 `currentSessionId`:焦点此刻可能停在一片文件叶
 * 上,而「我上一次在哪条会话里干活」才是新建那一下该继承的那个项目 —— 与文件树
 * 的根、检索的 cwd 是同一句话,所以读同一格。
 *
 * K2 把它从 `newSessionInCurrentProject` 里抽出来,因为⌘T 那条路(只建不摆)
 * 要的是**同一个**判据 —— 抄第二遍就是两个产地。
 */
function currentProjectIdOf(envSessionId: string | null): string | null {
  return findSession(currentSessions(), envSessionId)?.projectId ?? null
}

/**
 * **建一条会话时,那一格摆在哪**(K2)。
 *
 * ── 为什么是一格注入的对象,而不是一个 `detached` 布尔 ─────────────────────
 * 摆放这件事在建会话的流程里有**三个落点**(建之前占位、建成那一刻绑真 id、
 * 收尾时成为当前会话并落焦),而且它们之间夹着「兑现预选 agent / 模型」这些
 * 与摆放无关的步骤 —— 一个布尔要在三处各写一次 `if`,那正是「按能力枚举」。
 * 交一格座位进来,创建那一半于是一个 `if` 都没有:`null` = 不摆。
 *
 * 两种实现各在它的调用点上:⌘N 那条是「在焦点会话叶原位换成新的」,
 * ⌘T 那条是 `null`(叶自己摆)。
 */
interface NewSessionSeat {
  /** 建之前先在屏幕上占好位。答一口「建不成就换回去」(没占到位 = null)。 */
  reserve(): (() => void) | null
  /**
   * 建成的那一刻:把占位那一格原位绑成真 id(叶不重挂)。
   * `carryDraft` = 把保留键那一格里人当场打的字交给新 id(`false`:首开草稿态
   * 那句发送已经把稿用掉了,判词在 `NewSessionOptions.carryDraft`)。
   */
  bind(sessionId: string, carryDraft: boolean): void
  /** 收尾:让它成为当前会话、焦点进输入面板。 */
  enter(sessionId: string): void
}

/**
 * 建会话的可选格(10-25 方案一侧栏「在某目录开项目」):`sessionKind: 'project'` = 建一条项目会话(要带工作目录,
 * 只有新后端认识);缺席 = 照旧(有工作目录是编程会话,没有是聊天)。别的一切(占位、飞行闸、落焦)与普通新建同一条路。
 */
export interface NewSessionOptions {
  readonly sessionKind?: 'project'
  /**
   * **绑真 id 时把保留键那格的草稿交给它**(缺省 true)。
   *
   * 空白页上人当场就能打字;落库建成之后那一格换成 `session:<id>`,输入面板
   * 重挂一次 —— 缺省要把那份稿带过去,否则刚打的字当场消失(用户报的
   * 「新建会话后,之前的数据变为空数据」)。
   *
   * **空白页首次发送兑现那一路固定 false**:那句话已经交给新会话了,再带回来
   * 就是发完又在框里留一份同样的字(`materializeNewSession` 自己钉死,不看这一格)。
   */
  readonly carryDraft?: boolean
}

/**
 * **建一条会话:创建那一半**(K2 从 `newSession` 里原样拆出来,次序一个字没动)。
 *
 * 「一次一条」那道飞行闸(`creating`)、失败提示、workdir 警告、兑现预选
 * agent / 模型、以及最后那一次 `chatSources.open` 都在这里 —— 它们是**建一条
 * 会话**这件事的一部分,与它摆在屏幕上的哪一格无关。摆放那一半由 `seat` 说,
 * `null` = 不摆(⌘T:摆到哪儿由叫它的那片叶说了算)。
 */
async function createSession(
  projectId: string | null,
  seat: NewSessionSeat | null,
  options?: NewSessionOptions,
): Promise<string | undefined> {
  if (creating) return undefined
  creating = true
  /*
   * **先在焦点会话叶原位开一片空会话,再去建**(W5-b 交付 3)。
   * 屏幕当场就是那片空会话,人可以立刻打字;建成之后由 `bindNewSessionRef`
   * 把那一格原位绑成真 id(叶不重挂)。建不成就换回去 —— 判词与那口
   * 「换回去」写在 `openNewSessionPlaceholder` 上。
   *
   * 首开草稿态那条路(焦点叶已经是保留键)整件是恒等变换。
   */
  const undoPlaceholder = seat?.reserve() ?? null
  let outcome
  try {
    outcome = await useSessionsSource.getState().create(projectId, options?.sessionKind)
  } finally {
    creating = false
  }
  if (!outcome.ok) {
    undoPlaceholder?.()
    notify({
      level: 'error',
      source: 'session.create',
      title: t('notify.createSessionFailed'),
      // 带了后端错误码(新后端)就按列表那张表转人话(`sidebar-errors.ts`),没带的(旧后端)原话照旧。
      body: outcome.code ? sidebarErrorText({ code: outcome.code, message: outcome.error }, t) : outcome.error,
      detail: outcome.error,
    })
    return undefined
  }
  // 那一格保留键当场绑成真 id(原位,叶不重挂)。草稿交接由 `carryDraft` 说。
  seat?.bind(outcome.sessionId, options?.carryDraft !== false)
  if (outcome.workdirError) {
    // 会话建成但没归进项目(第二步落目录被后端拒了)。warn 不拦路:
    // 人还能聊,只是外部 agent 这类要目录的活会拒启 —— 后端原话给全。
    notify({
      level: 'warn',
      source: 'session.create',
      title: t('notify.bindWorkdirFailed'),
      body: outcome.workdirError,
      detail: outcome.workdirError,
    })
  }
  void useAgentsSource.getState().applyPendingAgent(outcome.sessionId)
  /*
   * 同一步的第二笔:草稿态选过的模型也在这里兑现(D2 波一)。
   *
   * 接缝选在这里而不是 `composer/sink.startSession` 的返回处,理由是这个
   * 函数头上那句话:**建会话的唯一编排点**。「新会话要带上哪些预选」是
   * 建会话这件事的一部分,agent 与模型是同一类账;摊到 sink 里就成了
   * 两处各兑现一格,而 ⌘N 那条路(不经过 composer)会漏掉模型那一格。
   * 同样**不 await**:顺手落一笔,失败自己 notify(warn)。
   */
  void useModelsSource.getState().applyPendingModel(outcome.sessionId)
  // 焦点进输入面板那一句在 `enterSession` 里(下面那一行就走了它)——
  // R2 之前这里还要自己叫一次那口单槽接缝(`composer/focus.ts`,本批退役)。
  seat?.enter(outcome.sessionId)
  /*
   * 平时没人在这里显式开聊天面 —— ChatStream 有个 effect 盯着「当前会话」,
   * 换一条它就 open 一次。但 effect 要等 React 提交完那一帧才跑,而
   * **紧接着就要发第一句话**的那条路(首开草稿态)等不了:发送读的是
   * chat-source 里的当前会话,那一格正是 open 设的。
   *
   * 所以这层壳自己开一次。两条理由让它是 await 而不是 void:
   *  - open 先订阅再起底,等它回来才保证这一轮的事件一条不漏;
   *  - open 对同一条会话是**幂等**的(已经开着就当场返回),
   *    所以后来那次 effect 里的 open 是恒等变换,不是第二次起底。
   */
  await chatSources.acquire(outcome.sessionId).open()
  return outcome.sessionId
}

export const useExposeStore = create<ExposeStore>()(
  persist(
    (set, get) => ({
      ...T.initialExposeState,
      byWorkspace: {},

      open: () => set((s) => T.open(s, facts())),
      escape: () => set(T.escape),
      openQuickLook: (sessionId) => {
        set((s) => T.openQuickLook(s, sessionId))
        /*
         * 去拉那条会话的首页消息 —— **前提是这一下真的开出了 Quick Look**。
         * 活动行落在节头上时那口是恒等变换(节头没有正文可预览),这里跟着
         * 什么都不做:判据只有纯函数一处,壳读的是它的**结果**而不是再判一遍。
         */
        const view = get().view
        if (view.mode === 'quicklook' && view.sessionId === sessionId) {
          void useSessionsSource.getState().ensureMessages(sessionId)
        }
      },
      closeQuickLook: () => set(T.closeQuickLook),
      moveFocus: (dir) => set((s) => T.moveFocus(s, dir, facts())),
      treeKey: (intent) => set((s) => T.treeKey(s, intent, facts())),
      focusGrid: () => set((s) => T.focusGrid(s, facts())),
      quickLookPrev: () => {
        set((s) => T.quickLookPrev(s, facts()))
        const view = useExposeStore.getState().view
        if (view.mode === 'quicklook') void useSessionsSource.getState().ensureMessages(view.sessionId)
      },
      quickLookNext: () => {
        set((s) => T.quickLookNext(s, facts()))
        const view = useExposeStore.getState().view
        if (view.mode === 'quicklook') void useSessionsSource.getState().ensureMessages(view.sessionId)
      },
      setScope: (scope) => set((s) => T.setScope(s, scope, facts())),
      toggleRoom: (sessionId) => set((s) => T.toggleRoom(s, sessionId, facts())),
      expandRoom: (sessionId) => set((s) => T.expandRoom(s, sessionId)),
      collapseRoom: (sessionId) => set((s) => T.collapseRoom(s, sessionId, facts())),
      toggleSection: (sectionId) => set((s) => T.toggleSection(s, sectionId, facts())),
      expandSection: (sectionId) => set((s) => T.expandSection(s, sectionId)),
      collapseSection: (sectionId) => set((s) => T.collapseSection(s, sectionId, facts())),
      activateRow: () => {
        // 判在纯函数里(有单测),壳只执行它交出来的那两半。
        const { state, enterSessionId } = T.activateRow(get(), facts())
        set(state)
        if (enterSessionId) get().enterSession(enterSessionId)
      },
      /*
       * 置顶走**写路**而不是形态机:屏幕上那一格 `isPinned` 的产地是账本,
       * 乐观地先改一份本地副本等于开第二份真相(而后端 pin 不推事件,只能靠
       * `settle` 里那一发重拉对账 —— 见 sessions-source 的 `pin` 那一口)。
       *
       * 失败**不弹通知**:这一层与 `newSession` 的接缝纪律不同 —— 那一口的失败
       * 会让用户「按了新建什么都没发生」,而这一口失败时图钉原样翻了回去,屏幕自己
       * 就说明白了。原话进不了任何地方是留账(见交卷报),不是静默吞:
       * 数据源那一层已经把它记进了 mutation 的错误格。
       *
       * P1 补两样:①数据源那一口先打**乐观补丁**(行当场搬家,律①),
       * ②这里把回执交出去,由渲染层 `announce` 播报一句(设计 §3.3)——
       * 播报**零 Toast**,与「复制类反馈就地」同一条纪律。
       */
      togglePin: async (sessionId) => {
        const session = findSession(currentSessions(), sessionId)
        if (!session) return null
        const isPinned = !session.isPinned
        const outcome = await useSessionsSource.getState().setPinned(sessionId, isPinned)
        return { ok: outcome.ok, isPinned, name: session.title }
      },
      // 搜索词一变,焦点可能落到一行被过滤掉的行上 —— 纯函数要那份名册才夹得住。
      setQuery: (query) => set((s) => T.setQuery(s, query, facts())),
      openSearch: () => set(T.openSearch),
      // 收回去连词一起清 —— 清了词焦点可能落在一行只存在于搜索结果里的子行上,
      // 所以这一口也要那份名册(判据全在纯函数 `T.closeSearch`)。
      closeSearch: () => set((s) => T.closeSearch(s, facts())),
      // 没词那一档落到 `closeSearch` 身上,所以同样要那份名册(判据在纯函数里)。
      leaveExpose: () => set((s) => T.leaveExpose(s, facts())),
      startRename: (sessionId) => {
        set((s) => T.startRename(s, sessionId))
        /*
         * **「开的人点名、被开的那一格挂载时自己取走」**(§3.5 规则 2;与
         * `focusComposerAfterCommit` 同一副队列、同一条判词)。
         *
         * 这一句是真机 bug 修出来的,病历整段在 `components/SessionRename.tsx`
         * 的文件头上:弹这张表的菜单卸载时会做一次**结构性归还**(焦点回右键
         * 之前那个元素 —— 通常是聊天输入框),而那只框自己 focus 一下**不算
         * 「别人接管了键盘」**(它在同一个作用域内部移动焦点),于是归还照跑、
         * 焦点被拽走。所以这里由**开它的人**点一次名:`activateScopeAfterCommit`
         * 的 rAF 那一拍排在归还那一拍之后(两个队列都是 FIFO,而归还是在 React
         * 提交里才排上的),落点由 `ExposeView.restingTarget` 的第一档答 ——
         * 那一档就是改名框。
         *
         * 它落在这层壳里而不是菜单那一行上,理由与 `enterSession` 逐字相同:
         * **一件事一个编排点** —— 哪天再多一条进原地改名的路(键位 / 命令面),
         * 焦点这一半自动跟着走。
         */
        activateScopeAfterCommit('expose', { reason: 'open' })
      },
      cancelRename: () => set(T.stopRename),
      commitRename: async (sessionId, newName) => {
        // 形态先收(屏幕上那只框当场没了),再打那一发 —— 反过来会留一只
        // 「还在飞、但看起来能继续打字」的框,而律③要的反馈是**行上的字换了**,
        // 不是框变灰(改名这一口的结果全在屏幕上,与置顶同一族)。
        set(T.stopRename)
        return useSessionsSource.getState().rename(sessionId, newName)
      },
      deleteSession: async (sessionId) => {
        // 先摘格子(判词在接口注释上:反过来会被清洗路换成一条新播的会话),
        // 再删账本。摘不掉照删 —— 账本的事实不受「屏幕上摆着谁」的限制。
        useWorkbenchStore.getState().closeRef(sessionRefOf(sessionId))
        // 改名框正开在这一条上就顺手收掉:那条会话马上就不在了。
        if (get().renamingId === sessionId) set(T.stopRename)
        return useSessionsSource.getState().remove(sessionId)
      },
      enterSession: (sessionId, options) => {
        const quiet = options?.quiet === true
        set((s) => T.enterSession(s, sessionId))
        /*
         * **它已经开着 → 切过去**(W7-p 裁定 6 的 B4,审计 A)。
         *
         * 病历:那条会话开在**右架子**里(架子收着)/ 开在压在底下的一扇浮窗里 /
         * 是某片叶上的非活动 tab —— 点它,屏幕上一动不动。从前这一层只有
         * `enterSessionInWorkbench` 的第①档,而那一档只 `activateTab` 一句:
         * 「点名那一格」对一条收起来的架子什么都不是。
         *
         * 今天先走**召唤**(`stage.summonRef`,与 Dock 瓦 / 快捷键同一台四态机器,
         * 意图 `reveal` —— 「切过去」没有反面,焦点已经在里面时什么都不做)。
         * 它答得出住处 = 这条会话开着,那一下已经办完(露架子 / 置顶浮窗 /
         * 点名 tab / 送焦点);答 `null` = 哪儿都没开着 → 才走原来那条
         * 「顶替焦点那片会话叶」(判词在 `content/session-open.ts` 的三档上)。
         *
         * **不新开、不顶替**正是这一格要的:一条已经摆在右架子上的会话,点它
         * 不该在中央区再开一格,更不该把中央区正看着的那条顶掉。
         */
        const reveal = () => useStageStore.getState().summonRef(sessionRefOf(sessionId), 'reveal')
        const where = reveal() ?? (openSessionAtHome(sessionId) ? reveal() : null)
        if (where === null) enterSessionInWorkbench(sessionId)
        /*
         * 「开会话 → 焦点进它的输入面板」(§3.5 规则 2)。落在这一层而不是各个
         * 入口上,理由与这个函数头上那句话逐字相同:**进会话的唯一编排点**——
         * 卡上单击、Quick Look 里的 ↵、检索面里的一行、建完一条新会话,四条路
         * 都从这儿过。输入面板还没挂起来时它答 false,什么都不做。
         */
        if (!quiet) focusComposerAfterCommit(where === null || where === 'center' ? undefined : refId(sessionRefOf(sessionId)))
        /*
         * 进了会话,消息流成了「此刻要看的东西」。
         *
         * **首页消息那一发已经删掉了**(2026-09-10 工单 5 ⑧):`ensureMessages`
         * 拉的是 `sessions.getMessagesPage`,而那条读法交的是**整份抄本的尾 20
         * 条**——真店夹具上量出来 **2,295,530 字节**,比聊天区自己那一页
         * (`resources.read(page)`,134,973 B)大 17 倍,而且它与那一页在同一
         * 瞬间抢同一条连接:冷载上屏 1146ms 里有它一份。
         *
         * 它在这里从来就没有消费者:`messagesQuery` 的唯一读者是 Quick Look 那块
         * 预览面(`useSessionMessages`),而 Quick Look 自己在挂载时就 ensure 一次
         * (它必须——缓存会被 SSE 作废)。进会话预取一份**只有预览面才看的东西**,
         * 买的是「万一等会儿开 Quick Look」,付的是每一次冷开 2.3MB。
         */
        void useSessionsSource.getState().ensureChapters(sessionId)
      },

      /*
       * 只开空白页:已开着就切过去(召唤那一台四态机器),没开着就在焦点会话叶
       * 原位换一片(没有宿主叶时它自己开到中央区)。**不碰 expose 形态机** ——
       * 空白页不在账本里,环境会话仍是人最后干活的那条真会话。
       * 落焦与 enterSession 同一副队列:新建的下一秒就是打字。
       */
      newSession: async (projectId, options) => {
        setNewSessionDraft({ projectId, options })
        if (!summonNewSessionPlaceholder()) openNewSessionPlaceholder()
        focusComposerAfterCommit()
      },

      newSessionInCurrentProject: (options) =>
        get().newSession(currentProjectIdOf(get().envSessionId), options),

      materializeNewSession: async () => {
        const pending = newSessionDraftNow()
        setNewSessionDraft(pending)
        const sessionId = await createSession(pending.projectId, {
          reserve: openNewSessionPlaceholder,
          bind: (bound) => {
            bindNewSessionRef(bound, { carryDraft: false })
          },
          enter: (bound) => {
            get().enterSession(bound)
          },
        }, { ...pending.options, carryDraft: false })
        if (sessionId && newSessionDraft.getState().draft === pending) setNewSessionDraft(null)
        return sessionId
      },

      /*
       * ⌘T 也只占位:家记在 newSessionDraft 上,已开着空白页就召唤那一片(不再开
       * 第二片),否则把保留键交给调用方去摆相邻一格。落库在首次发送。
       */
      newSessionDetached: async () => {
        setNewSessionDraft({ projectId: currentProjectIdOf(get().envSessionId) })
        if (summonNewSessionPlaceholder()) return undefined
        return sessionRefOf('').key
      },
    }),
    {
      name: 'onething.expose',
      /*
       * ── 版本账 ────────────────────────────────────────────────────────────
       * v0(无版本号)= 一张平铺的折叠表;
       * v1 = 折叠态按工作区各持一份(T-W1);
       * v2 = **折叠组退役**(09-04 方向 A:项目组没了,分节不可折叠),换成
       *      范围(scope)与展开的房间(expandedRooms)两格;
       * v3 = 分节**可折叠了**(09-04 用户报「分组没法收」),加第三格
       *      `collapsedSections`。v2 → v3 只补一格空表 —— 存量档案里没有它,
       *      而缺席读作「一节都没收起」,正是新用户第一次打开时看见的样子。
       *
       * 它们为什么算家具:见上面 `ExposeFurniture` 逐格的理由。
       */
      version: 3,
      storage: createJSONStorage(() => localStorage),
      migrate: (persisted, version) => {
        if (!persisted || typeof persisted !== 'object') return persisted
        /*
         * v0 → v1:先把平铺的那一格折进默认空间(原样保留那一步,存量档案里
         * 真有 v0),再交给下面 v1 → v2 那一手把它丢掉 —— 两步各管各的,
         * 不写一个「一步到位」的合并版本(那会让 v0 的形状假设散进两处)。
         */
        let next = persisted as Record<string, unknown>
        if (version < 1) {
          next = foldFlatIntoDefaultSpace<{ collapsedGroups: string[] }>(
            next,
            ['collapsedGroups'],
            DEFAULT_SPACE_ID,
          ) as unknown as Record<string, unknown>
        }
        if (version < 2) {
          /*
           * v1 → v2:**丢掉 `collapsedGroups`**,一格都不折算。
           *
           * 不去「把折叠的项目组翻译成一格范围」:那两件事根本不是一回事
           * (折叠说的是「这一摞我不想看」,范围说的是「我只想看这一摞」),
           * 硬翻会让老用户一开面板发现自己被关进了某个项目里。
           * 缺席的两格由 `factory()` 补(全部 + 一间房都没展开),
           * 而那正是新用户第一次打开时看见的样子。
           */
          const byWorkspace = (next.byWorkspace ?? {}) as Record<string, Record<string, unknown>>
          const migrated: Record<string, ExposeFurniture> = {}
          for (const [spaceId, furniture] of Object.entries(byWorkspace)) {
            const { scope, expandedRooms } = (furniture ?? {}) as Partial<ExposeFurniture>
            migrated[spaceId] = {
              scope: scope ?? ALL_SCOPE,
              expandedRooms: Array.isArray(expandedRooms) ? expandedRooms : [],
              collapsedSections: [],
            }
          }
          next = { byWorkspace: migrated }
        }
        if (version < 3) {
          /*
           * v2 → v3:每个空间补一格 `collapsedSections: []`。
           * 补而不是靠 `factory()` 兜:`spreadSpace` 摊开的是**这一格存在的**
           * 那份家具,一格缺席的数组会原样摊成 `undefined`,而
           * `T.isSectionCollapsed` 会当场对着它 `.includes`。
           */
          const byWorkspace = (next.byWorkspace ?? {}) as Record<string, Record<string, unknown>>
          const migrated: Record<string, ExposeFurniture> = {}
          for (const [spaceId, furniture] of Object.entries(byWorkspace)) {
            const stored = (furniture ?? {}) as Partial<ExposeFurniture>
            migrated[spaceId] = {
              scope: stored.scope ?? ALL_SCOPE,
              expandedRooms: Array.isArray(stored.expandedRooms) ? stored.expandedRooms : [],
              collapsedSections: Array.isArray(stored.collapsedSections)
                ? stored.collapsedSections
                : [],
            }
          }
          next = { byWorkspace: migrated }
        }
        return next
      },
      // 同步摊开当前空间那一格 —— 第一帧就是对的(理由同 stage 的 merge)。
      merge: (persisted, current) => {
        const byWorkspace = ((persisted as Partial<ExposeStore> | undefined)?.byWorkspace
          ?? {}) as Record<string, ExposeFurniture>
        return { ...current, byWorkspace, ...spreadSpace(byWorkspace, EXPOSE_PER_SPACE) }
      },
      // 只持久化那两格家具:视图层每次开场都归位,不该被上次的停留点污染。
      // 当前会话与环境会话也不持久化 —— 它们现在是**树的投影**(W5-b),
      // 而树自己按 Workspace 落盘;把投影再存一份就是第二份真相,
      // 何况那个 id 到下次启动可能已经被删掉,换来的是一个指向空气的标题。
      partialize: (s) => ({ byWorkspace: stashSpace(s, s.byWorkspace, EXPOSE_PER_SPACE) }),
    },
  ),
)

/**
 * 「有会话被删掉了」→ 形态夹持(H 批)。
 *
 * 这是同一条接缝的第二个方向:`facts()` 是壳**问**数据源要事实,
 * 这一条是数据源**告诉**壳事实没了。判据仍然全在纯函数
 * (`T.sessionsRemoved`:Quick Look 退层 / 空掉的组退层 / 当前会话回空态 /
 * 焦点退到序列首),壳只负责把那份**摘除之后**的分组事实递进去。
 *
 * 订阅在模块求值时装一次,不退订 —— 它和 store 本身同寿命,而 store 是单例。
 */
onSessionsRemoved((removedIds) => {
  useExposeStore.setState((s) => T.sessionsRemoved(s, removedIds, facts()))
})
