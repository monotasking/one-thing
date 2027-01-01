import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import {
  canHideContent,
  composeContent,
  contentFits,
  contentKindList,
  contentKindOf,
  flattenContent,
  isCompositeContent,
  isKnownContent,
  isSingletonContent,
  partsOfContent,
  refId,
  residencyLevelOf,
  sameRef,
  snapshotContent,
} from './kinds'
import { nextLeafId, nextSplitId } from './ids'
import {
  defaultFurnitureFieldInPersisted,
  foldRegionsInPersisted,
  rewriteRefsInPersisted,
  seatRefInPersisted,
} from './persist-migrate'
import { SESSION_LIST_SEAT } from '../stage/panel-ref'
import { CENTER_REGION, SINGLE_LEAF_REGIONS } from './regions'
import { popClosedTab, pushClosedTab } from './closed-tabs'
import {
  companionSeatsIn,
  EMPTY_COMPANION_RECORD,
  inheritedCompanionSeats,
  normalizeCompanionLedger,
  stashedRefIds,
  withCompanionRecord,
  withCompanionSeats,
  withoutCompanionRecords,
  withoutCompanionSeats,
  withoutStashedRef,
  withStashedSeat,
} from './companions'
import type { CompanionLedger } from './companions'
import type { CompanionEnv, CompanionLayer } from './kinds'
/*
 * **这一句是这只文件里唯一一条指向内容层的边,而且它一个种类名都读不到**:
 * 翻译表住在内容层(`content/legacy-refs.ts` —— 种类名的地盘),走档案那一遍
 * 住在 `./persist-migrate.ts`(它知道档案长什么形、却不知道种类)。两半合起来
 * 才是「存量档案里那一格 `chat:main` 怎么变成今天的会话叶」,而这里只是把它们
 * 接上。`content/legacy-refs.ts` 的 import 闭包只到 `content/session-ref.ts` →
 * `workbench/{kinds,tree,regions}`,一条环都不成。
 */
import { rewriteLegacyContentRef, unseatLayeredPanel } from '../content/legacy-refs'
import * as T from './tree'
import {
  spreadSpace,
  stashSpace,
  type PerSpaceSpec,
  type PerSpaceState,
} from '../workspace/per-space'
import { currentSpaceId } from '../workspace/current'
import type { ContentRef, ContentRefId } from './kinds'
import type { ClosedTab } from './closed-tabs'
import type { RegionId } from './regions'
import type { SplitSide } from './tree'
export type { SplitSide } from './tree'
import type { PaneLeafNode, PaneLocation, PaneNode } from './tree'

/**
 * **拼贴台的账**(设计 `apps/desktop-react/docs/workbench-2026-09.md` §1.3 / §2.3)。
 *
 * ── 它为什么另开一个持久化槽,而不是并进 `onething.stage` ────────────────
 * 两条判例摆在那儿(裁定原文):stage 那一槽有**换装次序**(per-space 的收 / 摊)
 * 与「迁移会被在飞实例的写盘绕过」两个坑,再往里塞一棵树等于把两件事的失败面
 * 焊在一起。所以 `onething.workbench` 自己一个 version、自己的 merge、
 * 自己在 merge 里跑一遍幂等的 `sanitize`(存量档案里的未知种类当场剔掉)。
 *
 * ── 这只文件里一个内容种类名都没有 ──────────────────────────────────────
 * 出厂布局不是写死的「中央区第一片叶装聊天」,而是**问表**:哪一种自述了
 * `resident: { region, seed() }`,就在那个区域里摆一格(key 由那一种现铸)。
 * 「最后一片不可关」同理:问的是「这个区域里这一种还剩几个」。
 * 于是加一种内容 = 它自己的模块 + 一行登记,这只文件一个字不改。
 *
 * ── 播种为什么是一句显式的 `startWorkbench()`,不是模块作用域里的副作用 ──
 * 播种要读种类表,而种类表由 `content/kinds` 那个 barrel 填 —— 那个 barrel 的
 * import 闭包会经过 `content/index.tsx` → `content/FilesPanel` → **这只 store**。
 * 在模块作用域里去够它就是一条现成的 import 环(`workspace/layout-scope.ts`
 * 文件头记着同一种病的真机现场:启动即 TDZ 崩溃)。所以照那条判例:模块只导出
 * 规格与动作,接线由 `main.tsx` 在 `import './content/kinds'` **之后**显式做一次。
 *
 * ── 面板内那一档为什么不在树里 ──────────────────────────────────────────
 * 设计 §2.1 明写:「**面板内**保留:它是 `FilesPanel` 自己那条分栏,不进树,
 * 语义不变」。所以 `panelPath` 是这里的一格**瞬态**字段(不落盘、不进家具账):
 * 它是「此刻分栏里在看哪个文件」,与「用户摆好的家具」不是一件事。
 */

/** 打开着但不显示的一格,记着它该回哪儿(设计 §2.3)。 */
export interface HiddenEntry {
  ref: ContentRef
  returnTo: PaneLocation
}

/**
 * **真全屏那一格瞬态**(W2,设计 §1.3 / §4.1)。
 *
 * 「这一块内容铺满整扇窗口」。它**不是一种落点**:树一个字没动,那一格 tab 仍旧
 * 住在它原来那片叶里,全屏只是把它**投影**到最上面那一层(`components/FullLayer`)。
 * 所以退出是零成本的 —— 没有「搬回去」这回事,只是不再投影。
 *
 * `from` 是**这一次是从哪儿进来的**:
 *  · 那一格住在某棵树里(文件 / 钉在架子上的瓦…)→ 它当时的位置。退出即回原位,
 *    而「回原位」本身不需要动作:它从来没离开过。这一格是给**焦点归还**用的
 *    (退出时把键盘送回原叶原 tab),不是给搬家用的;
 *  · **哪棵树都不在** → `null`。今天唯一的产地是「打开方式 = 全屏」的那些瓦
 *    (`stage/placement.placeAs` 的 full 那一支先把它从每棵树里摘干净),
 *    于是退出全屏 = 它回到 Dock(投影缺席即 dock)。这一路 `FullLayer` 自己画内容
 *    ——没有任何一片叶持有它,判词写在那只组件上。
 */
export interface FullState {
  ref: ContentRef
  from: PaneLocation | null
}

/** `toggleFull` 这一下做了什么。UI 那一层据此决定要不要说话(拒绝那一档要出提示)。 */
export type ToggleFullResult = 'entered' | 'exited' | 'refused' | 'none'

/** 跟着工作区走的那一份(T0 拍点 3:树按 Workspace 记)。 */
export interface WorkbenchFurniture {
  /**
   * 每个区域一棵树。W1-a 只点亮 `center` 一格;**W4 起四条边与每一扇浮窗也各一棵**
   * (`edge:<side>` / `float:<id>`,见 `./regions.ts`)。于是「一条架子上有什么」
   * 与「一扇浮窗里有什么」在这里是**唯一**的事实,形态机那边的 `placements` /
   * `shelves[side].tabs` 降格成它的投影(产地在 `stage/residency.ts`)。
   */
  regions: Record<string, PaneNode>
  hidden: HiddenEntry[]
  /**
   * **两格标签里那条分隔杆停在哪**(W6-a,设计 `workbench-tabs-2026-09.md` §6)。
   * 键 = 那一格复合内容的 refId,值 = 左格占的百分比(与 `ui/Splitter` 同一个
   * 量纲,不是 0–1 的小数)。
   *
   * 它是**家具**(用户摆出来的比例应该活过一次重启),但它不住在树上:树上那一格
   * 只是一个普通的 ref,而「这一格宽多少」是它自己的一件事。随家具落盘、随家具
   * 换空间;`sanitize` 那一遍把已经不在任何一棵树上的键清掉(不清的话,一个
   * 关掉又重开的两格标签会读到上一次的比例 —— 那反而是对的;真正要清的是
   * **再也不会回来**的那些,否则这张表只涨不落)。
   */
  pairRatios: Record<ContentRefId, number>
  /**
   * **最近打开过的目录**(W6-a,设计 §3)。绝对路径,**最近的在前**,最多 20 条。
   * 「目录」那块启动瓦的右键菜单读它;按工作区各持一份(与树同一条:一个空间
   * 里翻过哪些目录是这个空间的事)。
   */
  recentRoots: string[]
  /**
   * **每个伴随面作用域的记录**(C3,设计 `session-continuity-2026-09.md` §3.2;
   * 2026-10-27 改成按作用域记)。
   *
   * 键 = 作用域(有 workdir 的会话按 workdir 共用,没有的按会话 id;拼法只在
   * `content/session-companions.ts` 的 `companionScopeOf`);值 = 「它离场时挂着
   * 哪几格目录 / 文件 / 改动面、各在哪、最后看的是哪一格」。同一个 workdir 下的
   * 所有会话因此共用一份 —— 切过去不重开,关一格也关的是这个工作目录的那一格。
   * 判词、形状与那几件纯函数在 `./companions.ts` 上。
   *
   * ── 它为什么是**家具**,而且**落盘** ────────────────────────────────────
   * `per-space.ts` 那句判据「它是不是**用户在这个空间里摆好的东西**」对它答的是
   * **是**:「我在这个工作目录里翻着那棵目录树、停在那个文件上」正是他摆出来的东西,
   * 而用户报的原话就是「切回去还能回到我看到哪个文件」——那句话跨一次重启同样成立
   * (与预览格那一格恰好相反:那一格的语义是「随手翻翻」,所以 `pick` 把它剥掉)。
   * 于是它与 `regions` 同一本账、同一次换装:换工作区 = 伴随面连同记录一起收放,
   * 与 dock-scope 的「全局瓦携带」互不相干(设计 §3.4 末条)。
   *
   * ── 「没有这一格」与「记着一张空表」是两句话 ──────────────────────────
   * 前者 = 这个作用域**从来没被收过**,进场时什么都不开;后者 = 它上次离场时伴随面
   * 被关光了,进场时同样什么都不开。收那一下即使一格都没收到也照写一条空记录 ——
   * 它挡住的是「以后按种类继承」那一条路。今天三种伴随面都不自述 `seed`,
   * 所以「没记录」也不会自动开目录(2026-10-27 用户拍:新建会话不要自动开目录)。
   *
   * ── 旧档案 ─────────────────────────────────────────────────────────────
   * 换成作用域键之前,这本账的键是会话 id。运行期第一次把某条旧会话当目标时会把它
   * 那条旧记录认领到新作用域上(`swapCompanions` 里那段兼容),不再另开一次迁移。
   */
  sessionCompanions: CompanionLedger
}

export interface WorkbenchState extends PerSpaceState<WorkbenchFurniture> {
  regions: Record<string, PaneNode>
  hidden: HiddenEntry[]
  pairRatios: Record<ContentRefId, number>
  recentRoots: string[]
  sessionCompanions: CompanionLedger
  /**
   * 焦点叶 —— 「新标签开在哪一片」的答案。**瞬态**(不落盘):它是「此刻在哪」,
   * 不是「摆好的东西」,与 stage 摘掉舞台那条 placement 同一条判据。
   */
  focusLeafId: string | null
  /** 文件面板那条分栏此刻在看哪个文件。**不在树里**(见文件头)。瞬态。 */
  panelPath: string | null
  /**
   * **此刻正在拖**(W3 的两个坑之一)。瞬态,不落盘。
   *
   * 它是一道**闸**:拖拽的落点判据吃的是「起拖时量的那一份几何」(裁定 4),
   * 而几何只在树不变的前提下成立。拖拽期间用户自己动不了树(指针被 capture 住),
   * 但**异步**的那些动得了 —— 一份文件读完了要插一格 tab、一条会话切换了要
   * 换常驻格。那一格插进去,屏幕上的叶全部重排,而手上那份几何还是旧的:
   * 高亮画在 A,松手落在 B。
   *
   * 所以起拖时把改**树形**的那几口闸上(落定 / 取消解)。被闸掉的那一下就是
   * 真的没发生 —— 这是诚实的代价,写在这里而不是靠自觉:一次拖拽通常不到两秒,
   * 而「高亮说的和松手做的不是一件事」是不可接受的。
   */
  dragging: boolean
  /**
   * 铺满整扇窗的那一格(W2)。**瞬态**:不落盘、不进 per-space 的 `pick`、
   * 换空间清零(接线在 `workspace/layout-scope.ts`)。
   *
   * 它与 `focusLeafId` / `panelPath` 同一条判据 —— 它是「此刻在看什么」,
   * 不是「用户摆好的东西」。全屏跨重启不恢复是有意的:一台重开的机器该先给你
   * 看见它的全貌。
   */
  full: FullState | null
  /**
   * **每片叶刚关掉的那几格**(K2,⌘⇧T)。**瞬态**:不落盘、不进 per-space 的
   * `pick` —— 判词整段在 `./closed-tabs.ts` 上(重启之后没有「刚关的」这回事)。
   *
   * 键是叶 id。那片叶自己被剪掉之后它那一格账会留在表上 —— 留着不清是有意的:
   * 清它要在每一处剪枝后面各挂一句,而这张表既不落盘也不进任何投影,一条死账
   * 的代价是几十个字节,而「每一处剪枝都记得清」这件事迟早漏一处。
   */
  closedTabs: Record<string, readonly ClosedTab[]>

