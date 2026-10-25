import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronsUp, Info, RotateCcw } from '../components/icons'
import { ButtonBase } from '../ui/ButtonBase'
import { IconButton } from '../ui/IconButton'
import { Splitter } from '../ui/Splitter'
import { useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { useExposeStore } from '../expose/store'
import {
  dirsQuery,
  flattenTree,
  isUnder,
  renameCollidesHere,
  renamedPathOf,
  renameMutation,
  revealMutation,
  useDirStates,
  useFileDetail,
  useFilesSource,
} from '../data/files-source'
import type { FileFailure } from '../data/files-source'
import { useFileOpenMode } from '../data/file-open-mode'
import {
  DEFAULT_SPLIT_RATIOS,
  FILES_SPLIT_ID,
  SPLIT_MAX,
  SPLIT_MIN,
  useSplitPrefs,
  useSplitRatio,
} from '../data/split-prefs'
import { FileActionsMenu } from './FileActionsMenu'
import { FileDetailPopover } from './FileDetailPopover'
import { FocusScope } from '../focus/FocusScope'
import { activateScopeAfterCommit } from '../focus/after-commit'
import { focusTree } from '../focus/registry'
import { anchorBeside } from './file-floats'
import type { BesideAnchor } from './file-floats'
import { NoWorkdirNotice } from './files/NoWorkdirNotice'
import { RootCrumbs } from './files/RootCrumbs'
import { TreeEntryRow, depthVar } from './files/TreeEntryRow'
import { useContentDrag } from '../workbench/useContentDrag'
import { dirRef } from './kinds/dir-ref'
import type { EntryRow } from './files/TreeEntryRow'
import { useRowWindow } from './files/useRowWindow'
import { FileViewer } from './viewer/FileViewer'
import { closeFileEverywhere, fileRef, openFileInCurrentTarget } from './viewer/open-target'
import { openStateOf, useWorkbenchStore } from '../workbench/store'
import { leavesOf } from '../workbench/tree'
import { refId } from '../workbench/kinds'
import { SoloLeafStrip } from '../workbench/LeafStrip'
import s from './FilesPanel.module.css'

/**
 * 文件树 = 一块**普通的 Dock 内容**(id 'files'),所以它能上舞台 / 变浮窗 / 钉到边,
 * 三种形态里长得一模一样 —— 这正是 renderContent 那张表存在的理由。
 *
 * ── 形状(08-31 claude design 定稿 + 查看器 F1 的面板内分栏)────────────────
 * 头(面包屑 + 全部收起 + 重新读取)/ 告知条(只在没绑工作目录时)/ **身:两列**
 * (常驻的窗口化树 | 0fr⇄1fr 长出来的查看区)/ 底(一句用法提示)+ 两层浮起来的
 * 东西(行菜单 / 详情浮层)。
 *
 * ── 这块面自己剩下什么(09-02 批 9d 拆分之后)──────────────────────────────
 * 它是**编排**:取数、把三形行摊到窗口里、把两层浮层的落点接上、判分栏开不开。
 * 四件有自己名字的东西已经各自出文件,一件都不该再回来:
 *   · `files/useRowWindow`   量视口 + 跟卷轴(窗口化的那一半量测,与文件无关)
 *   · `files/RootCrumbs`     头上那一排路径(纯投影)
 *   · `files/NoWorkdirNotice` 告知条 + 绑定行(它有自己的四态与一口后端写)
 *   · `files/TreeEntryRow`   树上一行(含 ⌘I/⌘↵ 那条面域局部键的落点)
 * 浮层的**落点**在 `content/file-floats`(9b 立件,与查看器共用一份锚点算式)。
 *
 * ── 分栏:树是**常驻**的,不是被替换的(F1 §0 铁律 3)────────────────────────
 * 从前那层「预览」是 `position:absolute; inset:0` —— 它**盖住**整棵树:回来时
 * 滚动位置还在,但那一屏里你什么都干不了(点不到第二个文件,只能先关掉)。
 * F1 换成两列:单击一个文件 = 右列长出来,再单击别的文件 = **就地换内容**,
 * 树的展开态 / 滚动位 / 选中行一动不动。Esc 收起右列回全树。
 *
 * 结构上兑现这条铁律的只有一件事:那棵树的 DOM 位置**恒定** —— 它永远是
 * `.split` 的第一个孩子,查看区在它旁边出现或消失。所以「开一个文件 / 换一个
 * 文件 / 关掉查看器」三下都不会让 React 重挂树上任何一行(有三条断言钉着),
 * 而且 `.split` 里**不许再插任何包裹层**:`gate:files` 那一步问的是
 * `[data-testid="files-tree"] + [data-testid="file-viewer"]` 这条**相邻兄弟**。
 *
 * 「打开方式」那七档里,**「面板内」指的就是这条分栏**。F2 把另外六档也接上了
 * (查看器成了一块普通的瓦),所以这条分栏现在只在 `panel` 档长出来 ——
 * 一份内容只该有一个落点,两处同时画就是重影。档→落点的翻译只有一份,
 * 在 data/file-open-mode.ts 的 placementOfFileOpenMode。
 *
 * 定稿相对上一版(989dd3b6)的六处改判,每一处各自的理由:
 *
 * ① **类型标识拆成二形**。语言画**品牌色字标**(TS / PY / LUA / SH / MD /『{ }』),
 *    说不出语言的画 lucide 图标 —— 判据与两张表都在 `data/file-icons.ts`。
 *    理由:lucide 没有语言 logo,一屏里全是同一张「带尖括号的纸」,扫的时候
 *    读不出是哪一门。画法在 `content/FileGlyph`(查看器檐上那枚徽是第二个消费方)。
 *
 * ② **「打开」与「选中」分离**。选中 = 底色(此刻手指头点在哪一行),打开 = 行尾
 *    一颗 accent 圆点(这个文件的内容正开着)。它们是两件事:你可以选中 A 而开着 B。
 *
 * ③ **行尾 ⋯ / 右键出菜单**。09-01 起它升格为**动作单产地**:一个文件的全部动作
 *    (打开 / 打开方式七档 / 编辑 / 详情 / 复制路径 / 在 Finder 显示)都在这一张表里,
 *    而且与查看区右键弹的是**同一件组件**(content/FileActionsMenu)。
 *
 * ④ **详情从 Dialog 改成附属浮层**(ui/Popover)。理由是语义:详情是「瞄一眼」,
 *    不是「答一道题」——Dialog 压一层遮罩,把树整个盖住,而回来时滚动位置已经变了。
 *    浮层不遮树、点别处即散、Esc 关;焦点照 Menu 的手圈禁,但**不谎称 modal**。
 *    它 09-01 搬去了 content/FileDetailPopover —— 查看区右键也要弹它,一件东西
 *    两个宿主各画一遍必然分叉。入口是 ⌘I 与菜单里那一行(**双击那条路已删**)。
 *
 * ⑤ **窗口化渲染**。只画可视窗 + 上下各 8 行,前后各垫一块空撑子 —— 卷轴长度与
 *    「全画出来」逐像素相同。行高恒定 27 是它的前提,所以骨架 / 空 / 失败三种注行
 *    与条目行**同高**(那不是审美对齐,那是算式的前提)。算术在 `rowWindow`(纯
 *    函数),量测在 `files/useRowWindow`。
 *
 * ⑥ **三种「还没有内容」各说各的**:懒展开画两条骨架短横(不是「正在读取…」四个字
 *    ——那四个字在一屏树里读起来像一行文件名)、空目录画一行斜体、读失败画一句
 *    danger 小字 + 一颗「重试」(只重拉出错那一层,不是整棵树重来)。
 *
 * ══ 表一 · 生命周期 ═══════════════════════════════════════════════════════
 * | 事件            | 这块面做什么                                             |
 * |-----------------|----------------------------------------------------------|
 * | 挂载            | 订阅两个 store(files / viewer)+ 一格会话 id;`setRoot(cwd)`|
 * |                 | 幂等地把根交下去(判据在 `useSessionCwd`,不在这里)。       |
 * | 换会话          | `cwd` 变 → 同一条 `setRoot`;**选中态归零靠的不是它** ——     |
 * |                 | 选中是视图状态,换根之后那条路径自然不在树上了。            |
 * | **换宿主**      | 面板内 / 浮窗 / 舞台 / 钉边 —— 这块面在四种落点里**长得一样**,|
 * |                 | 因为它整块被 `renderContent('files')` 原样交出去。真正跟着换 |
 * |                 | 的只有两件:①`useRowWindow` 的 ResizeObserver 量到新高度(换 |
 * |                 | 宿主 = 一次真的尺寸变化,那条 `onScroll` 里的补量正是为「观察 |
 * |                 | 者还没回调而用户已经在卷」的那一帧留的);②两格浮层锚点归零   |
 * |                 | (它们贴的是**屏幕坐标**,换了宿主原来那一点不再指向任何东西)。|
 * |                 | 查看器自己的换宿主由 `viewer/` 那一面管,不在这块表里。       |
 * | 开 / 换 / 关文件 | **零重挂**:树的 DOM 位置恒定,`key` 是 `row.path`。三条断言  |
 * |                 | 钉着(files-panel.test「树不卸载」那一组)。                 |
 * | 卸载            | **一条监听都不摘了**(R2:Esc 与 ⌘I 都成了作用域声明)。      |
 * |                 | 无计时器、无模块级副作用 → 不需要 HMR dispose。              |
 * | 目录变了        | 只有会说「变了」的那一套后端(新后端)才有:屏上那几层由      |
 * |                 | `useDirStates` 订着,变了那一层后台重读、旧行留在屏上(S4-d)。 |
 * | 改名(S4-d)    | 只有会改名的那一套才走得到(菜单里那一项由 `canRenameFiles`  |
 * |                 | 判)。那一行原地换成输入框(`renaming` 记是哪一行,视图状态,  |
 * |                 | 与 `selected` 同住);↵ 落定 = 那一行当场换名(乐观)、选中跟着 |
 * |                 | 新路径走,没成弹一条并翻回;Esc 收回。窗口化把那一行卸掉再画回 |
 * |                 | 来时,输入框从原名重开。                                    |
 *
 * ══ 表二 · UI 生命状态 ════════════════════════════════════════════════════
 * 「还没有内容」在这块面里有**六个不同的产地**,从前各说各的,这里收成一张表:
 * | 档              | 谁在说              | 画成什么                                |
 * |-----------------|---------------------|-----------------------------------------|
 * | 根还没定        | rootStatus idle/load| 头上一句「正在定」(RootCrumbs 第一档)   |
 * | 根定不下来      | rootStatus error    | 头上一句「定不下来」+ **底注**一句后端原话|
 * | 没绑工作目录    | rootOrigin 'home'   | 告知条(NoWorkdirNotice)——它带着一个可做 |
 * |                 |                     | 的动作,所以不是一句躺在底部的灰字。      |
 * | 某一层还在读    | 行 kind 'skeleton'  | 两条骨架短横(**只第一条报 status**:两条 |
 * |                 |                     | 合起来才是一句话)                        |
 * | 某一层是空的    | 行 note 'empty'     | 一行斜体灰,占一格**正常行高**            |
 * | 某一层读失败    | 行 note denied/     | 一句 danger 小字 + 后端原话 + 一颗「重试」|
 * |                 | missing/failed      | (只重拉那一层)                          |
 * | **超量**        | rows.length 很大    | 窗口化:只画可视窗 ± 8 行,前后两块空撑子 |
 * |                 |                     | 把卷轴撑成整表那么长(`useRowWindow`)。   |
 * 三档失败共用一张 `NOTE_LABELS`,**每一档一句不同的话** —— 不拿一句「读不到」
 * 糊三种原因(没权限 / 不存在 / 别的)。
 *
 * ══ 表三 · UI 交互状态 ════════════════════════════════════════════════════
 * | 落点          | rest      | hover      | focus | active/pending | disabled     |
 * |---------------|-----------|------------|-------|----------------|--------------|
 * | 面包屑祖先段  | text-2    | 换底       | 全局环| —              | —            |
 * | 面包屑尾段/…  | 不是钮    | —          | —     | —              | —            |
 * | 全部收起      | IconButton| st-hover   | 全局环| st-active      | 没展开的层时 |
 * | 重新读取      | IconButton| st-hover   | 全局环| st-active +    | 根没 ready 时|
 * |               |           |            |       | 图标转一圈     |              |
 * | 树行 / 行尾 ⋯ | 见 `files/TreeEntryRow` 的表三(选中 / 打开 / 隐藏三格另算)   |
 * | 注行「重试」  | ButtonBase| 下划线     | 全局环| —              | —            |
 * | 分隔杆        | 见 `ui/Splitter`;**只在分栏真长出来时才在**(不可调的        |
 * |               | separator 进 Tab 序是纯噪音,APG)。                            |
 * | 告知条 / 绑定 | 见 `files/NoWorkdirNotice` 的表三(pending 的唯一产地在那儿)  |
 * 这块面自己**没有 pending 档**:它发起的每一件异步事(展开 / 重拉 / reveal /
 * 绑目录)的忙态都长在**发起它的那个控件**旁边(律③),不在面板级的一颗布尔上。
 *
 * ── 键盘:两条键都是**声明**(09-03 R2)──────────────────────────────────
 * ⌘I / ⌘↵ 唤详情、Esc 收起查看区 —— 从前前者长在行自己的 keydown 上、后者是
 * 面板根上一条 addEventListener;R2 之后这块面是响应链上的一格 `region`:
 * 键表在 `focus/scopes.ts` 的 `FOCUS_SCOPES.files.keys`、落点是下面交给
 * `<FocusScope>` 的 `keyHandlers` 与 `onEscape`,**答 true 才算接住**。
 * 「作用在哪一行」由这块面自己记账(见 `onCurrent`),不去读 activeElement。
 * ──────────────────────────────────────────────────────────────────────────
 */

/** 注行的两档失败 + 一档非失败,各一句人话。 */
const NOTE_LABELS: Record<'empty' | FileFailure, MessageKey> = {
  empty: 'files.dirEmpty',
  denied: 'files.dirDenied',
  missing: 'files.dirMissing',
  failed: 'files.dirFailed',
}

/**
 * **一块以某个目录为根的文件面板**(W6-a:`root` 从「全应用一格」变成一格 prop)。
 *
 * 它是 `dir:<绝对路径>` 那一种内容的身子(`content/kinds/dir.tsx`
 * 只是它的登记)。**不复制第二份**:面包屑 / 全部收起 / 重新读取 / 行菜单 /
 * 打开点列 / 分栏查看器全部原样,变的只有「根是谁说了算」这一句 —— 从前是
 * `useFilesSource.root`(全应用一份,跟着活跃会话走),现在是这一格 prop。
 */
export function FilesPanel({ root }: { root: string }) {
  const t = useT()
  /*
   * 环境会话(W5-b):告知条那一行「给这条会话绑一个工作目录」打的是它。
   * W6-a 之前这里还读一格 `useSessionCwd()` —— 那是「根跟着会话走」时代的入参,
   * 而根现在是 prop(判词在组件头)。
   */
  const sessionId = useExposeStore((st) => st.envSessionId)
  /*
   * **会话那一棵的根**(`useFilesSource.root`)在这里只剩一个用处:判断
   * 「这一块面画的是不是会话自己那个目录」。它是那条告知条(没绑工作目录)
   * 的在场判据 —— 那句话说的是**这条会话**的事,只该在会话那一棵上说一次,
   * 而不是屏幕上每一个目录面板各说一遍。
   */
  const sessionRoot = useFilesSource((st) => st.root)
  const rootOrigin = useFilesSource((st) => st.rootOrigin)
  const expanded = useFilesSource((st) => st.expanded)
  /*
   * 目录内容住在 `dirsQuery` 那一族里(7d)。**键面由屏幕给定** —— 根 + 此刻展着的
   * 那几支,一个不多:没展开的目录一格都不订(也就不会为它们建格)。
   *
   * W6-a:展开态是一张按**绝对路径**记的平表,两块面各读各的前缀 —— 于是
   * 「同时开着两个目录」不必给它分家,而「另一棵展开了什么」也到不了这一棵。
   */
  const dirPaths = useMemo(
    () => [root, ...Object.keys(expanded).filter((path) => isUnder(path, root))],
    [root, expanded],
  )
  const dirs = useDirStates(dirPaths)
  const detail = useFileDetail()
  const toggleDir = useFilesSource((st) => st.toggleDir)
  const collapseAll = useFilesSource((st) => st.collapseAll)
  const retryDir = useFilesSource((st) => st.retryDir)
  const refresh = useFilesSource((st) => st.refresh)
  const openDetail = useFilesSource((st) => st.openDetail)
  const closeDetail = useFilesSource((st) => st.closeDetail)

  /*
   * 查看器住**另一个 store**(data/viewer-source)。面板从它这里只取两件事:
   * 「此刻开着的是哪个文件」(树上那颗打开点要知道)与那两口开 / 关。
   * 文件内容一个字节都不经过这里 —— 那正是两个 store 分家的意思。
   */
  /*
   * W1:这条分栏此刻在看哪个文件,由**拼贴台**说(`panelPath`)。它是那一格
   * 「不进树」的落点(设计 §2.1 明写保留:面板内仍是 FilesPanel 自己的分栏)。
   * 从前它读的是「全应用那一份查看器手上是哪个文件」—— 查看器多实例之后
   * 那句话不成立了:同时可能有五份,而这条分栏问的是**它自己**这一份。
   */
  const panelPath = useWorkbenchStore((st) => st.panelPath)
  /*
   * 树行那颗点的**三态**(实心 = 显示中,空心 = 隐藏,无 = 没开,设计 §2.3)。
   * 判据整件是纯函数 `openStateOf` —— 渲染层不自己判一次,而这块面订的正是
   * 那三格事实(树 / 隐藏表 / 分栏路径),所以任一格变了这一列点当场跟着翻。
   */
  const regions = useWorkbenchStore((st) => st.regions)
  const hiddenTabs = useWorkbenchStore((st) => st.hidden)
  const restoreHidden = useWorkbenchStore((st) => st.restoreHidden)
  const openStateOfPath = useCallback(
    (path: string) => openStateOf({ regions, hidden: hiddenTabs, panelPath }, fileRef(path)),
    [regions, hiddenTabs, panelPath],
  )
  /*
   * 「打开一个文件」的编排在 content/viewer/open-target 那一处(读它 + 按当下
   * 这一档摆好落点),三个入口共用 —— 面板这里只是调用方,不判落点。
   */
  const openFile = openFileInCurrentTarget
  const closeViewer = useCallback(() => {
    if (panelPath) closeFileEverywhere(panelPath)
  }, [panelPath])
  /**
   * 当下这一档打开方式。面板只用它判**一件事**:这条分栏画不画查看器
   * (`panel` 档才画;别的六档查看器住在舞台 / 浮窗 / 钉栏里,那时这条分栏
   * 收起来 —— 一份内容只该有一个落点,两处同时画就是重影)。
   */
  const openMode = useFileOpenMode((st) => st.mode)
  /**
   * 这一份的**打开点三态**要不要在这块面里说 —— 分栏那一份只属于**装着它的
   * 那一棵**(W6-a):同时开着两个目录时,`panelPath` 那一格全应用一份的路径
   * 只在它真的落在这棵树底下时才是这块面的事。
   */
  const panelPathHere = panelPath !== null && isUnder(panelPath, root) ? panelPath : null
  /*
   * 「这个文件正开着」的判据:**正在读的那条压过已经画出来的那条**。
   * 点下去的一瞬间打开点就跟着走(手感),而内容要等读回来 —— 两者不同步是
   * 事实,不是缺陷:檐上那格读数正是为了说出这件事。
   */
  const openPath = panelPathHere
  const viewerOpen = openPath !== null
  /** 这条分栏此刻长不长出来。**落点是 `panel` 才算**(理由见上面 openMode)。 */
  const splitOpen = viewerOpen && openMode === 'panel'

  /**
   * 选中 = **视图状态**,所以它住在这里而不是 store 里:换一块面它就该归零,
   * 而 store 里那份「树展开到哪儿」是要活过面板开合的(树不卸载铁律)。
   */
  const [selected, setSelected] = useState<string | null>(null)
  /*
   * 两层浮层**开在哪一点**走 `content/file-floats`(9b 立件,与查看器共用)。
   * 这里只多留一格:菜单开在**哪一行**上 —— 那是这块面自己的事(锚点件管坐标,
   * 不管坐标底下站着谁),而菜单收起时两者必须一起清。
   */
  /*
   * ── 行菜单开在面板**旁边**,不压列表(09-24 用户:「不要挡着文件 list」)────────
   * 从前菜单锚在行的下方 / 光标处,一开就盖住底下十几行 —— 上一单把「打开方式」
   * 折进二级菜单只是把它变矮,没有让开列表。今天的锚是一块**合成矩形**:横向取
   * 面板的两条边、纵向取那一行(`anchorBeside`),`right-start` 落在面板右缘之外、
   * 顶缘与行对齐;面板贴着窗口右边放不下就翻到左缘之外(判词在 `ui/float`)。
   * ⋯ 钮与右键交的是同一只行矩 getter,所以两条路一个落点 —— 右键不再锚光标:
   * 那一下点在列表上,菜单就还在列表上。详情弹层同一块锚,理由相同。
   */
  const [menuAnchor, setMenuAnchor] = useState<BesideAnchor | null>(null)
  const [detailAnchor, setDetailAnchor] = useState<BesideAnchor | null>(null)
  const [menuRow, setMenuRow] = useState<EntryRow | null>(null)
  /** 此刻在改名的那一行(视图状态,与 `selected` 同住;S4-d)。 */
  const [renaming, setRenaming] = useState<string | null>(null)
  /** 「重新读取」按了几次 —— 那枚图标每按一次多转一圈(单调递增,见下面的注)。 */
  const [spins, setSpins] = useState(0)

  /*
   * 分栏比例(09-01 报障:「file open 之后,没办法调整宽度」)。
   * 记忆住 `data/split-prefs`(照 file-open-mode 那份偏好 store 的先例:
   * zustand + persist + 钳制的 merge)。这里只读一个数,拖动那段一帧都不经过
   * React —— 杆把实时值直接写进下面那个 CSS 变量(见 ui/Splitter 的「跟手定律」)。
   */
  const splitRef = useRef<HTMLDivElement>(null)
  const splitRatio = useSplitRatio(FILES_SPLIT_ID)
  const setSplitRatio = useSplitPrefs((st) => st.setRatio)

  /**
   * Esc = 收起查看区回全树。**一句声明,不再是一个监听**(09-03 R2)。
   *
   * 从前它挂在面板根元素上、用 `addEventListener`(理由是「一个 div 不是控件,
   * 给它挂 JSX 的 onKeyDown 会被 jsx-a11y 抓」)。R2 之后这块面是响应链上的一格
   * `region`,认不认这一下 Esc 是 `<FocusScope onEscape>` 的返回值:**答 true =
   * 这一下归我**,由那唯一的派发器代劳 `preventDefault` 并停止往外问。
   *
   * 两条护栏一个字没改:① 行菜单 / 详情浮层开着时**不接**(它们在树上是这块面
   * 的孩子,由深到浅本来就先问到它们 —— 这一句是那条结构的复述,不是第二套判据);
   * ② 查看器没开就不接,让这一下继续往外传(外壳还有它自己的退层链)。
   */
  const panelRef = useRef<HTMLDivElement>(null)
  const onEscape = useCallback(() => {
    if (menuAnchor || detail) return false
    // 查看器不在这条分栏里(摆去了舞台 / 浮窗 / 钉栏)时**不接**:那一下 Esc
    // 属于摆着它的那一层,不属于这块面。
    if (!splitOpen) return false
    closeViewer()
    return true
  }, [menuAnchor, detail, splitOpen, closeViewer])

  /*
   * **根不再跟着会话走**(W6-a):它是这一格内容的身份(`dir:<路径>`),
   * 由 prop 给定。从前这里有一发 `setRoot(cwd)` —— 那是「全应用一棵树」时代的
   * 接线,而「会话的工作目录是哪儿」这件事现在由**目录那块启动瓦**问一次
   * (`content/files-launcher.tsx`),问完开一格 `dir:<那个目录>`。
   *
   * 剩下的那半件仍旧要做:**把根那一层拉回来**。从前它顺带在 `setRoot` 里
   * (那一句末尾的 `dirsQuery.get(root).ensure()`);现在由这块面自己发 ——
   * `ensure` 是幂等的(拉过就不再拉),所以同一个目录开两块面只会问一次后端。
   */
  useEffect(() => {
    void dirsQuery.get(root).ensure()
  }, [root])

  const rows = useMemo(() => flattenTree(root, dirs, expanded), [root, dirs, expanded])
  /* 窗口化:量视口 + 跟卷轴那一半在 `files/useRowWindow`,算术在 `rowWindow`。 */
  const { bodyRef, onScroll, shown, padTop, padBottom } = useRowWindow(rows)

  /*
   * 两条「开浮层」都收**来源**往下递(一次指针事件 / 一块元素矩),自己一格
   * 坐标都不算:锚点算式只有一处产地(`content/file-floats`)。批 9d 的真机
   * 前后对照量出过这条 —— 行上先算一遍、这里再算一遍,浮层就多隔了一条缝。
   */
  /**
   * **树行拖拽**(W3 裁定 6 的第一条来源)。
   *
   * 「拖的是哪一行」这件事按下时才知道,而 `useContentDrag` 的 `ref()` 是无参的
   * (它不认识文件树)—— 所以按下时先记一格路径,起拖时读它。判词与
   * `workbench/useTabDrag` 那一格逐字同型。
   *
   * **目录拖出去的是 `dir:<path>`**(设计 §3.1 第一行的括号):一个目录
   * 摆进区域里,要的是「以它为根的一棵文件树」,不是一份内容。这一句是这块面
   * 的知识,不是拖拽的知识,所以它写在这里。
   */
  const dragRow = useRef<EntryRow | null>(null)
  const startRowDrag = useContentDrag({
    ref: () => {
      const row = dragRow.current
      if (!row) return null
      return row.type === 'directory' ? dirRef(row.path) : fileRef(row.path)
    },
  })

  const openMenuFor = useCallback((row: EntryRow, rowRect: () => DOMRect | null) => {
    setSelected(row.path)
    setMenuRow(row)
    setMenuAnchor(anchorBeside(() => panelRef.current, rowRect))
  }, [])

  /** 关菜单 = 锚与「开在哪一行」一起清:留下任何一半都是一张半开的菜单。 */
  const dismissMenu = useCallback(() => {
    setMenuRow(null)
    setMenuAnchor(null)
  }, [])

  /*
   * ── 改名(S4-d)──────────────────────────────────────────────────────────
   * 从菜单开:菜单一关,响应链会把焦点结构性地还给开菜单之前那一格(树行或 ⋯),那一拍在输入框自己取焦点
   * 之后 —— 所以这里「开的人点名」,`activateScopeAfterCommit('files')` 排在归还之后,落点的第一档就是那只
   * 输入框(`restingTarget`)。判词与会话行改名同一条(`expose/components/SessionRename.tsx` 的病历)。
   * 落定 / 收回之后同一句再说一次:输入框没了,焦点落回选中的那一行(新名字那一行)。
   */
  const startRename = useCallback((row: EntryRow) => {
    setSelected(row.path)
    setRenaming(row.path)
    activateScopeAfterCommit('files', { reason: 'open' })
  }, [])

  const commitRename = useCallback((row: EntryRow, draft: string) => {
    setRenaming(null)
    activateScopeAfterCommit('files', { reason: 'open' })
    const name = draft.trim()
    // 空的、没变的都不发:前者后端答 INVALID_NAME(而人只是按了一下回车),后者什么都不该发生。
    if (!name || name === row.name) return
    // 手上那一层已经有这个名字(多半撞名):选中留在原来那一行,别跳到同名的另一行上去。
    if (renameCollidesHere({ path: row.path, name })) {
      void renameMutation.run({ path: row.path, name })
      return
    }
    setSelected(renamedPathOf(row.path, name))
    void renameMutation.run({ path: row.path, name }).then((renamed) => {
      // 没成:那一行已经翻回原名,选中也回去。
      if (renamed === undefined) setSelected((at) => (at === renamedPathOf(row.path, name) ? row.path : at))
    })
  }, [])

  const cancelRename = useCallback(() => {
    setRenaming(null)
    activateScopeAfterCommit('files', { reason: 'open' })
  }, [])

  const openDetailFor = useCallback(
    (row: { path: string; name: string; type: 'file' | 'directory' }, anchor: BesideAnchor) => {
      setSelected(row.path)
      setDetailAnchor(anchor)
      void openDetail({ path: row.path, name: row.name, type: row.type })
    },
    [openDetail],
  )

  /*
   * 「这条会话没绑工作目录」那条告知条(W6-a 收窄了它的在场判据):它说的是
   * **这条会话**的事,而且带着一个可做的动作 —— 所以只在**会话自己那一棵**
   * 上说一次。用户自己打开的另外几个目录与那句话无关。
   */
  const noWorkdir = rootOrigin === 'home' && sessionRoot === root

  /*
   * ── ⌘I / ⌘↵ 作用在**哪一行**(09-03 R2)────────────────────────────────
   * 从前这两条键长在行自己的 `onKeyDown` 上,所以「哪一行」= 那一行拿着 DOM 焦点。
   * R2 把它们迁进作用域声明(`FOCUS_SCOPES.files.keys`),落点成了这块面的
   * `keyHandlers.detail` —— 于是必须在这一层回答同一个问题,而且**不许去读
   * `document.activeElement`**(那正是设计 §7「谁都不许」的第三条)。
   *
   * 答法是逐行记账:行拿到焦点时把自己报上来,失去时销号(下面 `onCurrent`)。
   * 设计说的是「读面板自己的选择状态(list-selection / roving 的当前项)」——
   * 文件树今天没有那两只原语中的任何一只,而它的行**是真的可聚焦**
   * (Tab 走得进去),所以「当前项」按定义就是拿到焦点的那一行;逐行 onFocus
   * 记的正是它,不是一次全局 activeElement 查询。留账在交卷报里。
   *
   * `selected`(点击落的那格底色)**没有被合并进来**:今天键盘 Tab 过一行不上
   * 底色,合并等于给这块面加一种可感知的新态,那是拍板件。
   *
   * 一行都没拿焦点时 `detail` **交不出处理器** —— `routeKey` 当没命中处理,
   * 这一下 ⌘I 原样落到全局命令表去,与从前「焦点不在任何一行上时行监听根本
   * 收不到这一下」逐字同义。
   */
  /*
   * ── ↵ 开文件之后把焦点送进查看器(§11 拍点 1 的另一半)────────────────────
   * 送不了的那一刻是**常态**而不是错误:`openFile` 先摆落点、再异步读内容,
   * 查看器要到下一次提交才挂上来,所以按下 ↵ 的那一帧树上根本没有 `viewer`
   * 那一格。于是这里立一个旗、由下面那条 effect 在「查看器真的到位」之后兑现,
   * **兑现成功才把旗放下**。
   *
   * 用 `activateScope('viewer')` 而不是去猜某一份实例:查看器可能在这条分栏里,
   * 也可能被摆去了舞台 / 浮窗 / 四条边(「打开方式」七档)—— 一块文件树不该
   * 知道那件事,树自己在可交互的那几份里挑(见 `FocusTree.activateScope`)。
   */
  const wantViewer = useRef(false)
  /**
   * 「用键盘开了第几次」。**它是这条 effect 的触发器**,不是一个读数 ——
   * 少了它,「↵ 开的正是此刻已经开着的那个文件」当场失灵:那一下 `openPath` 与
   * `viewerOpen` 都没变,依赖表一格不动,effect 根本不跑,焦点留在树上。
   * (真机门场景 10 的第二条读数逮到的就是这一形。)
   */
  const [openTick, setOpenTick] = useState(0)
  useEffect(() => {
    if (!wantViewer.current) return
    if (focusTree.activateScope('viewer', { reason: 'open' })) wantViewer.current = false
  }, [openTick, viewerOpen, openPath])

  const [current, setCurrent] = useState<{ row: EntryRow; el: HTMLElement } | null>(null)
  const onCurrent = useCallback((row: EntryRow, el: HTMLElement | null) => {
    setCurrent((at) => {
      if (el) return { row, el }
      // 销号只认自己那一行:两行之间移焦点时,新那一行先报到、旧那一行才销号。
      return at && at.row.path === row.path ? null : at
    })
  }, [])

  const filesKeys = {
    'files.detail': current
      ? () =>
          openDetailFor(
            current.row,
            // 与行菜单同一块锚:面板旁边、顶缘对齐这一行。
            anchorBeside(
              () => panelRef.current,
              () => (current.el.isConnected ? current.el.getBoundingClientRect() : null),
            ),
          )
      : undefined,
  }

  /**
   * **被召唤时焦点落在哪**(W7-c 裁定 6,结清 W7-p 的留账「目录面板召唤后焦点
   * 不进去」)。
   *
   * 病历:这块面从前不声明 `restingTarget`,落点就是作用域的根 —— 而根是一格
   * `tabIndex={-1}` 的 `div`,焦点确实进得去,但**进去之后一个键都不响**:树的
   * 方向键长在行上(那些行是真 `<button>`),⌘I / ⌘↵ 那两条局部键要一格选中的行。
   * 用户看到的就是「面开出来了,键盘还在别处」。
   *
   * 今天落在**选中的那一行**,没有选中就落**第一行**,连一行都没有(空目录 /
   * 还在读)才退回根 —— 那时根确实是唯一能接住焦点的地方(不变量 I1:焦点永远
   * 不落在「没有东西」上)。
   *
   * 取件口是行自己那格 `data-file-path`(门与用例用的同一格,判词写在 `TreeEntryRow`
   * 上:文案会跟着语言变,路径不会)。查在 `bodyRef` 的子树里,所以两块目录面板
   * 同时开着时各找各的。
   */
  const restingTarget = useCallback(() => {
    const body = bodyRef.current
    if (!body) return panelRef.current
    const hit
      = body.querySelector('[data-files-rename]')
        ?? body.querySelector('[data-file-selected="true"]')
        ?? body.querySelector('[data-file-path]')
    return hit instanceof HTMLElement ? hit : panelRef.current
  }, [bodyRef, panelRef])

  return (
    <FocusScope
      scope="files"
      rootRef={panelRef}
      restingTarget={restingTarget}
      onEscape={onEscape}
      commands={filesKeys}
    >
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.panel} data-testid="files-panel">
          <div className={s.head} data-panel-head="">
            {/*
             * `data-testid="files-root"` 留在原地不动 —— **它是 DOM 把手,不是种类名**:
             * 09-09 那一种内容从 `files-root` 改名 `dir`(K2b-1),而这一格字符串是
             * 单测与三条真机门(`gate-files` / `gate-workspace` / `gate-layout`)取件用的
             * 名字,与「这一种叫什么」不是同一件事。改它 = 无缘无故动三个脚本的取件口,
             * 换不来任何一致性。**但取件口从 textContent 换成了
             * `data-root`**:面包屑的中段现在会折成 `…`(深路径下平铺一排会把整条头
             * 挤成一条滚轨),折过之后 textContent 就不再逐字等于那条路径了。
             * 屏幕上说的是「我在哪儿」(可折),`data-root` 说的是「那条路径本身」
             * (永不折)—— 门与单测问后者,那才是它们真正要问的事实。
             */}
            <nav
              className={s.crumbs}
              aria-label={t('files.breadcrumb')}
              data-testid="files-root"
              data-root={root ?? ''}
            >
              {/*
                面包屑回跳 = **把这一格 tab 换成那个祖先目录**(W6-a)。从前它调
                `files-source.navigateRoot`(全应用那一棵换根);目录面板按目录
                多开之后,「我要看上一层」说的是**这一块面**,而这块面的身份就是
                它的根 —— 所以回跳是一次原位换 ref(叶与下标不动,标签跟着改名)。
                根永远是解析好的绝对路径,所以这里不再有「正在定 / 定不下来」两档。
              */}
              <RootCrumbs
                root={root}
                status="ready"
                t={t}
                onJump={(at) => retargetFilesRoot(root, at)}
              />
            </nav>
            {/*
             * 头上这两颗从 `Button iconOnly` 迁成 `ui/IconButton`(09-01 立法:图标钮
             * 必须消费图标钮那件库件)。`size="md"` 与 `--btn-sm` 同为 28,字形同为
             * 14 —— **几何逐像素相同**;两处规范修正逐条记在批报告里:①多了 `:active`
             * (按住比悬停深一档 —— Button.iconOnly 从来没有这一格);②悬停多一条
             * `ui/Tooltip`(库件的硬规矩:只有「旁边就写着同一句话」才关得掉,这两颗
             * 旁边什么都没写)。
             */}
            <IconButton
              icon={ChevronsUp}
              size="md"
              label={t('files.collapseAll')}
              // **这一棵**展开了几支(W6-a:别的目录面板展着的与这颗钮无关)。
              disabled={dirPaths.length <= 1}
              onClick={() => collapseAll(root)}
            />
            {/*
             * 「重新读取」按下去转一圈。**是一次过渡,不是一段循环动画**:它说的是
             * 「你刚才那一下到了」,不是「我在忙」(忙由树上那两条骨架说)。所以角度
             * 单调递增(每按一次 +360),靠 .headSpin 上那条 transform 过渡走完 ——
             * 一个 @keyframes 都不用加(全仓关键帧只在 styles/motion.css 里长)。
             * 圈数走一格无单位自定义属性(与 `--depth` / `--files-split` 同一手):
             * 转的**只有那枚字形**,不是整颗钮 —— 钮连同它的悬停底一起转是另一种动效。
             */}
            <IconButton
              icon={RotateCcw}
              size="md"
              className={s.headSpin}
              style={{ '--files-spin': spins } as CSSProperties}
              label={t('files.refresh')}
              onClick={() => {
                setSpins((n) => n + 1)
                void refresh(root)
              }}
            />
          </div>

          {noWorkdir && <NoWorkdirNotice sessionId={sessionId} t={t} />}

          {/*
           * 身 = 两列。树**永远是第一个孩子**,查看区在它旁边出现或消失 ——
           * 这一条就是「树常驻」铁律在 DOM 上的全部实现:树的位置不随查看器的开合
           * 变动,于是 React 没有任何理由重挂它(零重挂的三条断言钉的正是这件事)。
           * 列宽由 CSS 按 data-viewer 翻(0fr ⇄ 1fr),不在 JS 里算像素。
           * **这里不许再插一层包裹**:门那一步问的是树与查看器的相邻兄弟关系。
           */}
          <div
            className={s.split}
            ref={splitRef}
            data-viewer={splitOpen ? 'open' : 'closed'}
            /* 比例进一个**无单位数**的自定义属性,列宽由样式表按它算
             * (`calc(var(--files-split) * 1%)`)—— 组件里不算像素,拖拽期间
             * 杆改的也正是这一格。 */
            style={{ '--files-split': `${splitRatio}` } as CSSProperties}
          >
          <div
            className={s.body}
            ref={bodyRef}
            id="files-tree-column"
            aria-label={t('files.treeLabel')}
            data-testid="files-tree"
            onScroll={onScroll}
          >
            {/* 窗口前后的两块空撑子:它们不是内容,只是让卷轴与「全画出来」一样长。 */}
            {padTop > 0 && <div style={{ height: padTop }} aria-hidden="true" />}
            {shown.map((row) =>
              row.kind === 'skeleton' ? (
                <div
                  key={row.id}
                  className={s.skelRow}
                  style={depthVar(row.depth)}
                  /* 两条短横合起来才是一句话「这一层还在读」,所以只让第一条报出来。 */
                  role={row.bar === 1 ? 'status' : undefined}
                  aria-label={row.bar === 1 ? t('files.dirLoading') : undefined}
                >
                  <span
                    className={row.bar === 1 ? `${s.skelBar} ${s.skelBar1}` : `${s.skelBar} ${s.skelBar2}`}
                    aria-hidden="true"
                  />
                </div>
              ) : row.kind === 'note' ? (
                <div key={row.id} className={s.note} style={depthVar(row.depth)}>
                  <span className={row.note === 'empty' ? s.noteEmpty : s.noteFail}>
                    {t(NOTE_LABELS[row.note])}
                  </span>
                  {row.error && <span className={s.noteDetail}>{row.error}</span>}
                  {row.note !== 'empty' && (
                    <ButtonBase className={s.noteRetry} onClick={() => void retryDir(row.dir)}>
                      {t('files.retry')}
                    </ButtonBase>
                  )}
                </div>
              ) : (
                <TreeEntryRow
                  key={row.path}
                  row={row}
                  t={t}
                  selected={selected === row.path}
                  openState={openStateOfPath(row.path)}
                  onRestore={() => restoreHidden(refId(fileRef(row.path)))}
                  onActivate={(viaKeyboard) => {
                    setSelected(row.path)
                    if (row.type === 'directory') {
                      void toggleDir(row.path)
                      return
                    }
                    // ↵ 才把焦点送进查看器(§11 拍点 1);鼠标那一下焦点留在树上。
                    wantViewer.current = viaKeyboard
                    if (viaKeyboard) setOpenTick((n) => n + 1)
                    /*
                     * **单击与 ↵ 走同一条路**(W6-a,设计 §3:预览 tab 整档退役)。
                     * `viaKeyboard` 从此只决定一件事 —— 焦点送不送进查看器,
                     * 也就是它本来的那一件(上面那两行)。
                     */
                    openFile(row.path)
                  }}
                  onCurrent={onCurrent}
                  onMenu={(origin) => openMenuFor(row, origin)}
                  renaming={
                    renaming === row.path
                      ? { onCommit: (draft) => commitRename(row, draft), onCancel: cancelRename }
                      : undefined
                  }
                  onDragPointerDown={(e) => {
                    dragRow.current = row
                    startRowDrag(e)
                  }}
                />
              ),
            )}
            {padBottom > 0 && <div style={{ height: padBottom }} aria-hidden="true" />}
          </div>

            {/*
             * 分隔杆。**只在分栏真长出来时才在**:一条调不动任何东西的杆进 Tab 序
             * 是纯噪音(APG:不可调的 separator 不该可聚焦)。
             */}
            {splitOpen && (
              <Splitter
                containerRef={splitRef}
                value={splitRatio}
                min={SPLIT_MIN}
                max={SPLIT_MAX}
                defaultValue={DEFAULT_SPLIT_RATIOS[FILES_SPLIT_ID]}
                label={t('files.splitLabel')}
                controls="files-tree-column"
                liveVar="--files-split"
                testId="files-splitter"
                onCommit={(next) => setSplitRatio(FILES_SPLIT_ID, next)}
              />
            )}
            {/*
              * reveal 走 `revealMutation`(7d)。**这一处不加二次闸**:查看器身上那颗
              * 「在 Finder 里显示」长在 content/viewer/HonestState 里,面板这边只是
              * 一条透传的回调 —— 闸要长在**发起它的那个控件**旁边(律③),
              * 隔着两层组件去猜它此刻的样子是把闸装错了地方。记档:那颗钮的
              * aria-busy 与二次闸属于 viewer/ 那一面,不在本批的可动面里。
              */}
            {splitOpen && openPath && (
              /*
               * 分栏里那一份查看器。**它也有一条檐**(W1-a 修批)——
               * 与中央叶单 tab 时**同一件**(`workbench/LeafStrip` 的 `SoloLeafStrip`:
               * 图标 + 文件名 + 未保存丸 + ✕,右端是这一型自己的工具条)。
               *
               * 修前这一档一条檐都没有:关一个文件只剩右键与 Esc,而「面板内」正是
               * 出厂缺省档 —— 多数用户第一眼看到的就是它。设计 §2.2 的规则是「一片叶
               * 只有一条檐」,而**面板内这一格也是一「格」**,所以它该有同一条,
               * 不是没有。
               *
               * ✕ 交给下面那口 `closeViewer`;「先问一句脏文件」由那条檐按种类问
               * (`ContentKind.beforeClose`),与中央叶逐字相同。**不画「隐藏」
               * 「分屏」** —— 那两件是树的动作,这一档不在树里。
               *
               * 它经 `strip` 交进查看器**盒子里面**,不是包在外面:上面那条相邻兄弟
               * (树 + 查看器)是 `gate:files` 的判据,插一层包裹会当场断掉它。
               */
              <FileViewer
                path={openPath}
                strip={
                  <SoloLeafStrip
                    contentRef={fileRef(openPath)}
                    onClose={closeViewer}
                    testId="viewer-strip"
                  />
                }
                onReveal={(path) => void revealMutation.run(path)}
              />
            )}
          </div>


          {/*
           * 底部提示条:一句**用法**(怎么打开一个文件、菜单在哪儿)。
           *
           * 09-01 自查走查改判:它从前「永远在」。分栏开着的时候它还占着 25px,
           * 而那 25px 是从正文里扣的 —— 而且这句话此刻已经没有用了:文件都开着了,
           * 说明用户早就知道怎么开。所以**分栏开着时不画,收起来就回来**。
           * 判据只有一条(splitOpen),不额外记「用户见过没有」那种状态 ——
           * 那会让同一块面在两台机器上长得不一样。
           */}
          {!splitOpen && (
          <p className={s.hint} data-panel-hint="">
            <Info className={s.hintIcon} strokeWidth={1.75} aria-hidden="true" />
            <span className={s.hintText}>{t('files.hint')}</span>
          </p>
          )}

          {/*
           * 行的右键 / ⋯ 菜单 —— **动作单产地**(09-01 裁定):这张表与查看区右键
           * 弹出来的是同一件组件,所以「一个文件能做什么」全仓只有一份定义。
           */}
          {menuRow && menuAnchor && (
            <FileActionsMenu
              target={{
                path: menuRow.path,
                name: menuRow.name,
                type: menuRow.type,
                expanded: menuRow.expanded,
              }}
              x={menuAnchor.at.x}
              y={menuAnchor.at.y}
              anchor={menuAnchor.get}
              anchorPlace="right-start"
              onClose={dismissMenu}
              // 从菜单里开详情:接过菜单那一块锚 —— 详情落在菜单刚才站的地方,同样不压列表。
              onDetail={() => openDetailFor(menuRow, menuAnchor)}
              onRename={() => startRename(menuRow)}
            />
          )}

          {detail && detailAnchor && (
            <FileDetailPopover
              detail={detail}
              x={detailAnchor.at.x}
              y={detailAnchor.at.y}
              anchor={detailAnchor.get}
              anchorPlace="right-start"
              onClose={() => {
                setDetailAnchor(null)
                closeDetail()
              }}
            />
          )}

        </div>
      )}
    </FocusScope>
  )
}

/**
 * **面包屑回跳:把这一格 tab 换成那个祖先目录**(W6-a)。
 *
 * 它是一次**动作**(事件处理器里的一下),不是要渲染的值 —— 所以走 `getState()`。
 * 找哪一格:整棵树上那一格 `dir:<from>`;找不到(这块面此刻不在任何一棵
 * 树上 —— 它是被别的宿主直接渲染的)就什么都不做。
 *
 * 换的是 ref 而不是「关一格再开一格」:后者会把叶剪掉重建,整块面连同兄弟一起
 * 重挂(判词在 `tree.replaceRef` 上,与会话换 id 逐字同一条)。
 */
export function retargetFilesRoot(from: string, to: string): void {
  if (!to || to === from) return
  const store = useWorkbenchStore.getState()
  const fromRef = dirRef(from)
  const id = refId(fromRef)
  for (const tree of Object.values(store.regions)) {
    for (const leaf of leavesOf(tree)) {
      if (!leaf.tabs.some((tab) => refId(tab) === id)) continue
      store.replaceRef(leaf.id, fromRef, dirRef(to))
      store.rememberRoot(to)
      return
    }
  }
}