  /** 出厂播种 + 洗一遍存量。幂等,由 `startWorkbench()` 调。 */
  seed(): void
  /**
   * 打开一块内容。已经开着的话只激活并把焦点叶指过去 —— 不重复插。
   *
   * `at` = 插在叶内第几格(缺席 = 末尾);`preview` = 新插的这一格**就是**这片叶
   * 的预览格(C2,设计 `session-continuity-2026-09.md` §4.3;一片叶最多一格,
   * 所以它顶掉原来那一格的标记)。两格都只是把 `tree.insertTab` 的同名参数
   * 递下去 —— 判据本体在那只纯函数上,这里不写第二份。
   *
   * (W6-a 删掉的那格**逐 tab** `preview: boolean` 与这里的不是一回事,
   * 两者的差别整段写在 `tree.PaneLeafNode.previewIndex` 上。)
   */
  openRef(
    ref: ContentRef,
    opts?: { region?: RegionId; leafId?: string; at?: number; preview?: boolean },
  ): void
  /**
   * **把整个区域换成一片单叶**(2026-11-18)。
   *
   * 用户口径:「合并的 A+B 要像一个 session;选择另一个 session 是正常行为」。
   * 正常行为是替换**这个打开项**,不是替换分屏里的某一片叶。所以当中央区是
   * 两片叶的分屏、用户从会话列表选了另一条会话时,整棵中心树换成一条会话的
   * 单叶 —— 分屏作为一个打开项被整体替换掉,而不是被拆掉一半。
   *
   * 别的区域不这么用(架子 / 浮窗里的分屏不归会话列表的「打开项」语义管)。
   */
  replaceRegionWithRef(ref: ContentRef, region?: RegionId): void
  activateTab(leafId: string, index: number): void
  /**
   * **把这一格标成预览格**(C2)。一片叶最多一格,所以这是「换」不是「加」。
   *
   * 它与 `openRef({ preview: true })` 是同一件事的两个时刻:那一口是**插一格的
   * 同时**标上,这一口是**已经在那儿的那一格**改标记(`replaceRef` 换掉保留键
   * 之后那一下)。判据本体都在 `tree.setPreviewIndex` 上,这里不写第二份。
   */
  previewTab(leafId: string, index: number): void
  /**
   * **转正**:清掉这片叶的预览标记(C2,设计 §4.1「转正」四条路的落点)。
   * `index` 给了就只在它**恰好是**预览格时才清 —— 判词在 `tree.clearPreviewIndex`。
   * 没有预览标记时是恒等(不惊动任何订阅者)。
   */
  promoteTab(leafId: string, index?: number): void
  /**
   * 关掉一格(**不问 `beforeClose`** —— 那一问是界面那一层的事,见 `PaneLeaf`)。
   * 关不掉(常驻那一种的最后一格)时什么都不做。
   */
  closeTab(leafId: string, index: number): void
  /**
   * **取走这片叶最近关掉的那一格**(K2,⌘⇧T 的第一步)。空栈 = `null`。
   *
   * 「取走」而不是「看一眼」:重开是一次往返(要问种类的 `restore`),而
   * 「按两下 ⌘⇧T 回来两格」要求第一下当场把栈顶拿下来。代价是**重开失败那一
   * 格也从栈上没了** —— 那是有意的:一份 `restore` 答 `null` 的影(url 空了、
   * 档案换过版本)留在栈上只会让下一下 ⌘⇧T 继续哑,人按第二下会以为坏了。
   */
  takeClosedTab(leafId: string): ClosedTab | null
  /**
   * **把这一格内容从「开着它的每一处」都摘掉**(A2,会话侧栏菜单「关闭」那一行)。
   *
   * 它不是 `closeTab` 的同义词,也不是 `detachRef` 的:
   *  · `closeTab(leafId, index)` 要一个**座位**,而发起这一下的人手上只有
   *    「哪一条会话」——一条会话可以同时开在中央区、右架子和一扇浮窗里
   *    (`openStateOf` 只答第一处,`openSessionIdsIn` 才答全部),关一处不算关掉;
   *  · `detachRef` 是「收回 Dock」那条路:**不 dispose、不问关不关得掉**,
   *    因为瓦的家在 Dock 上。这一口是真关 —— 所以每一处都要经 `closeTab`,
   *    实例由种类自己 `dispose`。
   *
   * 返回这一下的**结果**而不是 void,因为它有三种收场而且外面要分得开:
   *  · `'closed'`  —— 至少摘掉了一处;
   *  · `'refused'` —— 找到了却一处都摘不掉(常驻那一种在它自己的家里的最后
   *    一格:`canDetachTab` 说不行)。这一档**不许静默** —— 播报归渲染层
   *    (与 `leaf-tabs.useCloseLeafTab` 的 `workbench.tabNotClosable` 同一口话);
   *  · `'absent'`  —— 哪儿都没开着(菜单上那一行本来就不该在场,但键盘 / 竞态
   *    走得到:菜单弹出到点下去之间那一格可能已经被别处关掉了)。
   *
   * **不问 `beforeClose`**:与 `closeTab` 逐字同一条 —— 那一问是界面那一层的事
   * (`PaneLeaf` / `leaf-tabs`)。会话那一种压根没有声明它(脏文件那一问是
   * `file` 那一种的),所以这条路上没有漏掉的一问;哪天有一种既声明了
   * `beforeClose` 又要走这一口,那一问要加在调用方那一侧(它才是异步的那一层)。
   */
  closeRef(ref: ContentRef): 'closed' | 'refused' | 'absent'
  /** 藏起来一格:从叶里摘掉、记 `returnTo`,实例留着。 */
  hideTab(leafId: string, index: number): void
  /**
   * **把一格搬到另一个区域**(W4)。从它此刻在的那棵树里摘掉,插进目标区域;
   * 目标区域还没有树就当场建一棵单叶的。**实例一路留着** —— 搬家不是关闭,
   * 所以既不问 `beforeClose` 也不 `dispose`(判据与 `hideTab` 同一条)。
   *
   * `at` 是**叶内下标**(位置记忆放回原位那一路要它);缺席 = 排到末尾。
   */
  /**
   * `activate` 缺省 `true`。`false` = 后台开(⌘-click):那个区域里人正看着的
   * 那一格**不换**(与 `moveRefIntoLeaf` 同一格语义、同一条理由)。
   */
  moveRef(ref: ContentRef, region: RegionId, opts?: { at?: number; activate?: boolean }): void
  /**
   * **把一格从所有树里摘掉,什么都不留**(W4)。既不记隐藏也不 dispose ——
   * 它是「收回 Dock」那条路的树侧动作:瓦的家在 Dock 上,离开树就是回家了,
   * 它的位置由**位置记忆**(`stage`)接着记,不需要隐藏表再记一遍。
   */
  detachRef(id: ContentRefId): void
  /**
   * **把一个区域里的每一格都藏起来**(W4;浮窗那颗 ✕ 走的就是它,设计 §2.2:
   * 「浮窗 ✕ = 把里面的 tab 全部**隐藏**,不是关闭 —— 窗子没了,内容还在」)。
   * 每一格各记自己的 `returnTo`,所以「隐藏的标签 ⋯」里点回来的是原来那个位置。
   */
  hideRegion(region: RegionId): void
  /**
   * **真的关掉一个区域里的每一格**(2026-11-25)。与 `hideRegion` 的差别只有一句:
   * 这里**不留隐藏表、不保实例**。
   *
   * 判据一句话:**只有「别处还开着」的那几格才免于 `dispose`**。
   *  · 同一格内容还在别的区域 / 隐藏表里开着 → 只把这一格从这棵树里摘掉,
   *    实例留着(会话可以同时开在中央区与右架子,关右架子不该清掉那边的草稿);
   *  · 哪儿都不在了 → 走种类的 `dispose`(终端杀 PTY、浏览器关 tab、会话丢草稿),
   *    并把这一格里那些指向本区域的隐藏项一起收掉。
   *
   * 它给的是**关闭**语义,不是收起也不是归档:右 / 下两条架子檐上那颗 ✕ 走的
   * 就是这一口(用户 2026-11-25:「关闭的话就是清空掉这部分内容,把内存清理掉」)。
   */
  closeRegion(region: RegionId): void
  /** 从隐藏表里请回来。回不去(那片叶没了)就落在焦点叶上。 */
  restoreHidden(id: ContentRefId): void
  /** 把一格隐藏的真的关掉(叶檐「隐藏的标签 ⋯」里那颗 ✕)。 */
  dropHidden(id: ContentRefId): void
  /**
   * 分屏:把这片叶切成两片。`ref` 缺席 = 把活动 tab 拉到新的那一片去。
   *
   * 受理与否由 `SINGLE_LEAF_REGIONS` 说(09-24 起那张表是空的:中央区也能分屏)。
   */
  splitLeaf(leafId: string, dir: 'row' | 'col', ref?: ContentRef, before?: boolean): void
  /**
   * **拖进某片叶的一条分屏带**(09-24):把 `ref` 从它此刻所在的每一处摘下来,在
   * `leafId` 的 `side` 那一侧切出一片新叶装它。与 `splitLeaf(…, ref)` 的差别是
   * 「搬」而不是「复制」—— 拖拽是搬一样东西,不是再开一份。一次 `set`,中间没有
   * 「屏幕上少一格」的那一拍。摘完之后目标叶没了(拖的是它唯一那一格)= 空动作。
   */
  splitWithRef(leafId: string, side: SplitSide, ref: ContentRef): void
  setSplitRatio(splitId: string, ratio: number): void
  /**
   * **二合一**(W6-a,设计 §2.1 / §6):把 `ref` 并进 `leafId` 里第 `hostIndex`
   * 格的 `side` 侧,换出一格**复合内容**顶在原位。
   *
   * 签名钉死(W6-b 的拖拽落定要照这个形调):收的是**叶 + 下标 + ref + 哪一侧**,
   * 不收「哪两个 refId」—— 同一格内容可能在别处也开着,而这一下说的是
   * 「屏幕上这一格」。
   *
   * 四条判据,一条都不在这里点种类的名:
   *  · `ref` 与 host 是同一格 → 空动作(拖回自己身上不是一次并);
   *  · `ref` 自己就是复合的 → **拒绝**(设计 §6「不允许」:两格的标签不能再并);
   *  · host 已经是复合的 → 换掉那一侧,**被换下来的那一格落在它后面成为一格
   *    普通标签**(见下面实现处的判词);
   *  · 并不出来(`composeContent` 答 null)→ 什么都不做。
   *
   * `ref` 本来在别处开着 = **搬**,不是复制(不变量 1:一个内容在一个区域里
   * 只出现一次)。
   */
  pairRefs(leafId: string, hostIndex: number, ref: ContentRef, side: 'left' | 'right'): void
  /**
   * **拆开**(设计 §6):第 `index` 格若是复合的,右格拆成**紧邻其后**的一格
   * 新标签,左格留在原位,活动格仍旧停在原位那一格。
   * 不是复合的 = 空动作(引用恒等)。
   */
  unpairAt(leafId: string, index: number): void
  /** 两格标签里那条分隔杆落定。`ratio` = 左格占的百分比,钳在 20–80。 */
  setPairRatio(id: ContentRefId, ratio: number): void
  /**
   * **钉住 / 取消钉住这片叶的第 `index` 格**(C3,设计 §3.4)。
   *
   * 钉住的格**不算伴随面**,于是它不随会话收放 —— 并排两片叶时右叶想常看自己的
   * 目录,把那格钉住就行。判据本体是纯函数 `tree.setPinnedAt`(标记为什么记
   * `refId`、为什么搬走就不钉了,整段写在 `PaneLeafNode.pinned` 上);这里只
   * 负责一次 `set`,而且**这一下什么都没换时不写**(引用恒等)。
   */
  setTabPinned(leafId: string, index: number, on: boolean): void
  /**
   * **切作用域那一拍:离场收、进场放**(C3,设计 §3.3;2026-10-27 改成按作用域)。
   * 全壳唯一一只。
   *
   * `from` / `to` 都是**作用域键**,不是会话 id:同一个 workdir 的两条会话 scope
   * 相同,这里直接当空动作 —— 目录 / 文件 / 改动面原地不动,这才是「同一个工作目录
   * 的会话共享」。不同 workdir 才收放。
   *
   * 收 = 把树上所有**没被钉住**的伴随面连坐标记进 `sessionCompanions[from]`
   * (一格都没收到也照记一条空的 —— 那与「从来没记过」不是一句话),再从树上摘掉;
   * 放 = `to` 有记录就逐格放回原区域原位次并点亮记着的那一格,没记录就按种类
   * 继承(今天三种伴随面都不自述 `seed`,所以实际什么都不开)。**焦点一个字不动。**
   *
   * `env` 由发起那一拍注入(`content/session-companions.ts` 从会话名册上取)——
   * 「那条会话的工作目录是什么」这件事住在数据源那一侧,与 `sweepRefs(alive)`
   * 逐字同一条理由。`env.scope` 也是由那一侧算好的不透明键。
   *
   * 幂等:`from === to` 空动作;一格都没动、账也逐字没变时**引用恒等**(不 set)。
   *
   * `layer`(第二期 ④):只收放这一层的伴随面。缺席 = `shared`(今天目录 / 文件 / 改动那一层,
   * 键是 `env.scope`);`own` 那一层的键是 `env.ownScope`,不继承种类、不认领旧档案。
   */
  swapCompanions(from: string, to: string, env: CompanionEnv, layer?: CompanionLayer): void
  /**
   * **这几个作用域的记录没了**(设计 §3.4)。一条都没删到时引用恒等。
   *
   * 参数是作用域键(不是会话 id)。删会话那一拍只传「会话自己那一份」(没有
   * workdir 的聊天);工作目录的上下文是**这个工作目录的 workspace**,最后一条
   * 会话删了也留着,那一条判断在 `content/session-companions.ts` 的删会话接线里。
   *
   * 接的是「**真的被删**」那条接缝,不是「离开这个工作区」:后者只是把家具连同
   * 这张账一起收进 `byWorkspace`,切回去还要原样摊开(判词在
   * `data/sessions-source.onSessionsDeleted` 上)。
   */
  forgetCompanions(scopes: readonly string[]): void
  /**
   * **把一格直接记到一个不在场的作用域名下**(第二期 ④)。`scope` 此刻在场时不该走这条:在场的
   * 那一份由树自己说(调用方先判,判据在 `content/browser-launcher.tsx`)。落点是中间区第一片叶的末尾。
   */
  stashCompanionRef(scope: string, ref: ContentRef): void
  /** 这一格没了:从每一份伴随面记录里划掉(第二期 ④)。一格都没划到时引用恒等。 */
  dropStashedRef(id: ContentRefId): void
  /** 记一条「最近打开过的目录」。已经在表上的提到最前;最多留 20 条。 */
  rememberRoot(path: string): void
  setFocusLeaf(leafId: string): void
  /** 起拖 / 落定:开合上面那道闸。 */
  setDragging(on: boolean): void
  /**
   * **把一格搬进指定的那一片叶**(W3 落定那条路)。
   *
   * 与 `moveRef` 的分工是一句话:那一只说的是「搬到哪个**区域**」(落在那个
   * 区域的焦点叶上),这一只说的是「搬到哪**一片叶**」—— 一个区域里可能有好
   * 几片(分屏之后),而拖拽的落点恰恰是「屏幕上这一块」。
   *
   * 摘干净再插,**一次 `set`**(同一事务):先 `removeTab` 再 `insertTab` 分两
   * 次写的话,中间那一拍屏幕上会少一格,而订阅者(顶栏标签组 / 焦点跟随)
   * 会把它读成「关掉了一格」。
   */
  /**
   * `activate` 缺省 `true`(插进去就看它)。`false` 是 ⌘-click 那一档:
   * 标签条上多一格,而人正看着的那一格**不换** —— 静默换掉人正看着的东西,
   * 与「后台开一格」要的恰好相反(2026-09-12)。
   */
  moveRefIntoLeaf(ref: ContentRef, leafId: string, opts?: { at?: number; activate?: boolean }): void
  /**
   * **同一片叶里换个位子**(W3-b 裁定 4 的落定 + 裁定 8 的「左移 / 右移」;
   * W5-b 合树接缝 a 把它接上)。`from` / `to` 都是对着**换之前那张表**量的下标。
   *
   * ── 它为什么是一口新的口,而不是 `moveRefIntoLeaf` 的一种用法 ────────────
   * 因为「搬进这片叶」与「在这片叶里换位子」有一处**看得见**的分叉:
   * **预览那一格的身份**。W3-b 落地时 `workbench/store.ts` 正在并行批 W5-b 的
   * 改动面上,所以 `drop-commit.reorderTab` 借道 `moveRefIntoLeaf`(摘干净再插),
   * 而摘的那一下 `removeTab` 会把 `preview` 清成 null —— 换一格预览 tab 的位子
   * 等于**顺手把它固定下来**,那是用户没要过的一次「保留」。留账写在
   * `reorderTab` 的判词里,这一口就是那笔账的了结。
   *
   * 判据本体是纯函数 `tree.moveTab`(它自己收 splice 的下标偏移,并且把
   * `preview` 随那一格搬过去)。这里只负责**一次 `set`**:同叶换序不跨区域,
   * 所以不必再问 `kind.regions` —— 区域一个字都没变。
   */
  moveTab(leafId: string, from: number, to: number): void
  /**
   * **原位换一格 ref**(W5-b 裁定 1)。同一片叶、同一个下标、活动格不动 ——
   * 换的只是「这一格代表谁」。判据本体是纯函数 `tree.replaceRef`(判词在那儿)。
   *
   * 两个调用方,都是「这片叶换一条会话」的两种说法:列表里点一行(切换)、
   * 首开草稿态发出第一句话之后把 `session:new` 绑成真 id。两者都**不许**走
   * 「关一格再开一格」——那条路会把叶剪掉重建,整台聊天区连同兄弟叶一起重挂。
   *
   * 这一种自述了 `regions` 而目标区域不在里面时是空动作(与 `openRef` 同一句闸)。
   */
  replaceRef(leafId: string, from: ContentRef, to: ContentRef): void
  /**
   * **同一份内容换个写法,处处都换**(09-24,起因:引用打开的目录 key 是 `~/…`,
   * 子层一层都展不开 —— 病历在 `content/files/HomeRootResolver.tsx`)。
   *
   * 与 `replaceRef` 的差别是两句:①**不认叶**:每一片装着 `from` 的叶各换各的
   * (同一个目录可以在两片叶里各开一棵),复合标签里那一格、藏着的那一份、
   * 真全屏那一格也一并改写;②**不摘别处**:`replaceRef` 先把 `to` 从别处摘干净,
   * 因为它说的是「这一格换成另一份」;这里说的是「还是那几格,只是名字写法变了」,
   * 摘别处就会把刚换好的那一格摘掉。钉住跟着走(判词在 `tree.rekeyRef`)。
   * `from` 哪儿都没有 = 空动作,不惊动订阅者。
   */
  rekeyRef(from: ContentRef, to: ContentRef): void
  /**
   * **把「背后那个东西已经没了」的格子扫掉**(W5-b 裁定 5)。
   *
   * `alive(ref)` 由发起那一拍注入(会话列表首达 / `onSessionsRemoved`)——
   * 判词写在 `tree.SanitizeOptions.alive` 上:这一口问的是**这一个**,而
   * 那本账住在数据源那一侧,树自己答不出。
   *
   * 死格的下场分两档,判据仍旧是**种类自述**、不是核心层点名:
   *  · 它是常驻那一种在这个区域里的**最后一格** → 原位换成种类新播的那一格
   *    (`resident.seed()` —— 会话那一种会答保留键,因为死掉的那条不在名册上了);
   *  · 其余 → 整格摘掉(隐藏表里的那些同理)。
   *
   * 一格都没扫掉时**引用恒等**(不惊动任何订阅者)。
   */
  sweepRefs(alive: (ref: ContentRef) => boolean): void
  /**
   * **进全屏**(W2)。`from` 缺席读作「问树」—— 它此刻在哪棵树的哪一格,
   * 就记哪一格;哪棵树都不在就是 `null`(那一路由 `FullLayer` 自己画)。
   *
   * 这一种自述 `fullable: false`(W5-c-3 起没有一种这么说,认不得的种类除外)时
   * 是**空动作**:拒绝那一句话
   * 由 `toggleFull` 说,因为只有它是用户按键的落点 —— 而这一口还有别的调用方
   * (Dock 的「打开方式 = 全屏」),对它们「静默不做」才是对的。
   */
  enterFull(ref: ContentRef, from?: PaneLocation | null): void
  /** 退全屏。没开着是空动作(引用恒等,不惊动订阅者)。 */
  exitFull(): void
  /**
   * **正铺着全屏就收起来**(W2×W3 合树接缝 b)。答「刚才真收了没有」。
   *
   * 它是「收全屏」这句话的**唯一产地**:三处调用方各有各的判据,但收这个动作
   * 只此一份 —— Dock 上再点一下那块正铺满的瓦(`stage/store.clickDockIcon`)、
   * 召唤四态的第四格(`summonItem`),以及**拖拽落定**(`drop-commit.dropRef`)。
   * 前两处先问「是不是这一块」再收(那是 toggle);落定不问是哪一块 —— 树在
   * 全屏底下变了形,再让那层盖着就是「用户看不见自己刚做的事」。
   */
  exitFullIfOpen(): boolean
  /**
   * ⌘⇧↩ 的落点:**焦点叶的活动 tab** 进 / 出全屏。
   * 已经开着 = 退出(同一个键再按一次收回去);那一格不许全屏 = `'refused'`。
   */
  toggleFull(): ToggleFullResult
  openInPanel(path: string): void
  closePanel(): void
  /** 只给测试:用例之间归零。 */
  reset(): void
}

/** 出厂:一棵空的中央树。播种(`seed`)会把常驻那些摆进去。 */
function factoryFurniture(): WorkbenchFurniture {
  return {
    regions: {
      [CENTER_REGION]: T.makeLeaf(nextLeafId()),
      [SESSION_LIST_SEAT.region]: T.makeLeaf(nextLeafId(), [SESSION_LIST_SEAT.ref]),
    },
    hidden: [],
    pairRatios: {},
    recentRoots: [],
    sessionCompanions: {},
  }
}

/**
 * **预览标记不是家具**(C2,设计 `session-continuity-2026-09.md` §4.3)。
 *
 * `pick` 是「什么算家具」的单产地(判词在 `workspace/per-space.ts`),判据那句
 * 「它是不是**用户在这个空间里摆好的东西**」对预览格答的是**不是**:预览的语义
 * 就是「随手翻翻」,而一次重启 / 一次换工作区都是「我回来了」。所以这里把整棵树
 * 上的标记剥掉,于是它既不落盘,也不随家具账过夜 —— **重启与换工作区回来,
 * 预览格转正**。
 *
 * 剥的是**账上那一份**,活状态一个字不动(账与活状态是两份,判词同一只文件);
 * 一格都没剥到时 `stripPreviewIndex` 原样交回同一棵树,所以没有预览格的常态下
 * 这一句是零成本的恒等变换。
 */
function strippedRegions(regions: Record<string, PaneNode>): Record<string, PaneNode> {
  let changed = false
  const out: Record<string, PaneNode> = {}
  for (const [region, tree] of Object.entries(regions)) {
    const next = T.stripPreviewIndex(tree)
    if (next !== tree) changed = true
    out[region] = next
  }
  return changed ? out : regions
}

export const WORKBENCH_PER_SPACE: PerSpaceSpec<WorkbenchState, WorkbenchFurniture> = {
  pick: (s) => ({
    regions: strippedRegions(s.regions),
    hidden: s.hidden,
    pairRatios: s.pairRatios,
    recentRoots: s.recentRoots,
    /*
     * **伴随面的账进家具**(C3)。它与上面那一句 `strippedRegions` 恰好是同一条
     * 判据的两个答案:预览格是「随手翻翻」所以剥掉,而「我在那条会话里翻着哪棵
     * 目录树」是用户摆好的东西,该活过一次重启与一次换工作区。判词在
     * `WorkbenchFurniture.sessionCompanions` 上。
     */
    sessionCompanions: s.sessionCompanions,
  }),
  factory: factoryFurniture,
  /*
   * **全局瓦携带**(S1,正本 `apps/desktop-react/docs/dock-scope-2026-09.md` §2.3)。
   *
   * 用户原话:「切工作区时,『工作区』这块瓦该在哪一段(浮窗 / 架子 / 中央)就还在
   * 哪一段,两个工作区里它不能一个在这一个在那」。机制不是另立一棵全局树(架子是
   * 一条边一棵树,没法半棵全局半棵空间 —— 那条路 §2.3 否决了),而是**换装时剥离
   * 再携带**:树照旧全部 per-space,换空间那一拍把 app 级的格从离场的活树里捡出来,
   * 原样放进进场的树。
   *
   * 两步的次序即语义,**先剥后携**:进场账上那几格 app 级的是**上一次离场时留下的
   * 旧影**,不先剥就会有两份(反证:拆掉 `stripByLevel` 那一句 → 「在 B 关掉它、
   * 切回 A 它不在」当场红,A 账上那格旧影会把它变出来)。
   *
   * 这一段里**一个种类名、一个瓦名都没有**:判据全经 `kinds.residencyLevelOf`
   * (内容自述、别人读表),剥与携带两只纯函数在 `./tree.ts`。
   */
  carry: (incoming, outgoing) => {
    const stripped = T.stripByLevel(incoming.regions, 'app')
    const regions = T.carryByLevel(outgoing.regions, stripped, 'app', nextLeafId)
    const hidden = carriedHidden(incoming.hidden, outgoing.hidden)
    const pairRatios = carriedPairRatios(regions, incoming.pairRatios, outgoing.pairRatios)
    if (
      regions === incoming.regions
      && hidden === incoming.hidden
      && pairRatios === incoming.pairRatios
    ) return incoming
    /*
     * **剪一遍**:剥掉那几格之后进场那棵树可能留下空叶(那一格是它唯一的住户)。
     * 剪不剪不是纯函数的事(中央区永远至少一片叶),所以它在这里 —— 与
     * `swapCompanions` 里那一句 `pruneRegions` 逐字同一条。
     */
    return {
      ...incoming,
      // 树没动过就一个字不写(`pruneRegions` 每次都造一个新的外层对象)。
      regions: regions === incoming.regions ? regions : pruneRegions(regions),
      hidden,
      pairRatios,
    }
  },
}

/**
 * **藏着的 app 级格也携带**(S1,dock-scope §2.5「隐藏」)。
 *
 * 进场账上那几条 app 级的隐藏记录同样是旧影,剥掉;离场活状态里那几条搬过来。
 * 「藏起来」是用户对**这一格内容**的处置,而这一格内容随人走 —— 换个工作区就把
 * 它变回来,等于替人撤销了一次操作。
 *
 * 一条都没动时原样交回同一份(引用恒等,判据与 `withCompanionRecord` 同源)。
 */
function carriedHidden(incoming: HiddenEntry[], outgoing: HiddenEntry[]): HiddenEntry[] {
  const isApp = (entry: HiddenEntry) => residencyLevelOf(entry.ref) === 'app'
  const kept = incoming.filter((entry) => !isApp(entry))
  const carried = outgoing.filter(isApp)
  if (kept.length === incoming.length && carried.length === 0) return incoming
  return [...kept, ...carried]
}

/**
 * **携带来的那几格标签,把自己那条分隔杆也带上**(S1)。
 *
 * `pairRatios` 是按 refId 记的一张表(判词在 `WorkbenchFurniture.pairRatios` 上),
 * 而一格 app 级的复合标签(两块 app 级瓦并成一格)搬过去之后,它的比例落在离场
 * 那个空间的账里 —— 不带上就变回默认 50,而「这一格宽多少」正是用户亲手摆的。
 *
 * 判据不是「哪几格是 app 级」而是**「携带之后树上有它、而进场账里没有」**:
 * 比例是树的附属账,跟着树上那一格走就一定对,不必第二次去问层级。
 */
function carriedPairRatios(
  regions: Record<string, PaneNode>,
  incoming: Record<ContentRefId, number>,
  outgoing: Record<ContentRefId, number>,
): Record<ContentRefId, number> {
  let out: Record<ContentRefId, number> | null = null
  for (const [id, ratio] of Object.entries(outgoing)) {
    if (id in incoming) continue
    if (!T.locateSeatIn(regions, id)) continue
    out = out ?? { ...incoming }
    out[id] = ratio
  }
  return out ?? incoming
}

/**
 * **v3 那一遍存量迁移当年折的是哪些区域**。它与上面那张政策表 09-24 起分了家:
 * 政策表空了(用户令「主区域也能分屏」——拖到任意一格的四边 30% 就分屏,中央区不再
 * 只有一片叶),但一份 v1/v2 的档案升上来时仍要经过**当年那一遍**,迁移只描述历史,
 * 不跟着今天的政策变。
 */
const V3_FOLDED_REGIONS: readonly string[] = [CENTER_REGION]

/** 两格标签那条分隔杆的量纲与钳制(与 `ui/Splitter` 的 value 同一个:百分比)。 */
export const PAIR_RATIO_DEFAULT = 50
export const PAIR_RATIO_MIN = 20
export const PAIR_RATIO_MAX = 80

/** 最近目录表留多少条(设计 §3)。 */
export const RECENT_ROOTS_MAX = 20

/* ── 纯函数半边:每一条判据都可以脱开 React 测 ─────────────────────────── */

const SANITIZE_OPTIONS: T.SanitizeOptions = {
  // 2026-09-13 起按 **ref** 问(判词在 `kinds.isKnownContent` 与
  // `ContentKind.exists` 上):种类在表上还不够,那一种还得认得出这一个实例。
  known: isKnownContent,
  // S1 起按 ref 问(判词在 `kinds.ContentKind.singleton` 上)。
  singleton: isSingletonContent,
}

/**
 * 洗一棵树 + 播种常驻的那些。**幂等**,merge / 换装 / `startWorkbench` 三处共用。
 *
 * 播种是**问表**不是写死:哪一种自述了 `resident`,就在那个区域里补一格
 * (已经有了就不补)。核心层因此不认识任何一种内容。
 */
export function normalizeRegions(regions: Record<string, PaneNode>): Record<string, PaneNode> {
  const out: Record<string, PaneNode> = {}
  for (const [region, tree] of Object.entries(foldRetiredShelfRegions(regions ?? {}))) {
    const clean = T.sanitize(tree, SANITIZE_OPTIONS)
    if (clean) out[region] = foldIfSingleLeafRegion(region, clean)
  }
  return seedResidents(rehomeMisfits(out))
}

function rehomeMisfits(regions: Record<string, PaneNode>): Record<string, PaneNode> {
  const misfits = Object.entries(regions).flatMap(([region, tree]) =>
    T.leavesOf(tree).flatMap((leaf) => leaf.tabs.filter((ref) => barredFrom(ref, region))),
  )
  if (misfits.length === 0) return regions
  const kept = misfits.reduce((out, ref) => withoutRef(out, refId(ref)), regions)
  const center = misfits.reduce(
    (tree, ref) => T.insertTab(tree, T.leavesOf(tree)[0].id, ref, { activate: false }),
    kept[CENTER_REGION],
  )
  return { ...kept, [CENTER_REGION]: foldIfSingleLeafRegion(CENTER_REGION, center) }
}

function barredFrom(ref: ContentRef, region: string): boolean {
  return !contentFits(ref, region) && contentFits(ref, CENTER_REGION)
}

/**
 * **退役的边那棵树并进它的去处**(09-24:顶边架子退役,三边只剩左右下)。
 *
 * 老档案 / 老会话里可能还躺着一棵 `edge:top` 的树。它不能原样留着(没有任何宿主
 * 再画顶边 —— 留着就是一组看不见的标签),也不能丢(那是用户开着的东西)。去处是
 * 底边:同一条横轴。底边已有树 → 顶边那几格按阅读序接到底边第一片叶末尾(不抢活动格);
 * 底边空着 → 整棵树原样挪过去(叶 id、分屏比例都不变)。
 *
 * 它跑在两遍规范化**之前**,不升档案版本:结构级、幂等、不问种类,每次水合都跑一遍
 * 与「写一段迁移」是同一个结果,而后者还要在 persist 与换装两条路上各接一次。
 */
const RETIRED_SHELF_REGIONS: Readonly<Record<string, RegionId>> = { 'edge:top': 'edge:bottom' }

function foldRetiredShelfRegions(regions: Record<string, PaneNode>): Record<string, PaneNode> {
  let out = regions
  for (const [retired, target] of Object.entries(RETIRED_SHELF_REGIONS)) {
    const tree = out[retired]
    if (!tree) continue
    const { [retired]: _gone, ...rest } = out
    void _gone
    const into = rest[target]
    if (!into) {
      out = { ...rest, [target]: tree }
      continue
    }
    const home = T.leavesOf(into)[0]
    let merged = into
    if (home) {
      for (const leaf of T.leavesOf(tree)) {
        for (const ref of leaf.tabs) merged = T.insertTab(merged, home.id, ref, { activate: false })
      }
    }
    out = { ...rest, [target]: merged }
  }
  return out
}

/**
 * **水合那一遍:只问结构,不问种类**(W7-p 裁定 1,审计 A 的 A1)。
 *
 * ── 病历(真机:钉右 + 钉左 + 一扇浮窗 → 关窗 → 再起,三处全没了)───────────
 * `main.tsx` 的 `import App from './App'` 排在 `import './content/kinds'` 前面,
 * 而 App 那条 import 闭包会经过**这只 store** —— 于是 store 在种类表还空着的时候
 * 就建出来了,persist 的 `merge` 是**同步**的,当场跑完。那一遍从前调的是
 * `normalizeRegions`,它第一句就是 `T.sanitize(tree, { known: isKnownContent })`:
 * 表是空的,于是**每一格标签都是「未知种类」**,四条边与每一扇浮窗的树被整棵剔掉,
 * 中央区塌成一片新叶(`nextLeafId()` —— 连叶 id 都换了)。随后第一次 `set` 触发
 * `partialize` 回写,档案里那份真布局被这份塌过的覆盖:**重启即失忆**。
 *
 * ── 修法:把「洗形状」与「按种类清洗」拆成两件事,各归各的时刻 ─────────────
 * 结构级(剪空叶、单叶政策折叠、中央区兜底)**不问种类**,谁都跑得了 → 留在 merge,
 * 首帧照旧就是用户摆好的布局;种类级(未知种类剔除 + 常驻播种)要读表 → 挪到
 * `startWorkbench()`,而它在 `main.tsx` 里排在 `import './content/kinds'` **之后**。
 *
 * ── 为什么不是 `skipHydration` + 在 startWorkbench 里同步 rehydrate ──────────
 * 那条路要求 rehydrate 排在**一切写这台 store 的动作之前**,而 `main.tsx` 里
 * `startStage()` 正排在 `startWorkbench()` 前面、并且**会写这台 store**(它把存量
 * 家具折进树)。未水合就写 = 拿出厂状态盖档案,再由 persist 回写落盘 —— 那是比
 * A1 更大的失败面。要修就得连同「startStage 必须排在 startWorkbench 之前」那条
 * 既有次序一起翻,而那条次序自己有判词(见 `main.tsx`)。所以选这一条:
 * merge 保持同步、保持写回安全(它**不再丢任何东西**,所以回写的就是原样)。
 */
export function normalizeRegionShapes(
  regions: Record<string, PaneNode>,
): Record<string, PaneNode> {
  const out: Record<string, PaneNode> = {}
  for (const [region, tree] of Object.entries(foldRetiredShelfRegions(regions ?? {}))) {
    const pruned = T.prune(tree)
    if (pruned) out[region] = foldIfSingleLeafRegion(region, pruned)
  }
  // 中央区永远在(设计 §1.3)。这一句是结构的,不是种类的。
  if (!out[CENTER_REGION]) out[CENTER_REGION] = T.makeLeaf(nextLeafId())
  return out
}

/** 播种常驻的那些 —— **要读种类表**,所以只在 `normalizeRegions` 那一遍里跑。 */
function seedResidents(out: Record<string, PaneNode>): Record<string, PaneNode> {
  for (const kind of contentKindList()) {
    const resident = kind.resident
    if (!resident) continue
    /*
     * **key 由那一种自己现铸**(W5-b 裁定 2)。W1 这里读的是一格死的
     * `resident.key`;会话多开之后「出厂那一片摆哪条会话」只有那一种答得出,
     * 而且答案随时刻变(冷启动 = 保留键,换空间 = 那个空间的当前会话)。
     * 核心层照旧不知道这个字符串是什么 —— 它只是把答案放进树。
     */
    const tree = out[resident.region]
    /*
     * 「已经有了」问的是**这个区域里还有没有同种的**,不是「有没有这一个」
     * (W5-b:`key` 不再是死的 `main`,同一种的两格 key 各不相同)。判据与
     * `canDetachTab` 那句「关掉之后这个区域里还剩不剩同种的」逐字同源 ——
     * 少了这一条,一棵已经装着 `session:abc` 的树会在每次播种时再补一格
     * `session:new` 进去。
     */
    if (tree && countKindDeep(tree, kind.id) > 0) continue
    const ref: ContentRef = { kind: kind.id, key: resident.seed() }
    if (!tree) {
      out[resident.region] = T.makeLeaf(nextLeafId(), [ref], 0)
      continue
    }
    // 常驻那一格补在**第一片叶的最前面**:它是这个区域的家,不是后来加的一格。
    const first = T.leavesOf(tree)[0]
    out[resident.region] = first
      ? T.insertTab(tree, first.id, ref, { at: 0, activate: first.tabs.length === 0 })
      : T.makeLeaf(nextLeafId(), [ref], 0)
  }
  // 中央区永远在(设计 §1.3)。
  if (!out[CENTER_REGION]) out[CENTER_REGION] = T.makeLeaf(nextLeafId())
  return out
}

/**
 * 单叶政策那一句(见 `SINGLE_LEAF_REGIONS`)。不在表上的区域原样交回,
 * 已经是一片叶的也原样交回(引用恒等 —— 这一句每次 normalize 都会跑)。
 */
function foldIfSingleLeafRegion(region: string, tree: PaneNode): PaneNode {
  return SINGLE_LEAF_REGIONS.includes(region) ? unpairAll(T.foldLeaves(tree)) : tree
}

function unpairAll(leaf: PaneLeafNode): PaneNode {
  let next: PaneNode = leaf
  for (let index = leaf.tabs.length - 1; index >= 0; index -= 1) {
    if (isCompositeContent(leaf.tabs[index])) next = T.unpair(next, leaf.id, index)
  }
  return next
}

/**
 * **这个区域里这一种还剩几个 —— 看进复合标签里**(W6-a)。
 *
 * `tree.countKind` 数的是**标签**,而这句话问的是**内容**:一格 `pair` 标签里
 * 装着的那条会话当然算在场。少了这一句,把最后一条会话与一个文件并成两格之后,
 * 播种会认为「这个区域里没有会话了」,当场再补一格空会话进来。
 *
 * 摊开那一句是**种类自述**(`flattenContent` → `ContentKind.composite.parts`),
 * 所以这只文件照旧一个种类名都不认识。
 */
function countKindDeep(tree: PaneNode, kind: string): number {
  let n = 0
  for (const leaf of T.leavesOf(tree)) {
    for (const tab of leaf.tabs) {
      for (const part of flattenContent(tab)) if (part.kind === kind) n += 1
    }
  }
  return n
}

/**
 * 洗一遍两格标签的比例表:**已经不在任何一棵树上的键清掉**。
 * 一格都没清掉时**引用恒等**(不惊动订阅者)。
 */
export function normalizePairRatios(
  regions: Record<string, PaneNode>,
  pairRatios: Record<ContentRefId, number>,
): Record<ContentRefId, number> {
  const live = new Set<ContentRefId>()
  for (const tree of Object.values(regions)) {
    for (const leaf of T.leavesOf(tree)) for (const tab of leaf.tabs) live.add(refId(tab))
  }
  const out: Record<ContentRefId, number> = {}
  let dropped = false
  for (const [id, ratio] of Object.entries(pairRatios ?? {})) {
    if (!live.has(id)) {
      dropped = true
      continue
    }
    out[id] = clampPairRatio(ratio)
  }
  if (!dropped && Object.keys(out).length === Object.keys(pairRatios ?? {}).length) {
    // 值也一格没钳到才算恒等 —— 钳到了就得交新的(存量档案里可能有 0 或 NaN)。
    if (Object.entries(out).every(([id, v]) => pairRatios[id] === v)) return pairRatios
  }
  return out
}

export function clampPairRatio(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : PAIR_RATIO_DEFAULT
  return Math.min(PAIR_RATIO_MAX, Math.max(PAIR_RATIO_MIN, Math.round(n)))
}

/** 洗一遍最近目录表:非字符串 / 空串剔掉、去重、封顶。 */
export function normalizeRecentRoots(roots: unknown): string[] {
  if (!Array.isArray(roots)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const row of roots) {
    if (typeof row !== 'string' || row.length === 0 || seen.has(row)) continue
    seen.add(row)
    out.push(row)
    if (out.length >= RECENT_ROOTS_MAX) break
  }
  return out
}

/** 洗一遍隐藏表:认不出的那几格剔掉、重复的只留第一条。 */
export function normalizeHidden(hidden: HiddenEntry[]): HiddenEntry[] {
  return normalizeHiddenShape(hidden).filter((entry) => isKnownContent(entry.ref))
}

/**
 * 隐藏表的**结构级**那一半(W7-p 裁定 1)—— 形状对不对 + 去重,**不问种类表**。
 * 水合那一刻种类表还是空的,拿 `isKnownContent` 去筛会把整张表清空
 * (与 `normalizeRegionShapes` 那段病历同一个机制,只是丢的是「藏起来的那几格」)。
 */
export function normalizeHiddenShape(hidden: HiddenEntry[]): HiddenEntry[] {
  const seen = new Set<ContentRefId>()
  const out: HiddenEntry[] = []
  for (const entry of hidden ?? []) {
    if (!entry?.ref || typeof entry.ref.kind !== 'string' || typeof entry.ref.key !== 'string') continue
    const id = refId(entry.ref)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(entry)
  }
  return out
}

/**
 * 这一格关得掉 / 藏得掉 / 挪得走吗。**判据问的是种类的自述**,不是种类的名字
 * (T0 拍点 2 的落地,理由写在 `ContentKind.resident` 上)。
 *
 * ── `region` 是第四个参数,而且它不是装饰(U3,2026-09-08 用户报障)────────
 * 报障原话:「从 sessions 长按能放进面板,放进去之后关不掉」。病根是这条守卫
 * **对着传进来的那棵树**数常驻种类:一条会话被拖进左架子 / 一扇浮窗之后,它在
 * 那棵树里是唯一一格会话,`countKindDeep(tree, 'session') > 1` 当场为假 ——
 * 于是 ✕ 不画、⌘W 播报「关不掉」,而屏幕上中央区还好好地站着一格会话。
 *
 * 「最后一格常驻的不许走」这句话**只对那一种自己的家说得通**:播种
 * (`seedResidents`)只往 `resident.region` 里补格,所以只有在那个区域里,
 * 「关掉最后一格」才等于「这个区域从此空着」。别的区域里那一格是客,关掉它
 * 什么也不缺 —— 家还在中央区。
 *
 * 判据仍旧一个种类名都不点:问的是**这一种自述的家是不是这里**
 * (`resident.region === region`),与 `seedResidents` 读的是同一格自述。
 * `region` 答 null(这片叶不在任何一棵树上)= 没有家可言,守卫不成立。
 *
 * 复合那一格问的是**它装着的那几格**:`pair(会话, 文件)` 里的会话在中央区同样
 * 受这条保护(判词与 `countKindDeep` 同源)。
 */
export function canDetachTab(
  tree: PaneNode,
  leafId: string,
  index: number,
  region: string | null,
): boolean {
  const leaf = T.findLeaf(tree, leafId)
  const ref = leaf?.tabs[index]
  if (!ref) return false
  const kinds = new Set(flattenContent(ref).map((part) => part.kind))
  const guarded = [...kinds].filter((id) => contentKindOf(id)?.resident?.region === region)
  if (guarded.length === 0) return true
  return guarded.every((id) => countKindDeep(tree, id) > 1)
}

/** 焦点叶:指名的那一片还在就用它,否则用这个区域的第一片。 */
export function focusLeafOf(tree: PaneNode, focusLeafId: string | null): PaneLeafNode {
  const named = focusLeafId ? T.findLeaf(tree, focusLeafId) : null
  return named ?? T.leavesOf(tree)[0] ?? T.makeLeaf(nextLeafId())
}

/** 这片叶住在哪个区域。答不出 = 这个 id 不在任何一棵树上。 */
export function regionOfLeafIn(
  regions: Record<string, PaneNode>,
  leafId: string,
): RegionId | null {
  for (const [region, tree] of Object.entries(regions)) {
    if (T.findLeaf(tree, leafId)) return region as RegionId
  }
  return null
}

/** 这个 refId 此刻在哪个区域(哪棵树都不在 = null)。 */
export function regionOfRefIn(
  regions: Record<string, PaneNode>,
  id: ContentRefId,
): RegionId | null {
  for (const [region, tree] of Object.entries(regions)) {
    if (T.locateRef(tree, region as RegionId, id)) return region as RegionId
  }
  return null
}

/**
 * **这个区域里藏着的那些**(W4;叶檐那格「隐藏的标签 ⋯」只列本区域的)。
 *
 * W1-a 留的账正是这一条:那格菜单当时列的是**全部**隐藏项,于是右架子的檐上
 * 会列出中央区藏起来的文件 —— 点回去,它出现在你看不见的另一块地方。
 * 「回哪儿去」这件事本来就记在 `returnTo.region` 上,按它分组是它自己的读法。
 */
export function hiddenInRegion(
  hidden: readonly HiddenEntry[],
  region: RegionId | null,
): HiddenEntry[] {
  if (!region) return []
  return hidden.filter((entry) => entry.returnTo.region === region)
}

/**
 * 一条路径此刻的**三态**(设计 §2.3:实心 = 显示中,空心 = 隐藏,无 = 没开)。
 * 文件树行那颗点的**唯一产地** —— 渲染层不再自己判一次。
 */
export function openStateOf(
  state: Pick<WorkbenchState, 'regions' | 'hidden' | 'panelPath'>,
  ref: ContentRef,
): 'shown' | 'hidden' | null {
  const id = refId(ref)
  for (const [region, tree] of Object.entries(state.regions)) {
    if (T.locateRef(tree, region as RegionId, id)) return 'shown'
  }
  if (state.panelPath !== null && refId({ kind: ref.kind, key: state.panelPath }) === id) return 'shown'
  if (state.hidden.some((entry) => refId(entry.ref) === id)) return 'hidden'
  return null
}

/* ── 全屏那一格的三条纯判据(W2)────────────────────────────────────────── */

/**
 * 这一格**进不进得了全屏**。判据是**种类自述**(`ContentKind.fullable`),
 * 不是核心层按名字点人 —— 与 `canDetachTab` 问 `resident` 同一条法。
 * 认不得的种类当**进不了**:说不出自己是谁的东西不该铺满整扇窗。
 */
export function canGoFull(ref: ContentRef): boolean {
  const kind = contentKindOf(ref.kind)
  return kind !== undefined && kind.fullable !== false
}

/**
 * 全屏那一格**此刻在哪个区域**(哪棵树都不在 = null,那是「从 Dock 进来的」那一路)。
 * 三个消费者共用它:哪片叶去投影、哪些宿主层该 `inert`、以及下面那条站得住判据。
 */
export function fullRegionOf(
  state: Pick<WorkbenchState, 'regions' | 'full'>,
): RegionId | null {
  if (!state.full) return null
  return regionOfRefIn(state.regions, refId(state.full.ref))
}

/**
 * **这一层此刻被全屏盖住了吗**(W2)。宿主层(架子 / 浮窗 / 舞台)与每一片叶
 * 都问这一句,答 true 就 `inert`(DOM 与树各说一遍)。
 *
 * 判据一句话:**全屏开着,而装着它的不是这个区域**。装着它的那个区域要留活口
 * —— 它那片叶正是把内容投影上去的那一片,内容的 DOM 就住在全屏层里。
 * `region === null`(问的是舞台这种没有区域的宿主)在全屏期间一律盖住。
 */
export function occludedByFull(
  state: Pick<WorkbenchState, 'regions' | 'full'>,
  region: RegionId | null,
): boolean {
  if (!state.full) return false
  return region === null || fullRegionOf(state) !== region
}

/**
 * 全屏那一格**还站不站得住**:它原来住在树里(`from !== null`),而那一格已经
 * 被关掉 / 藏起来 / 整区收掉了 —— 此刻没有任何一片叶能把它投影上去,全屏层就会
 * 变成一块空白。所以那一刻当场退出。
 *
 * `from === null` 那一路天生站得住:它本来就不在任何树里,由全屏层自己画。
 */
export function fullStillStands(
  full: FullState | null,
  regions: Record<string, PaneNode>,
): boolean {
  if (!full) return true
  if (full.from === null) return true
  return regionOfRefIn(regions, refId(full.ref)) !== null
}

export const WORKBENCH_PERSIST_VERSION = 9

/**
 * **每一级串着跑**(v1 的档案要先翻名字、再折叶、再翻一次名字):按版本从低到高
 * 逐级过,不是 `if/else` 二选一 —— 一份 v1 档案跳过 v3 那一遍的话,它的中央区会带
 * 着一棵多叶树进 merge,而那时 `sanitize` 洗不掉它(洗形状不是折叶,判词在
 * `normalizeRegions`)。
 *
 * 它从 persist 的选项里提出来是为了**能被单测直接问**:反证「把 `version < 4` 那条
 * 拆掉 → 迁移用例当场红」在选项字面量里跑不了。
 *
 * v2 / v4 / v6 共用同一只改写器(`rewriteLegacyContentRef` 是「档案里这一格该变成
 * 什么」的**唯一**产地 —— 改名与丢弃都在它身上),所以一份 v1 档案会经过它三遍,
 * 而它幂等,第二、三遍原样交回同一个对象。
 */
export function migrateWorkbenchPersisted(persisted: unknown, version: number): unknown {
  if (!persisted || typeof persisted !== 'object') return persisted
  let out = persisted as Record<string, unknown>
  if (version < 2) out = rewriteRefsInPersisted(out, rewriteLegacyContentRef)
  if (version < 3) out = foldRegionsInPersisted(out, V3_FOLDED_REGIONS)
  if (version < 4) out = rewriteRefsInPersisted(out, rewriteLegacyContentRef)
  /*
   * v5(C3):**老档案没有伴随面这一格,给它一张空表**。
   *
   * 它不是「可以省掉的一步」—— 少了它,一份 v4 档案里每个空间那格家具的形状与
   * 今天的 `WorkbenchFurniture` 差一个字段,而 `partialize` 下一次写盘会把这一格
   * 补上。补是补得上,但补上去的时刻取决于「谁先写盘」,而迁移的价值恰恰是
   * **让档案的形状与版本号说的是同一句话**(判例:v3 抹 `preview` 那一段)。
   *
   * 「空表」与「压根没有这一格」在**运行期**是同一件事(merge 那句
   * `normalizeCompanionLedger` 对两者都答 `{}`),所以这一步是一次纯粹的形状对齐,
   * 不改任何行为 —— 也正因为如此,它必须**幂等**且**引用恒等**(用例钉着两条)。
   */
  if (version < 5) out = defaultFurnitureFieldInPersisted(out, 'sessionCompanions', () => ({}))
  if (version < 6) out = rewriteRefsInPersisted(out, rewriteLegacyContentRef)
  if (version < 7) out = rewriteRefsInPersisted(out, rewriteLegacyContentRef)
  if (version < 8) out = seatRefInPersisted(out, SESSION_LIST_SEAT.region, SESSION_LIST_SEAT.ref, nextLeafId)
  if (version < 9) out = rewriteRefsInPersisted(out, unseatLayeredPanel)
  return out
}

/* ── store ────────────────────────────────────────────────────────────── */

export const useWorkbenchStore = create<WorkbenchState>()(
  persist(
    (set, get) => {
      /**
       * **拖拽期间树形冻住**(W3;判词整段写在 `WorkbenchState.dragging` 上)。
       *
       * 只闸**改树形**的那几口 —— 切 tab(`activateTab`)、固定预览(`pinTab`)、
       * 拖分隔杆(`setSplitRatio`)、指焦点叶不改叶的**存在与位置**,它们在拖拽
       * 中发生也不会让起拖时量的那份几何过期。`moveRefIntoLeaf` 不在闸内:
       * 它**就是**落定那条路,落定前那一句 `setDragging(false)` 已经把闸开了,
       * 再闸它一次只会让「松手没反应」变成一种可能。
       */
      const frozen = (): boolean => get().dragging

      /** 改一个区域的树。剪空了就重新播种(中央区永远至少有一片叶)。 */
      const writeRegion = (region: RegionId, next: PaneNode | null): void => {
        set((s) => {
          const pruned = next ? T.prune(next) : null
          const regions = { ...s.regions }
          if (pruned) regions[region] = pruned
          else delete regions[region]
          const clean = normalizeRegions(regions)
          return {
            regions: clean,
            pairRatios: normalizePairRatios(clean, s.pairRatios),
            ...fullPatch(s, clean),
          }
        })
      }

      return {
        ...factoryFurniture(),
        byWorkspace: {},
        focusLeafId: null,
        panelPath: null,
        dragging: false,
        full: null,
        closedTabs: {},

        seed: () =>
          set((s) => {
            const regions = normalizeRegions(s.regions)
            return {
              regions,
              // 藏不起来的种类(`ContentKind.hideable`)在存量档案里的隐藏条目剔掉:它们从此没有「藏着」这一说。
              hidden: normalizeHidden(s.hidden).filter((entry) => canHideContent(entry.ref)),
              pairRatios: normalizePairRatios(regions, s.pairRatios),
              recentRoots: normalizeRecentRoots(s.recentRoots),
              sessionCompanions: normalizeCompanionLedger(s.sessionCompanions),
            }
          }),

        replaceRegionWithRef: (ref, region = CENTER_REGION) => {
          if (frozen()) return
          const s = get()
          if (!contentFits(ref, region)) return
          const leaf = T.makeLeaf(nextLeafId(), [ref], 0)
          set({
            regions: { ...s.regions, [region]: leaf },
            focusLeafId: leaf.id,
          })
        },

        openRef: (ref, opts = {}) => {
          if (frozen()) return
          const region = opts.region ?? CENTER_REGION
          const s = get()
          /*
           * **区域还没有树就当场建一棵**(W4)。W1-a 时这里是 `if (!tree) return`
           * —— 那时只有中央区那一棵,而它出厂就在。W4 起边与浮窗也是区域,而
           * 「这条边此刻空着」正是最常见的一种情况:第一格插进去的同时把树建起来,
           * 空区域于是不必先有一个「空树」占着(空树会让架子画出一条空带子)。
           */
          const tree = s.regions[region] ?? T.makeLeaf(nextLeafId())
          if (!contentFits(ref, region)) return
          const id = refId(ref)
          // 单例已经开着 = 激活它,不再插一格(单例的定义就是全应用一份)。
          const at = isSingletonContent(ref) ? T.locateRef(tree, region, id) : null
          if (at) {
            set({ regions: { ...s.regions, [region]: T.activate(tree, at.leafId, at.index) }, focusLeafId: at.leafId })
            return
          }
          /*
           * **单例住在别的区域**(W4 起才可能:边与浮窗也是区域了)。
           * 「全应用一份」这句话是跨区域的 —— 不先摘掉,一块瓦就会在右架子和
           * 一扇浮窗里各活一份,而它们背后是同一个实例。
           */
          const elsewhere = isSingletonContent(ref) ? regionOfRefIn(s.regions, id) : null
          const regions = elsewhere && elsewhere !== region
            ? withoutRef(s.regions, id)
            : s.regions
          const base = regions[region] ?? tree
          // 藏着的那一份被重新打开 = 请回来(实例还在,草稿与滚动位不该丢)。
          const hidden = s.hidden.filter((entry) => refId(entry.ref) !== id)
          const leaf = opts.leafId ? T.findLeaf(base, opts.leafId) : focusLeafOf(base, s.focusLeafId)
          if (!leaf) return
          set({
            regions: {
              ...regions,
              [region]: T.insertTab(base, leaf.id, ref, { at: opts.at, preview: opts.preview }),
            },
            hidden: hidden.length === s.hidden.length ? s.hidden : hidden,
            focusLeafId: leaf.id,
          })
        },

        previewTab: (leafId, index) => {
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          const tree = s.regions[region]
          if (!tree) return
          const next = T.setPreviewIndex(tree, leafId, index)
          // 引用恒等 = 它本来就是那一格 / 下标越界 —— 不惊动订阅者。
          if (next === tree) return
          set({ regions: { ...s.regions, [region]: next } })
        },

        promoteTab: (leafId, index) => {
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          const tree = s.regions[region]
          if (!tree) return
          const next = T.clearPreviewIndex(tree, leafId, index)
          // 引用恒等 = 本来就没有这一格标记 —— 不惊动订阅者(转正是幂等的)。
          if (next === tree) return
          set({ regions: { ...s.regions, [region]: next } })
        },

        moveRef: (ref, region, opts = {}) => {
          if (frozen()) return
          const s = get()
          const id = refId(ref)
          if (!contentFits(ref, region)) return
          const regions = withoutRef(s.regions, id)
          const tree = regions[region] ?? T.makeLeaf(nextLeafId())
          const leaf = focusLeafOf(tree, null)
          set({
            regions: {
              ...regions,
              [region]: foldIfSingleLeafRegion(region, T.insertTab(tree, leaf.id, ref, {
                at: opts.at,
                ...(opts.activate === undefined ? {} : { activate: opts.activate }),
              })),
            },
            // 藏着的那一份被搬出来 = 它不再是「藏着的」(实例一路留着)。
            hidden: s.hidden.filter((entry) => refId(entry.ref) !== id),
            focusLeafId: leaf.id,
          })
        },

        detachRef: (id) => {
          if (frozen()) return
          const s = get()
          if (!regionOfRefIn(s.regions, id)) return
          const regions = withoutRef(s.regions, id)
          set({ regions, ...fullPatch(s, regions) })
        },

        hideRegion: (region) => {
          if (frozen()) return
          const s = get()
          const tree = s.regions[region]
          if (!tree) return
          /*
           * **先按原状把每一格的位置折下来,再一次性摘掉**。次序即语义:
           * 逐格摘会让后面那些的下标一路往前塌,记下的就是塌过的位置 ——
           * 藏起来再一个个请回来,三格会挤成一摞(与 `closeShelf` 那条判例同型)。
           */
          const entries: HiddenEntry[] = []
          /*
           * 藏不起来的那几格(`ContentKind.hideable === false`,今天是网页)不进隐藏表:
           * 这一扇窗收起来 = 它们关掉。别处还开着同一格(另一个区域、别的会话名下)就不关。
           */
          const closing: ContentRef[] = []
          for (const leaf of T.leavesOf(tree)) {
            leaf.tabs.forEach((ref, index) => {
              if (canHideContent(ref)) entries.push({ ref, returnTo: { region, leafId: leaf.id, index } })
              else closing.push(ref)
            })
          }
          if (entries.length === 0 && closing.length === 0) return
          const fresh = new Set(entries.map((entry) => refId(entry.ref)))
          const regions = { ...s.regions }
          delete regions[region]
          const pruned = pruneRegions(regions)
          set({
            hidden: [...s.hidden.filter((entry) => !fresh.has(refId(entry.ref))), ...entries],
            regions: pruned,
            ...fullPatch(s, pruned),
          })
          disposeUnheld(get(), closing)
        },

        closeRegion: (region) => {
          if (frozen()) return
          const s = get()
          const tree = s.regions[region]
          if (!tree) return
          const collected: ContentRef[] = []
          for (const leaf of T.leavesOf(tree)) collected.push(...leaf.tabs)
          if (collected.length === 0) return

          /*
           * 「别处还开着」的两处产地:别的区域的树,以及**别的区域**的隐藏表。
           * 隐藏着也是开着(实例还在),所以它同样免于 dispose。
           */
          const stillOpen = new Set<ContentRefId>()
          for (const [other, otherTree] of Object.entries(s.regions)) {
            if (other === region) continue
            for (const leaf of T.leavesOf(otherTree)) {
              for (const tab of leaf.tabs) stillOpen.add(refId(tab))
            }
          }
          for (const entry of s.hidden) {
            if (entry.returnTo.region !== region) stillOpen.add(refId(entry.ref))
          }

          /*
           * 隐藏表:本区域那些条目**不再留**(关闭不是藏起来);其中哪一格已经
           * 无处可回,就跟树里那几格一起 dispose。
           */
          const hidden: HiddenEntry[] = []
          const disposeRefs: ContentRef[] = []
          for (const entry of s.hidden) {
            if (entry.returnTo.region !== region) {
              hidden.push(entry)
              continue
            }
            if (!stillOpen.has(refId(entry.ref))) disposeRefs.push(entry.ref)
          }
          for (const ref of collected) {
            if (!stillOpen.has(refId(ref))) disposeRefs.push(ref)
          }
          // 同一格可能在树与隐藏表里各出现一次;dispose 只叫一遍。
          const seen = new Set<ContentRefId>()
          const dispose = disposeRefs.filter((ref) => {
            const id = refId(ref)
            if (seen.has(id)) return false
            seen.add(id)
            return true
          })

          const regions = { ...s.regions }
          delete regions[region]
          const pruned = pruneRegions(regions)
          /*
           * 这一片叶走了,它那本「最近关掉的标签」也跟着走 —— 留下一叠指向
           * 不存在的叶的影,不但 ⌘⇧T 够不着,还让关闭之后仍旧拖着几份快照。
           */
          const closedTabs = { ...s.closedTabs }
          for (const leaf of T.leavesOf(tree)) delete closedTabs[leaf.id]

          set({ regions: pruned, hidden, closedTabs, ...fullPatch(s, pruned) })
          // dispose 放在 set 之后 —— 与 `closeTab` 同一句次序。
          for (const ref of dispose) contentKindOf(ref.kind)?.dispose?.(ref)
        },

        activateTab: (leafId, index) =>
          set((s) => {
            const region = regionOfLeaf(s.regions, leafId)
            if (!region) return s
            return {
              regions: { ...s.regions, [region]: T.activate(s.regions[region], leafId, index) },
              focusLeafId: leafId,
            }
          }),

        closeTab: (leafId, index) => {
          if (frozen()) return
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          const tree = s.regions[region]
          if (!canDetachTab(tree, leafId, index, region)) return
          const ref = T.findLeaf(tree, leafId)?.tabs[index]
          /*
           * **关之前先留一份影**(K2,⌘⇧T)。次序是硬的:`dispose` 会把那一格
           * 真的销毁(浏览器 tab 被删行、终端 PTY 被杀),那之后再问
           * `snapshot` 读到的就是一份空壳。
           *
           * 影的内容由种类自述(`ContentKind.snapshot`,缺席 = ref 自己),
           * 这只文件因此一个种类名都不出现。
           */
          if (ref) {
            set({
              closedTabs: {
                ...s.closedTabs,
                [leafId]: pushClosedTab(s.closedTabs[leafId], {
                  kind: ref.kind,
                  snapshot: snapshotContent(ref),
                  index,
                }),
              },
            })
          }
          writeRegion(region, T.removeTab(tree, leafId, index))
          // **关掉 = 丢实例**(隐藏不丢)。种类自己清它自己的状态。
          if (ref) contentKindOf(ref.kind)?.dispose?.(ref)
        },

        takeClosedTab: (leafId) => {
          const taken = popClosedTab(get().closedTabs[leafId])
          if (!taken) return null
          set((s) => ({ closedTabs: { ...s.closedTabs, [leafId]: taken.rest } }))
          return taken.entry
        },

        /*
         * 判词整段在接口上。这里只写「怎么走遍每一处」那一半:
         *
         * ①**每摘一处都要重新定位**。`closeTab` 是一次写(COW,`set` 换了整棵
         *   树),所以 `get()` 的快照在它返回之后就旧了 —— 拿一份开场的座位表
         *   连关两处,第二个下标指的已经是别人(P0 那条「命令是 COW 的:await /
         *   写之后重读」在同步路上同样成立)。于是这里是一个**循环加重读**,
         *   一次只摘一处,摘完从头再问一遍。
         * ②**上限 = 摘之前数出来的处数**。一条会话开在几处就至多转几圈:
         *   `closeTab` 有一条静默的早退(`frozen()` —— 拖拽中不许动树),
         *   没有上限的话那一档会变成一个死循环。它同时是这一口的第四种收场
         *   「拖着的时候什么都不做」——答 `'absent'`(屏幕上确实什么都没发生)。
         * ③**隐藏表那一格走 `dropHidden`**:那一格不在任何树上,`closeTab` 摸不到
         *   它,而「隐藏着」在人眼里就是「开着」(空心点)—— 只摘树里那几处会
         *   留下一颗点不掉的空心点。`dropHidden` 自己也 dispose(与 closeTab 同句)。
         * ④`canDetachTab` 那一档不重试:它的答案在这一拍里不会变(判据是「这个
         *   区域里还剩不剩同种的」),再转一圈只是原地踏步。
         */
        closeRef: (ref) => {
          const id = refId(ref)
          /*
           * 逐个**座位**(区域 + 叶 + 叶内下标),不是逐个区域:一条会话在同一棵
           * 树的两片叶上各开一格是做得到的(架子 / 浮窗可以分屏),而
           * `T.locateRef` 每棵树只答第一处。所以这里自己走一遍叶。
           */
          const seatsIn = (state: WorkbenchState) => {
            const out: { region: RegionId; leafId: string; index: number }[] = []
            for (const [region, tree] of Object.entries(state.regions)) {
              for (const leaf of T.leavesOf(tree)) {
                leaf.tabs.forEach((tab, index) => {
                  if (refId(tab) === id) out.push({ region: region as RegionId, leafId: leaf.id, index })
                })
              }
            }
            return out
          }
          let rounds = seatsIn(get()).length
          let closed = false
          let refused = false
          while (rounds > 0) {
            rounds -= 1
            const s = get()
            const seats = seatsIn(s)
            if (seats.length === 0) break
            /*
             * **挑第一个摘得掉的**,不是挑第一个。`canDetachTab` 的答案是
             * **按区域**的(判词在它自己身上:「最后一格常驻的不许走」只对那一种
             * 自己的家说得通),所以中央区那一格关不掉不该连带让右架子里同一条
             * 会话也关不掉 —— 那正是 U3 报障的反面。
             */
            const at = seats.find((seat) =>
              canDetachTab(s.regions[seat.region], seat.leafId, seat.index, seat.region),
            )
            if (!at) {
              refused = true
              break
            }
            s.closeTab(at.leafId, at.index)
            // 真摘掉了才算。`closeTab` 有一条静默早退(`frozen()` —— 拖拽中不许
            // 动树),它在这里表现为「座位一个没少」,于是当场收手不空转。
            if (seatsIn(get()).length === seats.length) break
            closed = true
          }
          /*
           * 隐藏表那一格:它不在任何树上,`closeTab` 摸不到 —— 而「隐藏着」在人
           * 眼里就是「开着」(那颗空心点),只摘树里几处会留下一颗点不掉的点。
           * `dropHidden` 自己 dispose(与 `closeTab` 同一句)。
           */
          if (get().hidden.some((entry) => refId(entry.ref) === id)) {
            get().dropHidden(id)
            closed = true
          }
          if (closed) return 'closed'
          return refused ? 'refused' : 'absent'
        },

        hideTab: (leafId, index) => {
          if (frozen()) return
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          const tree = s.regions[region]
          if (!canDetachTab(tree, leafId, index, region)) return
          const ref = T.findLeaf(tree, leafId)?.tabs[index]
          if (!ref) return
          // 藏不起来的种类:「隐藏」就是关(`ContentKind.hideable`)。
          if (!canHideContent(ref)) {
            get().closeTab(leafId, index)
            return
          }
          const id = refId(ref)
          set({
            hidden: [
              ...s.hidden.filter((entry) => refId(entry.ref) !== id),
              { ref, returnTo: { region, leafId, index } },
            ],
          })
          writeRegion(region, T.removeTab(tree, leafId, index))
        },

        restoreHidden: (id) => {
          if (frozen()) return
          const s = get()
          const entry = s.hidden.find((row) => refId(row.ref) === id)
          if (!entry) return
          const region = contentFits(entry.ref, entry.returnTo.region) ? entry.returnTo.region : CENTER_REGION
          /*
           * **区域没了就把它建回来**(W4)。W1-a 时这里回落中央区,理由是那时
           * 只有中央区一棵树 —— 别的区域根本不存在。W4 之后「区域没了」恰恰是
           * 最常见的一种回程:关一扇浮窗 = 把里面的标签全藏起来,那扇窗当场
           * 就没了(树空了整格删掉)。回落中央区等于「点『隐藏的标签 ⋯』里那一行,
           * 它出现在另一块地方」——而 `returnTo.region` 记的就是它该回哪儿。
           *
           * 浮窗那一路白拿几何:`floats[id]` 那张矩形表从来不擦(它是记忆),
           * 所以窗建回来还在老位置;`floatOrder` 由投影自己补上末位。
           */
          const tree = s.regions[region] ?? T.makeLeaf(nextLeafId())
          // 回原来那片叶;那片叶已经没了就落在这个区域的焦点叶上(结构归还同一条口径)。
          const leaf = T.findLeaf(tree, entry.returnTo.leafId) ?? focusLeafOf(tree, s.focusLeafId)
          set({
            hidden: s.hidden.filter((row) => refId(row.ref) !== id),
            regions: {
              ...s.regions,
              [region]: T.insertTab(tree, leaf.id, entry.ref, { at: entry.returnTo.index }),
            },
            focusLeafId: leaf.id,
          })
        },

        dropHidden: (id) => {
          const s = get()
          const entry = s.hidden.find((row) => refId(row.ref) === id)
          if (!entry) return
          set({ hidden: s.hidden.filter((row) => refId(row.ref) !== id) })
          contentKindOf(entry.ref.kind)?.dispose?.(entry.ref)
        },

        splitLeaf: (leafId, dir, ref, before) => {
          if (frozen()) return
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          /*
           * **单叶政策**(W6-a):中央区不受理分屏。这一句挡在这里而不是只挡在
           * 菜单上,是因为分屏有第二个发起方 —— 拖到内容区四带那条落定
           * (`drop-commit.dropIntoLeaf`)。少了它,`normalizeRegions` 会在下一次
           * 写树时把那一刀折回去,而中间那一帧屏幕上真的分了屏:用户看见的是
           * 一次「闪了一下又弹回来」。判词与那张政策表写在 `SINGLE_LEAF_REGIONS` 上。
           */
          if (SINGLE_LEAF_REGIONS.includes(region) || (ref && !contentFits(ref, region))) return
          const fresh = nextLeafId()
          const next = T.splitLeaf(
            s.regions[region],
            leafId,
            dir,
            fresh,
            nextSplitId(),
            ref ?? null,
            { before },
          )
          if (next === s.regions[region]) return
          set({ regions: { ...s.regions, [region]: next }, focusLeafId: fresh })
        },

        splitWithRef: (leafId, side, ref) => {
          if (frozen()) return
          const s = get()
          const id = refId(ref)
          const regions = withoutRef(s.regions, id)
          const region = regionOfLeaf(regions, leafId)
          if (!region || SINGLE_LEAF_REGIONS.includes(region)) return
          if (!contentFits(ref, region)) return
          const fresh = nextLeafId()
          const next = T.splitLeaf(
            regions[region],
            leafId,
            side === 'left' || side === 'right' ? 'row' : 'col',
            fresh,
            nextSplitId(),
            ref,
            { before: side === 'left' || side === 'top' },
          )
          if (next === regions[region]) return
          set({
            regions: { ...regions, [region]: next },
            // 搬出来的那一份不再是「藏着的」(与 `moveRefIntoLeaf` 同一句)。
            hidden: s.hidden.filter((entry) => refId(entry.ref) !== id),
            focusLeafId: fresh,
          })
        },

        setSplitRatio: (splitId, ratio) =>
          set((s) => {
            for (const [region, tree] of Object.entries(s.regions)) {
              const next = T.setRatio(tree, splitId, ratio)
              if (next !== tree) return { regions: { ...s.regions, [region]: next } }
            }
            return s
          }),

        setFocusLeaf: (leafId) =>
          set((s) => (s.focusLeafId === leafId ? s : { focusLeafId: leafId })),

        setDragging: (on) => set((s) => (s.dragging === on ? s : { dragging: on })),

        moveRefIntoLeaf: (ref, leafId, opts = {}) => {
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          if (!contentFits(ref, region)) return
          const id = refId(ref)
          /*
           * **一次 set**:先从每棵树里摘干净(`withoutRef` 自带剪枝),再插进目标
           * 叶。摘完之后那片叶有可能已经不在了(它只装着被搬的这一格,摘完被剪掉)
           * —— 那时这一下就是空动作,原样交回,而不是往一棵没有它的树里插。
           */
          const regions = withoutRef(s.regions, id)
          const tree = regions[region]
          if (!tree || !T.findLeaf(tree, leafId)) return
          set({
            regions: {
              ...regions,
              [region]: foldIfSingleLeafRegion(region, T.insertTab(tree, leafId, ref, {
                at: opts.at,
                ...(opts.activate === undefined ? {} : { activate: opts.activate }),
              })),
            },
            // 搬出来的那一份不再是「藏着的」(实例一路留着,与 `moveRef` 同一句)。
            hidden: s.hidden.filter((entry) => refId(entry.ref) !== id),
            focusLeafId: leafId,
          })
        },

        moveTab: (leafId, from, to) => {
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          const tree = s.regions[region]
          if (!tree) return
          const next = T.moveTab(tree, { leafId, index: from }, { leafId, at: to })
          // 引用恒等 = 这一下什么都没换(夹到两端 / 落点前后就是自己)——不惊动订阅者。
          if (next === tree) return
          set({ regions: { ...s.regions, [region]: next }, focusLeafId: leafId })
        },

        pairRefs: (leafId, hostIndex, ref, side) => {
          if (frozen()) return
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region || SINGLE_LEAF_REGIONS.includes(region)) return
          if (!contentFits(ref, region)) return
          const host = T.findLeaf(s.regions[region], leafId)?.tabs[hostIndex]
          if (!host) return
          // 拖回自己身上不是一次并(不变量 3 的前半句)。
          if (sameRef(host, ref)) return
          // 两格的标签不能再并(设计 §6「不允许」)。
          if (isCompositeContent(ref)) return

          const hostParts = partsOfContent(host)
          /*
           * host 已经是两格 → 换掉那一侧。**被换下来的那一格不丢**:它落在这一格
           * 后面成为一格普通标签。
           *
           * 设计 §5 那张表写的是「替换『X 的右格』」—— 说的是这一格标签此后画谁,
           * 没说被换下来的那份内容该消失。真让它消失,一次拖拽就能把一个没保存的
           * 文件从屏幕上抹掉,而用户只是想换一边看看。所以「替换」在这里的落地是
           * **换出去**,不是**关掉**:实例一路留着,既不问 `beforeClose` 也不
           * `dispose`(判据与 `moveRef` / `hideTab` 同一条)。记档在交卷报里。
           */
          const evicted = hostParts ? (side === 'left' ? hostParts[0] : hostParts[1]) ?? null : null
          const left = side === 'left' ? ref : hostParts?.[0] ?? host
          const right = side === 'left' ? hostParts?.[1] ?? host : ref
          if (sameRef(left, right)) return
          const made = composeContent(left, right)
          if (!made) return

          /*
           * **搬,不是复制**(不变量 1):`ref` 本来在别处开着就先摘干净。
           * `withoutRef` 自带剪枝,所以摘完这片叶可能已经不在了(它只装着那一格),
           * 那时这一下是空动作 —— 与 `moveRefIntoLeaf` 同一句判。
           */
          const stripped = withoutRef(s.regions, refId(ref))
          const base = stripped[region]
          const leaf = base ? T.findLeaf(base, leafId) : null
          if (!base || !leaf) return
          const at = T.indexOfRef(leaf, host)
          if (at < 0) return
          let next = T.replaceRef(base, leafId, host, made)
          // 换下来的那一格排在它后面(不激活 —— 屏幕上活动的仍是刚并好的那一格)。
          if (evicted && !sameRef(evicted, ref)) {
            next = T.insertTab(next, leafId, evicted, { at: at + 1, activate: false })
          }
          const regions = { ...stripped, [region]: next }
          set({
            regions,
            // 并进来的那一份不再是「藏着的」(与 `moveRef` 同一句)。
            hidden: s.hidden.filter((entry) => refId(entry.ref) !== refId(ref)),
            pairRatios: normalizePairRatios(regions, s.pairRatios),
            focusLeafId: leafId,
            ...fullPatch(s, regions),
          })
        },

        unpairAt: (leafId, index) => {
          if (frozen()) return
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          const tree = s.regions[region]
          const tab = T.findLeaf(tree, leafId)?.tabs[index]
          if (!tab) return
          /*
           * **树变换整件在 `tree.unpair`**(W7-t 收尾;判词在那只函数上):左格顶回
           * 原位、右格插在它后面、活动格不动 —— 而它同时是格头那颗 ✕ 的**只读预演**
           * (`drop-commit.canClosePairSide`)读的那一只。同一个形状只有一个产地。
           *
           * 那两步在**一次 `set`** 里落地:分两次写的话中间那一拍屏幕上少一格,
           * 而订阅者(投影 / 焦点跟随)会把它读成「关掉了一格」。
           *
           * **引用恒等 = 拆不动**(不是复合的 / 下标越界):当场返回,一个字不写。
           * 这里留下的只有**记账**那一半 —— `pairRatios` 是 store 的账,树不知道
           * 有这本账,所以那格比例由这里 `delete`。
           */
          const next = T.unpair(tree, leafId, index)
          if (next === tree) return
          const regions = { ...s.regions, [region]: next }
          const ratios = { ...s.pairRatios }
          delete ratios[refId(tab)]
          set({
            regions,
            pairRatios: normalizePairRatios(regions, ratios),
            focusLeafId: leafId,
            ...fullPatch(s, regions),
          })
        },

        setPairRatio: (id, ratio) =>
          set((s) => {
            const next = clampPairRatio(ratio)
            if (s.pairRatios[id] === next) return s
            return { pairRatios: { ...s.pairRatios, [id]: next } }
          }),

        setTabPinned: (leafId, index, on) => {
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          const tree = s.regions[region]
          if (!tree) return
          const next = T.setPinnedAt(tree, leafId, index, on)
          // 引用恒等 = 本来就是这个样子 / 下标越界 —— 不惊动订阅者。
          if (next === tree) return
          set({ regions: { ...s.regions, [region]: next } })
        },

        /*
         * **一次 `set`,四步**(判词整段在 `WorkbenchState.swapCompanions` 与
         * `./companions.ts` 上)。分几次写的话,中间那一拍屏幕上是「甲的目录已经
         * 收走、乙的还没放回来」——而订阅者(投影 / 焦点跟随 / 顶栏标签组)看得见
         * 那一帧,会把它读成「用户关掉了几格」。
         *
         * **不受拖拽那道闸管**:那道闸挡的是「拖拽期间别人改树形」,而这一下的
         * 发起点是**环境会话换了**,指针被 capture 住的两秒里它不可能发生;反过来
         * 被闸掉的那一次会让账与树当场对不上(收没收成,记录却写了),那比几何过期
         * 严重得多。判词留在这里,不留在闸上。
         */
        swapCompanions: (from, to, env, layer = 'shared') => {
          const s = get()
          if (from === to) return
          const shared = layer === 'shared'

          // ① 离场收(`from` 是空串 = 还没绑会话 —— 没有归属就没有可记的账,
          //    那时**一格都不收**:摘掉一份没人认领的目录树是一次静默的丢失)。
          const taken = from
            ? companionSeatsIn(s.regions, s.focusLeafId, layer)
            : { seats: [], active: null }
          const stripped = taken.seats.length > 0
            ? pruneRegions(withoutCompanionSeats(s.regions, taken.seats))
            : s.regions

          /*
           * ② 进场放:有记录按记录,没记录按种类继承(`to` 是空串 = 什么都不放)。
           *
           * 旧档案的键还是会话 id:目标作用域上还没有记录时,把 `env.sessionId` 那条
           * 旧记录认领过来(然后把旧键删掉)。只发生一次,不另开迁移版本。
           */
          let ledger = s.sessionCompanions
          let record = to ? ledger[to] : undefined
          if (shared && to && record === undefined && env.sessionId && env.sessionId !== to) {
            const legacy = ledger[env.sessionId]
            if (legacy) {
              record = legacy
              ledger = { ...ledger }
              delete ledger[env.sessionId]
            }
          }
          const incoming = to
            ? (record ? record.seats : shared ? inheritedCompanionSeats(taken.seats, env) : [])
            : []
          /*
           * 继承那一路没有「最后看的是哪一格」可言 —— 它是新开出来的。取第一格
           * 点亮,与「Dock 上点一下目录瓦」的落点一致(那一路也会把它点亮)。
           */
          const activeId = record
            ? record.active
            : (incoming[0] ? refId(incoming[0].ref) : null)
          const regions = withCompanionSeats(stripped, incoming, activeId)

          /*
           * ③ 记账。两句,次序即语义:
           *
           *  · 记 `from`(一格都没收到也照写一条空的 —— 判词在 `sessionCompanions` 上);
           *  · **`to` 那一条当场销掉**。这一句不是打扫,是**不变量**:一条记录只
           *    描述**此刻不在场**的作用域,在场的那一份由**树**自己说。
           *    留着它的下场是一次真的双份 —— 甲离场时记下目录 X,切回甲(X 放回来),
           *    关掉 X 改开目录 Y,然后**退出应用**:树上落盘的是 Y,而账上那条
           *    还写着 X。下次启动第一拍把 X 也放回来,屏幕上同时挂着 X 和 Y,
           *    而用户只开过一棵。
           */
          // `own` 那一层没有种类继承,「一格都没收到」与「从来没记过」是同一句话:空记录不写。
          if (from && (shared || taken.seats.length > 0)) {
            ledger = withCompanionRecord(
              ledger,
              from,
              taken.seats.length === 0 && taken.active === null
                ? EMPTY_COMPANION_RECORD
                : { seats: taken.seats, active: taken.active },
            )
          }
          if (to) ledger = withoutCompanionRecords(ledger, [to])

          // ④ 空表不动:树没动、账也逐字没变 → 一个字不写(不惊动任何订阅者)。
          if (regions === s.regions && ledger === s.sessionCompanions) return
          set({ regions, sessionCompanions: ledger, ...fullPatch(s, regions) })
        },

        stashCompanionRef: (scope, ref) =>
          set((s) => {
            const center = s.regions[CENTER_REGION]
            const leaf = center ? T.leavesOf(center)[0] : undefined
            const seat = {
              ref,
              region: CENTER_REGION,
              leafId: leaf?.id ?? '',
              index: leaf ? leaf.tabs.length : 0,
            }
            const next = withStashedSeat(s.sessionCompanions, scope, seat)
            return next === s.sessionCompanions ? s : { sessionCompanions: next }
          }),

        dropStashedRef: (id) =>
          set((s) => {
            const next = withoutStashedRef(s.sessionCompanions, id)
            return next === s.sessionCompanions ? s : { sessionCompanions: next }
          }),

        forgetCompanions: (scopes) => {
          const s = get()
          const next = withoutCompanionRecords(s.sessionCompanions, scopes)
          if (next === s.sessionCompanions) return
          /*
           * 会话删掉了,它名下收着的那几格也就没人要了:别处不再开着的,当场由种类自己清
           * (网页在主进程里关掉)。从前只划账不清,删掉的会话开过的网页一直活在主进程里。
           */
          const dropped: ContentRef[] = []
          for (const scope of scopes) for (const seat of s.sessionCompanions[scope]?.seats ?? []) dropped.push(seat.ref)
          set({ sessionCompanions: next })
          disposeUnheld(get(), dropped)
        },

        rememberRoot: (path) =>
          set((s) => {
            if (!path) return s
            if (s.recentRoots[0] === path) return s
            const next = [path, ...s.recentRoots.filter((row) => row !== path)]
            return { recentRoots: next.slice(0, RECENT_ROOTS_MAX) }
          }),

        replaceRef: (leafId, from, to) => {
          const s = get()
          const region = regionOfLeaf(s.regions, leafId)
          if (!region) return
          if (!contentFits(to, region)) return
          const tree = s.regions[region]
          /*
           * **`from` 可能住在一格复合标签里**(W6-a):两格标签里那格会话被列表
           * 里点一行换掉时,树上根本没有一格 tab 叫这个名字。那时换的是**那格
           * 复合内容自己** —— 重新拼一格出来顶在原位,叶与下标一个字不动
           * (零重挂那条铁律在这里与原位换 ref 是同一句话)。
           */
          const inside = composedReplacement(tree, leafId, from, to)
          if (inside) {
            const regions = { ...s.regions, [region]: inside }
            set({ regions, pairRatios: normalizePairRatios(regions, s.pairRatios), focusLeafId: leafId })
            return
          }
          const next = T.replaceRef(tree, leafId, from, to)
          if (next === tree) return
          /*
           * 换进来的那一格可能**别处还开着一份**(在另一片叶里,或者藏着)。
           * 先摘干净再换是唯一能同时守住两条的次序:树上不许有两格同 refId,
           * 而这片叶自己那一格是**换**不是插 —— 反过来先换再摘会把刚换上去的
           * 那一格自己摘掉。
           *
           * `withoutRef` 自带剪枝,所以摘完这片叶可能已经不在了(它只装着那一格
           * 被摘的)—— 那时这一下是空动作,原样交回。
           */
          const elsewhere = { ...s.regions }
          const stripped = withoutRef(elsewhere, refId(to))
          const base = stripped[region]
          if (!base || !T.findLeaf(base, leafId)) {
            set({ regions: { ...s.regions, [region]: next }, focusLeafId: leafId })
            return
          }
          const merged = T.replaceRef(base, leafId, from, to)
          const regions = { ...stripped, [region]: merged }
          set({
            regions,
            // 换进来的那一份不再是「藏着的」(与 `moveRef` 同一句)。
            hidden: s.hidden.filter((entry) => refId(entry.ref) !== refId(to)),
            focusLeafId: leafId,
            ...fullPatch(s, regions),
          })
        },

        rekeyRef: (from, to) => {
          const fromId = refId(from)
          if (fromId === refId(to)) return
          const s = get()
          const regions: Record<string, PaneNode> = {}
          let changed = false
          for (const [region, tree] of Object.entries(s.regions)) {
            let next = T.rekeyRef(tree, from, to)
            // 复合标签里那一格(两格并成一格时,树上没有一格 tab 叫这个名字)。
            // 每换一次 `from` 就少一处,所以这圈必停。
            for (const leaf of T.leavesOf(next)) {
              for (
                let made = composedReplacement(next, leaf.id, from, to);
                made;
                made = composedReplacement(next, leaf.id, from, to)
              ) next = made
            }
            if (next !== tree) changed = true
            regions[region] = next
          }
          const hiddenHit = s.hidden.some((entry) => refId(entry.ref) === fromId)
          const fullHit = s.full !== null && refId(s.full.ref) === fromId
          if (!changed && !hiddenHit && !fullHit) return
          set({
            ...(changed ? { regions, pairRatios: normalizePairRatios(regions, s.pairRatios) } : {}),
            ...(hiddenHit
              ? { hidden: s.hidden.map((entry) => (refId(entry.ref) === fromId ? { ...entry, ref: to } : entry)) }
              : {}),
            ...(fullHit && s.full ? { full: { ...s.full, ref: to } } : {}),
          })
        },

        sweepRefs: (alive) => {
          const s = get()
          const regions: Record<string, PaneNode> = {}
          let changed = false
          for (const [region, tree] of Object.entries(s.regions)) {
            let next = tree
            for (const leaf of T.leavesOf(tree)) {
              for (const ref of leaf.tabs) {
                if (alive(ref)) continue
                const kind = contentKindOf(ref.kind)
                /*
                 * 常驻那一种在这个区域里的**最后一格**:原位换成它自己新播的
                 * 那一格(判据与 `canDetachTab` 同源 —— 问的是「还剩不剩同种的」,
                 * 不是「它是不是会话」)。摘掉再让 `normalizeRegions` 补一格
                 * 也能补出来,但那是**另一片叶**:原叶被剪掉、新叶换了 id,
                 * 整台聊天区连兄弟一起重挂,而用户只是删了一条会话。
                 */
                const last = kind?.resident && countKindDeep(next, ref.kind) <= 1
                const fresh = last && kind?.resident ? { kind: ref.kind, key: kind.resident.seed() } : null
                if (fresh && !alive(fresh)) {
                  // 新播的那一格自己也是死的 = 这一种此刻播不出活的来,整格摘掉。
                  next = removeRefFrom(next, refId(ref))
                } else if (fresh) {
                  next = T.replaceRef(next, leaf.id, ref, fresh)
                } else {
                  next = removeRefFrom(next, refId(ref))
                }
              }
            }
            if (next !== tree) changed = true
            regions[region] = next
          }
          const hidden = s.hidden.filter((entry) => alive(entry.ref))
          if (!changed && hidden.length === s.hidden.length) return
          // 摘掉的那些实例由种类自己清(与 `closeTab` / `dropHidden` 同一句)。
          for (const entry of s.hidden) {
            if (!alive(entry.ref)) contentKindOf(entry.ref.kind)?.dispose?.(entry.ref)
          }
          /*
           * 只剪枝、**不重新播种**:该补的那一格上面已经原位换好了,而
           * `normalizeRegions` 要读种类表 —— 清洗这条路是「动作」不是「入口」,
           * 与 `pruneRegions` 文件末尾那段分工判词逐字同源。
           */
          const clean = pruneRegions(regions)
          set({
            regions: clean,
            hidden: hidden.length === s.hidden.length ? s.hidden : hidden,
            ...fullPatch(s, clean),
          })
        },

        enterFull: (ref, from) => {
          const s = get()
          if (!canGoFull(ref)) return
          /*
           * `from` 缺席 = **问树**:它此刻在哪一格,退出时焦点就送回哪一格。
           * 递了 `null` 进来 = 调用方明说「它不在任何树里」(Dock 那条路)。
           */
          const at = from === undefined ? locateRefIn(s.regions, refId(ref)) : from
          if (s.full && refId(s.full.ref) === refId(ref) && s.full.from === at) return
          set({ full: { ref, from: at } })
        },

        exitFull: () => set((s) => (s.full === null ? s : { full: null })),

        exitFullIfOpen: () => {
          if (get().full === null) return false
          set({ full: null })
          return true
        },

        toggleFull: () => {
          const s = get()
          // 开着就退 —— **同一个键再按一次收回去**(设计 §4.1 那张表最后一行)。
          if (s.full) {
            set({ full: null })
            return 'exited'
          }
          /*
           * 进:取**焦点叶的活动 tab**。焦点叶就是「新标签开在哪一片」的那一格,
           * 所以「⌘⇧↩ 把哪一块铺满」与「⌘T 在哪儿开新的」问的是同一个答案 ——
           * 用户不必学两套心智。焦点叶所在的区域由 `regionOfLeafIn` 反查(它可能
           * 在中央、在架子、在浮窗里,三处一视同仁)。
           */
          const region = s.focusLeafId ? regionOfLeafIn(s.regions, s.focusLeafId) : CENTER_REGION
          const tree = s.regions[region ?? CENTER_REGION]
          if (!tree) return 'none'
          const leaf = focusLeafOf(tree, s.focusLeafId)
          const ref = leaf.tabs[leaf.active]
          if (!ref) return 'none'
          // 这一种自述进不了全屏(W5-c-3 起只剩「认不得的种类」)→ **结构化拒绝**,不静默。
          if (!canGoFull(ref)) return 'refused'
          set({
            full: {
              ref,
              from: { region: region ?? CENTER_REGION, leafId: leaf.id, index: leaf.active },
            },
          })
          return 'entered'
        },

        openInPanel: (path) => set({ panelPath: path }),
        closePanel: () => set({ panelPath: null }),

        reset: () =>
          set({
            ...factoryFurniture(),
            byWorkspace: {},
            focusLeafId: null,
            panelPath: null,
            dragging: false,
            full: null,
          }),
      }
    },
    {
      name: 'onething.workbench',
      /*
       * ── 版本账 ──────────────────────────────────────────────────────────
       * v1 = W1 的形(树按 Workspace 记,常驻那一格是 `chat:main`);
       * v2 = **W5-b 会话多开**:`chat` 这一种改名 `session`,`key` 从死的 `main`
       *      换成会话 id。存量档案里那一格由 `migrateChatToSession` 翻成
       *      `session:<seed>` —— 而 `seed` 此刻恒是保留键,因为「当前会话」
       *      **不跨启动持久化**(理由写在 expose 那一槽的 partialize 上:
       *      记一个可能已被删掉的 id,换来的是一个指向空气的标题);
       * v3 = **W6-a 单叶 + 预览退役**:中央区那棵树按阅读序折成一片叶(比例随
       *      split 节点一起丢掉),每一片叶身上那格 `preview` 抹掉。两件事一起
       *      走一遍,判词与幂等 / 引用恒等两条要求写在 `persist-migrate.ts` 上。
       */
      version: WORKBENCH_PERSIST_VERSION,
      migrate: migrateWorkbenchPersisted,
      storage: createJSONStorage(() => localStorage),
      /*
       * merge 是**同步**的、发生在 store 建出来那一刻,所以第一帧画的就是这个空间
       * 的布局(理由与 stage 的 merge 逐字相同)。
       *
       * **它只洗形状**(W7-p 裁定 1):此刻种类表**一定**是空的(不是「可能」——
       * `App` 的 import 闭包经过这只文件,而 `import './content/kinds'` 排在它
       * 后面),所以任何读种类表的清洗在这里跑等于「把全部标签当未知种类丢掉」。
       * 那一遍(未知剔除 + 常驻播种)整件挪到 `startWorkbench()` 的 `seed()`,
       * 它排在那句 import 之后;`sanitize` / 播种都幂等,一次就够。
       */
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<WorkbenchState>
        const merged: WorkbenchState = { ...current, ...saved }
        merged.byWorkspace = (merged.byWorkspace ?? {}) as WorkbenchState['byWorkspace']
        Object.assign(merged, spreadSpace(merged.byWorkspace, WORKBENCH_PER_SPACE))
        /*
         * **只洗形状,不问种类**(W7-p 裁定 1;病历整段写在 `normalizeRegionShapes`
         * 上)。这一刻种类表必定是空的 —— `App` 的 import 闭包经过这只文件,而
         * `import './content/kinds'` 排在它后面。用种类去筛的那两句(未知剔除 +
         * 常驻播种、隐藏表按种类过滤)因此挪到 `startWorkbench()` 的 `seed()` 里,
         * 它在 `main.tsx` 里排在那句 import 之后。
         */
        merged.regions = normalizeRegionShapes(merged.regions ?? {})
        merged.hidden = normalizeHiddenShape(merged.hidden ?? [])
        merged.pairRatios = normalizePairRatios(merged.regions, merged.pairRatios ?? {})
        merged.recentRoots = normalizeRecentRoots(merged.recentRoots)
        /*
         * **只洗形状,不问种类**(与上面几句同一条,C3):这一刻种类表必定是空的,
         * 拿 `isCompanionRef` 去筛会把整张账清空 —— 那正是 W7-p 裁定 1 治的病。
         */
        merged.sessionCompanions = normalizeCompanionLedger(merged.sessionCompanions)
        // 瞬态那几格永远从零开始(它们不落盘,但 merge 收到的 current 里有)。
        merged.focusLeafId = null
        merged.panelPath = null
        merged.dragging = false
        merged.full = null
        return merged
      },
      partialize: (s) => ({ byWorkspace: stashSpace(s, s.byWorkspace, WORKBENCH_PER_SPACE) }),
    },
  ),
)

/** 这片叶住在哪个区域。 */
const regionOfLeaf = regionOfLeafIn

/** 这个 refId 此刻在哪一格(区域 + 叶 + 叶内下标)。哪棵树都不在 = null。 */
function locateRefIn(
  regions: Record<string, PaneNode>,
  id: ContentRefId,
): PaneLocation | null {
  for (const [region, tree] of Object.entries(regions)) {
    const at = T.locateRef(tree, region as RegionId, id)
    if (at) return at
  }
  return null
}

/**
 * **树动过之后,全屏那一格还站得住吗**(W2)。站得住就交回空补丁(一格不写,
 * 引用恒等照旧);站不住就当场清零。
 *
 * 它套在**每一条会让内容离开树的路**上(关 / 藏 / 整区隐藏 / 摘掉),而不是让
 * 全屏层自己去发现「我要投影的那一格没了」——那时屏幕上已经是一块空白了。
 */
/**
 * **界面上有人拿着的每一格**:当前工作区与别的工作区账上的树、隐藏表、会话名下收着的,
 * 加上全屏那一格;复合标签摊开算。主进程那一侧的实例(网页)拿它对账:不在这里的就是没人要的。
 */
export function heldContentRefIds(s: WorkbenchState): Set<ContentRefId> {
  const held = new Set<ContentRefId>()
  const addFurniture = (f: Partial<Pick<WorkbenchFurniture, 'regions' | 'hidden' | 'sessionCompanions'>> | undefined): void => {
    if (!f) return
    for (const tree of Object.values(f.regions ?? {})) {
      for (const leaf of T.leavesOf(tree)) for (const tab of leaf.tabs) {
        held.add(refId(tab))
        for (const part of flattenContent(tab)) held.add(refId(part))
      }
    }
    for (const entry of f.hidden ?? []) held.add(refId(entry.ref))
    for (const id of stashedRefIds(f.sessionCompanions ?? {})) held.add(id)
  }
  addFurniture(s)
  // 眼前这个工作区的账上那一份是上一次写盘时的影子,真相是活状态(上面那一句),跳过它。
  const here = currentSpaceId()
  for (const [space, furniture] of Object.entries(s.byWorkspace ?? {})) if (space !== here) addFurniture(furniture)
  if (s.full) held.add(refId(s.full.ref))
  return held
}

/**
 * **这几格此刻还有人拿着吗**:任何区域的树、隐藏表、全屏那一格、任何会话名下收着的。
 * 谁都不拿着的才交给种类去清(`dispose`)。同一格只清一遍。
 */
function disposeUnheld(s: WorkbenchState, refs: readonly ContentRef[]): void {
  if (refs.length === 0) return
  const held = heldContentRefIds(s)
  for (const ref of refs) {
    const id = refId(ref)
    if (held.has(id)) continue
    held.add(id)
    contentKindOf(ref.kind)?.dispose?.(ref)
  }
}

function fullPatch(
  s: Pick<WorkbenchState, 'full'>,
  regions: Record<string, PaneNode>,
): { full?: null } {
  return fullStillStands(s.full, regions) ? {} : { full: null }
}

/**
 * 剪一遍每棵树:空叶剪掉、空区域整格删掉,中央区**永远留一棵**(设计 §1.3)。
 *
 * 它与 `normalizeRegions` 的分工是一句话:**这只不问种类表**。搬家 / 摘掉 / 整区
 * 隐藏这三条路只动结构,而 `sanitize` 要读种类注册表 —— 在还没 `import
 * './content/kinds'` 的宿主(用例)里,那一遍会把每一格都当未知种类剔掉。
 * 洗存量档案是入口那一次的事(merge / seed),不是每一次动作的事。
 */
function pruneRegions(regions: Record<string, PaneNode>): Record<string, PaneNode> {
  const out: Record<string, PaneNode> = {}
  for (const [region, tree] of Object.entries(regions)) {
    const pruned = T.prune(tree)
    if (pruned) out[region] = pruned
  }
  if (!out[CENTER_REGION]) out[CENTER_REGION] = T.makeLeaf(nextLeafId())
  return out
}

/**
 * **`from` 住在这片叶的某一格复合标签里时,把那一格重新拼出来**(W6-a)。
 *
 * 答 `null` = 「它不在任何一格复合标签里」,调用方照旧走普通那条 `tree.replaceRef`。
 * 拼不出来(`composeContent` 说这两格并不了)也答 `null` —— 那时什么都不做
 * 比拆掉一格标签更诚实。
 *
 * 一个种类名都不出现:摊开与重拼两句都是**种类自述**(`partsOfContent` /
 * `composeContent`)。
 */
function composedReplacement(
  tree: PaneNode,
  leafId: string,
  from: ContentRef,
  to: ContentRef,
): PaneNode | null {
  const leaf = T.findLeaf(tree, leafId)
  if (!leaf) return null
  for (const tab of leaf.tabs) {
    const parts = partsOfContent(tab)
    if (!parts || parts.length < 2) continue
    const at = parts.findIndex((part) => sameRef(part, from))
    if (at < 0) continue
    const next = [...parts]
    next[at] = to
    const made = composeContent(next[0], next[1])
    if (!made) return null
    return T.replaceRef(tree, leafId, tab, made)
  }
  return null
}

/** 把一个 refId 从**一棵**树里摘掉(不剪枝 —— 剪不剪由调用方决定)。 */
function removeRefFrom(tree: PaneNode, id: ContentRefId): PaneNode {
  let cleaned = tree
  for (const leaf of T.leavesOf(tree)) {
    const at = leaf.tabs.findIndex((tab) => refId(tab) === id)
    if (at >= 0) cleaned = T.removeTab(cleaned, leaf.id, at)
  }
  return cleaned
}

/** 把一个 refId 从**每一棵**树里摘掉,然后剪一遍。 */
function withoutRef(
  regions: Record<string, PaneNode>,
  id: ContentRefId,
): Record<string, PaneNode> {
  const next: Record<string, PaneNode> = {}
  for (const [region, tree] of Object.entries(regions)) {
    next[region] = removeRefFrom(tree, id)
  }
  return pruneRegions(next)
}

/**
 * 播种 + 洗一遍。**由 `main.tsx` 在 `import './content/kinds'` 之后调一次**
 * (理由见文件头:模块作用域里去够种类表是一条现成的 import 环)。幂等。
 */
export function startWorkbench(): void {
  useWorkbenchStore.getState().seed()
}
