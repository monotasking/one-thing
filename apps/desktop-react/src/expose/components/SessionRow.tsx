import { memo } from 'react'
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  ShieldCheck,
  TriangleAlert,
  MessageSquare,
  SquareCheck,
  Users,
  Zap,
  type LucideIcon,
} from '../../components/icons'
import { IconButton } from '../../ui/IconButton'
import { OpenDot } from '../../ui/OpenDot'
import { StatusDot } from '../../ui/StatusDot'
import { providerIconOf } from '../../providers/provider-icons'
import { PendingTitle } from '../../ui/PendingTitle'
import { Tooltip } from '../../ui/Tooltip'
import type { TFn } from '../../i18n'
import type { SessionPresence } from '../../data/session-status'
import { rowKindOf, type RowGlyph } from '../row-kinds'
import type { SessionKind } from '../types'
import { Highlight } from './Highlight'
import { SessionRename } from './SessionRename'
import s from './SessionRow.module.css'

/*
 * ── 病历:卡片时代那一记 47.9ms(09-03 probe-hotspots)────────────────────
 * 进一条会话 = `enterSession` 写 `currentSessionId`,列表按窄 selector 订着它,
 * 于是那一格必然翻面 —— 该翻的只有「原来那一行」与「新的那一行」两条,可当时
 * 400 张卡跟着整棵重造,dev profile 里 `SessionCard` total **47.9ms**,是那次
 * 提交里 `/src/` 组件的头一名(比整条消息树的 `MessageRow2` 还重)。
 *
 * 治法两半,缺一不可,原样承继到这一行上:
 *  ① 这只组件是 `memo` 的;
 *  ② **每一格 prop 都稳得住** —— 全是原始值(id / 标题 / 形态 / 时间串 / 布尔),
 *    回调都**入参带 id**,于是调用方能用 `useCallback([])` 把它们钉成常量。
 *    就地闭包 `() => onEnter(row.id)` 每渲染一次换一个身份,memo 当场作废;
 *    少了那一步 memo 是**净负担**(每次都比一遍 props 再照样重渲)。
 * 时间串也在父层算好了递进来:同一屏里两行不该因为渲染差了几毫秒而落进不同的日子。
 *
 * ── 09-04 续:memo 挡得住重渲染,挡不住**第一次**挂载 ──────────────────────
 * 上面那两条治的是「翻一格状态,400 行别跟着重造」。冷开是另一件事:那 400 行
 * 一条也没有,得**全画一遍**,memo 一格都省不掉,于是「一行值多少」直接乘 400。
 * 门量到冷开那一段主线程任务 71–74ms(长帧线 50ms)、端到端 109–113ms
 * (预算 100ms),于是这只组件按「每行少一格」清了四笔:
 *  ① 悬停动作钮 `tip={false}` —— 一行少一只 `ui/Tooltip`(说明见下面那处);
 *  ② `useT()` 拿掉,`t` 由父层递进来 —— 它是一次 zustand 订阅,400 行就是
 *    400 个订阅者挂进同一个 Set,而整棵树的语言只有一份(父层订一次就够);
 *  ③ `scrollIntoView` 那条 effect 上移到 `SessionTree`,按 `activeId` 一条 ——
 *    400 条 effect 里恒有 399 条是「我不是活动行,什么都不做」;
 *  ④ 没有搜索词时不进 `Highlight` 那一层(它此刻画出来的与裸文本逐字相同)。
 * `t` 是 `useT()` 的 `useMemo` 产物、身份随 locale 才变,所以它与那几只回调
 * 一样是**稳得住的 prop**,memo 照旧成立。
 *
 * ── 09-13 侧栏对齐律 §8 把第 ① 笔翻回来了(A5)────────────────────────────
 * 下面第 ① 笔「形态字形只在有字形的行上画」在 09-13 被用户第三次画线裁定推翻:
 * 一格 16px 图标列**每一行都有**,列的中心落在红灯中心那条线上,于是整块面
 * 只有**一条文字线**(38)。普通聊天不再是「空列」也不再是「无列」——
 * 它画一枚淡灰的对话气泡,那是「这一行是什么」的最弱一档。
 * 那 20px 标题因此还了回去,换来的是「一条竖线穿过整块面」——
 * 用户原话:「所有元素从这个位置开始」。
 * 代价量过而且还得起:`gate:sessions` ② 在 240 档读到标题占行宽 **81.6%**
 * (下限 60%,09-12 报障时是 35%),400 行冷开 `gate:perf` 场景① 54ms
 * (预算 100,对照组 56ms,两档都是零 ≥50ms 长帧)。
 *
 * ── 09-12 方向 A 续:这一行的三笔减法(正本 §3.1)──────────────────────────
 * 用户 09-12 真机报「标题只剩一点」:240px 的架子里标题的净宽只有 **83px(35%)**。
 * 那 157px 是这么花掉的 —— 页边距 16 + `scrollbar-gutter: stable both-edges`
 * 两侧各 10 + **空的形态列 16** + **定宽时间 56** + 行内边距 / 间距 32。
 * 三笔都落在这只组件上,而且三笔都不是「把字变小」:
 *  ① **形态字形只在有字形的行上画**(**09-13 被 §8 对齐律翻回来,见上一段**:
 *    每一行都有 16px 图标列,普通聊天画淡灰气泡);
 *  ② **时间列与项目签只在总览形(≥760)出现**。侧栏形里它们让位给标题 ——
 *    「这条会话什么时候动的」在一张按时间分节的列表里已经由节头说了;
 *  ③ **悬停动作只剩一颗 ⋯**(拍板 3)。眼睛与图钉退役成菜单里的两行,
 *    右键与 ⋯ 弹**同一张表**(09-01「动作单产地 = 右键上下文菜单」)。
 *
 * ── W5-b:右键上下文菜单;09-12:⋯ 与它是同一张表 ─────────────────────────
 * W1 时这里记着一格留账:「本批没有那张表(重命名 / 删除 / 移到项目在 React 壳
 * 都还没有产地),挂一个弹空菜单的右键比不挂更糟」。会话多开把它填上了第一批
 * 真动作,09-12 又把 Quick Look 折了进去。这一行只负责把「哪一条 + 在哪儿」
 * 交出去,菜单由面板那一层弹 —— 一屏至多一张菜单,长在行上就是 400 份。
 */

/**
 * 形态字形 → 图标。`RowGlyph` 的产地是 `expose/row-kinds.ts` 的 `ROW_KIND_SPECS`
 * (能力自述),这里是**渲染层读表**的那一半:加一种形态 = 那张表加一行 +
 * 这里加一格图标,行的结构、键盘、`rowIds` 一个字不动(设计 §6 演练第二条)。
 *
 * ── 09-13 A5:`none` 进表(对齐律 §8 第 2 条)──────────────────────────────
 * 从前 `none`(普通聊天)不在这张表里、整格不画,于是屏幕上有两条文字线
 * (有图标的行 38、普通聊天 14)。§8 定稿:**每一行都有那一格**,所以 `none`
 * 也要有一枚自己的图标。
 *
 * 画的是 `MessageSquare`(单气泡)而**不是** Sessions 那块瓦的 `MessagesSquare`
 * (双气泡):后者在这块面里已经是**协作范围**那一格的图标(`expose/scopes.ts`
 * 的 `collab`),拿它去画一条普通聊天会让同一枚形在同一块面里说两件事;而
 * 「单气泡 = 就是一条聊天」是这套词汇早就定下的判词(`components/icons.ts`
 * 那一行注释、`scopes.ts` 的 `loose` 那一格)。两枚是同一族,不是第二种机制。
 *
 * 颜色不在这张表里:`none` 那一档是「这一行是什么」的**最弱**一档(它是这块面
 * 的缺省形态,不携带任何额外信息),所以它比房间 / 代理淡一档(`--text-4`);
 * 那一句写在 CSS 里、按 `data-row-glyph` 的值选中 —— 渲染层照旧不出现
 * `glyph === 'none'` 这种分支。
 *
 * `initial`(人 ⇄ agent 私聊)仍旧不在表里:它画的是**名字首字**那枚合成头像,
 * 不是图标(这也正是这一层给的是「画哪一档」而不是一个图标组件的理由)。
 */
const GLYPH_ICON: Partial<Record<RowGlyph, LucideIcon>> = {
  none: MessageSquare,
  room: Users,
  swap: ArrowLeftRight,
  work: SquareCheck,
  agent: Zap,
}

function firstChar(title: string): string {
  // 按码点取而不是 `slice(0, 1)`:emoji / 汉字扩展区是代理对,切一半会画出乱码。
  return Array.from(title.trim())[0] ?? '·'
}

/**
 * 会话行那一格服务商图标。**根必须是 `<div>`** —— 行里第一个 `<span>` 是完整标题
 * (`gate-data` 按 `querySelector('span')` 读),`ProviderGlyph` 的根是 span,
 * 放在标题前会把它顶掉。这里只取同一份官方资源,用 mask 上色(与设置一致)。
 */
function ProviderMark({ providerId, label }: { providerId: string; label: string | null }) {
  const icon = providerIconOf(providerId)
  if (!icon) {
    return <div className={s.providerInitial} data-provider-icon={providerId} aria-hidden="true">{label === null ? null : firstChar(label)}</div>
  }
  return (
    <div
      className={s.providerMark}
      data-provider-icon={providerId}
      aria-hidden="true"
      style={{ '--provider-icon': `url("${icon}")` } as unknown as CSSProperties}
    />
  )
}

interface Props {
  /** 行的动作身份:点它 / 拖它作用在这一格上(合并项 = 那一格两格标签的 refId)。 */
  id: string
  /**
   * **这一行代表的那条会话**(合并项 = 左格)。菜单 / 改名 / 悬停预取都落在这条上,
   * `data-session-id` 也写它 —— 合并项不是一条会话,拿它的 refId 去预取会查无此人。
   * 缺席 = 与 `id` 同一条(普通行)。
   */
  sessionId?: string
  title: string
  /**
   * **合并项的两个名字左右分开**(2026-11-18 用户:「合并 item 要一个 item 左右分开」)。
   * 给了它就替代单行标题:`A | B` 各占一半;`title` 仍是读屏 / 改名 / Tooltip 用的
   * 完整一句话。缺席 = 普通一行。
   */
  splitTitle?: { readonly left: string; readonly right: string; readonly leftPending?: boolean; readonly rightPending?: boolean }
  kind: SessionKind
  /** 项目名(已由 `projectNameOf` 归一);`null` = 无项目。 */
  projectName: string | null
  /** 这一条最后用的服务商（行首图标；项目行不传）。 */
  providerId?: string | null
  /** 合并项右半那一条的服务商（左半用行首那一枚）。 */
  splitRightProvider?: string | null
  /** 相对时间的成品句子(父层一次算好,见文件头病历)。 */
  /** 当前搜索词。空串 = 没在搜,`Highlight` 原样返回一片文本(零 `<mark>`)。 */
  query: string
  depth: 0 | 1
  /**
   * `aria-level` —— **由模型给**(`list-model.ListSessionRow.level`),不是这里
   * 拿 `depth + 1` 现算的。09-04 节头成了树的第一级,会话整体下沉一级:
   * 那一格 +1 若留在这只组件里,「树深几层」就有了两个产地。
   */
  level: number
  expandable: boolean
  expanded: boolean
  /** 当前会话(`aria-selected`,accent 晕)= **焦点那片会话叶在看的那条**。 */
  current: boolean
  /**
   * **这一条此刻开着没有**(W5-b 裁定 7:一套判据两处消费)。
   *   `'shown'`  开在某片叶里并显示中 —— 实心点;
   *   `'hidden'` 打开着但被藏起来了 —— 空心点,点它请回来;
   *   `null`     没开 —— 不画。
   *
   * 判据整件是纯函数 `workbench/store.openStateOf`,与文件树行那颗点**同一句话**;
   * 画法整件是库件 `ui/OpenDot`,与那颗点**同一件**。
   *
   * 它与 `current` 是两件事:`current` 说的是「输入框此刻对着谁」(至多一条),
   * 这一格说的是「它在不在屏幕上摆着」(可以有好几条)。
   */
  openState: 'shown' | 'hidden' | null
  /** 键盘活动行(`aria-activedescendant` 指着的那一条,柔光环)。 */
  active: boolean
  /**
   * **这一行的动作菜单此刻开着**(09-12 ③ 交互状态表)。菜单开着时 ⋯ 保持显形
   * —— 否则鼠标一移进菜单、行就不再 `:hover`,那颗刚被点开的钮当场消失,
   * 屏幕上剩一张不知道从哪儿弹出来的菜单。
   */
  menuOpen: boolean
  /**
   * **这一行此刻在原地改名**(A2)。标题那一格换成一只输入框(`SessionRename`)。
   *
   * 它是一格布尔而不是一格草稿:草稿住在那只输入框自己身上(它随这一格翻回
   * false 一起卸载)。判据的产地是 store 的 `renamingId`,树那一层比一次
   * (`row.id === renamingId`)—— 与 `menuOpen` 逐字同一手:一屏至多一格为真,
   * 所以递进来的是一个已经比过的布尔,不是那个 id(递 id 就是让 400 行各比一遍)。
   */
  renaming: boolean
  /** 「全部」范围才显项目签(设计 §1.1);侧栏形再由容器查询整格降掉。 */
  showProject: boolean
  /** 父层那一只 `useT()`(身份随 locale 才变)。见文件头病历第 ② 笔。 */
  t: TFn
  onEnter: (sessionId: string) => void
  onToggleRoom: (sessionId: string) => void
  /**
   * **按住这一行 = 拖它**(W3 裁定 6 / 7)。**入参带 id**,与旁边几只回调同一条
   * 纪律(文件头病历:就地闭包每渲染换一个身份,memo 当场作废)。
   *
   * 拖成什么、落到哪儿由树那一层说了算。这一行只递事件,行本身一个字都不动
   * (树 / 面常驻铁律)。
   */
  onDragPointerDown: (sessionId: string, e: ReactPointerEvent<HTMLElement>) => void
  /** 点空心那颗点 = 把这一份请回它藏起来时那个位置。 */
  onRestore: (sessionId: string) => void
  /**
   * 「这一条的动作表,在这儿弹」。**右键与 ⋯ 走同一口**(09-01 动作单产地):
   * 右键递光标坐标,⋯ 递那颗钮的左下角 —— 两者都是**点锚**(不跟滚),
   * 所以这一格的形状是一个点而不是一个活矩形。
   *
   * 不给 = 这一行没有动作表(新列表里项目那一行:它的动作在项目视图里,样例页上它没有 ⋯ 也不接右键)。
   */
  onMenu?: (sessionId: string, point: { x: number; y: number }) => void
  /** ↵ 落定一次改名(入参带 id,与旁边几只同一条纪律)。 */
  onRenameCommit: (sessionId: string, newName: string) => void
  /** Esc / 失焦 —— 收回成一行字。这一口不带 id:一屏至多一格在改名。 */
  onRenameCancel: () => void
  /*
   * ── 新会话列表(S4-b 笔 5)加的几格,全是可选;不给时这一行与从前逐字相同 ──────────────
   * 新列表的行由种类说「它是什么」(聊天 / 编程 / 项目 / 置顶的编程会话),不经旧的 `SessionKind` 表,
   * 所以行首字形由调用方直接递;另有项目那一行的亮点、常显的时间与悬停提示。
   */
  /**
   * 行首字形(盖过 `kind` 查表那一枚)。`faint` = 最弱那一档(与普通聊天的气泡同一档灰),`strong` = 深一档
   * (项目、置顶);`label` 给了就念出来(项目那一枚说「项目」),不给就只是装饰。
   */
  mark?: { readonly icon: LucideIcon; readonly tone: 'faint' | 'strong'; readonly label?: string }
  /** 标题后面那颗状态点(项目那一行:有线程要你处理 / 失败了)。`null` / 不给 = 不画。 */
  light?: { readonly tone: 'warn' | 'bad'; readonly label: string } | null
  /** 时间在窄的侧栏形里也画(2026-12-06:编码模式按项目分组,节头不说时间,行上要给扫视一格)。 */
  time?: string
  timeShown?: boolean
  /**
   * **这一条此刻在干什么**(2026-10-26):在跑 = 匀速光弧;等你批准 / 等你回答 = 一枚徽章,
   * 而且**标题换成那句话**。缺席 = 安静。
   *
   * 它占的是**常驻的 16px 一格**(`.presence`),所以有没有它、是哪种,行的宽高与
   * 标题的截断点都不动 —— 那是这一单的基本要求。
   */
  presence?: SessionPresence | null
  /**
   * **指针进来 / 出去**(2026-10-26,悬停预览卡)。行只把「我这一条的矩形」递出去,
   * 要不要弹、弹多久、弹在哪儿,是列表那一层的语法。
   */
  onHoverStart?: (rect: DOMRect) => void
  onHoverEnd?: () => void
  /** 标题用淡一档的墨(还没起标题的占位)。 */
  titleFaint?: boolean
  titlePending?: boolean
  /**
   * 悬停提示(10-25 方案一:项目那一行写它的完整工作目录 —— 项目不进目录组,目录不占地方)。只给少数几行用:
   * 一行一只 `ui/Tooltip` 是冷开预算否决过的(见下面标题那一格的判词),项目行屈指可数。
   */
  tip?: string
}

function SessionRowView({
  id,
  sessionId: sessionIdProp,
  title,
  splitTitle,
  kind,
  projectName,
  providerId,
  splitRightProvider,
  query,
  depth,
  level,
  expandable,
  expanded,
  current,
  openState,
  active,
  menuOpen,
  renaming,
  showProject,
  time,
  timeShown = false,
  t,
  onEnter,
  onToggleRoom,
  onDragPointerDown,
  onRestore,
  onMenu,
  onRenameCommit,
  onRenameCancel,
  mark,
  light,
  presence,
  onHoverStart,
  onHoverEnd,
  titleFaint,
  titlePending = false,
  tip,
}: Props) {
  // 「键盘走到视口外的行时把它带回来」那条 effect 在 `SessionTree` 上,按
  // `activeId` 一条(文件头病历第 ③ 笔)—— 它本来就只关心**一行**,长在行上
  // 意味着 400 份同样的判断,而屏幕上活动行只有一条。
  //
  // 新列表递了 `mark` 就用它(`faint` 那一档借普通聊天那一档的名字 `none`,CSS 照旧按它调淡;`strong` 记成
  // `mark`,与房间 / 代理同一档墨),否则照旧按 `kind` 查表。
  /*
   * **「等你」时标题换成那句话**(2026-10-26 用户:「请求权限的时候,或者说需要用户回答某些问题,
   * 他应该把 title 换为这个信息」)。在跑的时候标题照旧是会话名 —— 那件事不需要挤掉名字。
   * 会话名没有丢:悬停提示与 preview 里都还在。
   */
  const sessionId = sessionIdProp ?? id
  /*
   * 中止不上行(2026-11-28 用户:「aborted 也不要」):`presenceOf` 仍把中止折成
   * `{ kind: 'aborted' }`(preview 那份文字要用),但行上**没有记号**,等于安静。
   */
  const shown = presence && presence.kind !== 'aborted' ? presence : null
  const glyph = mark ? (mark.tone === 'faint' ? 'none' : 'mark') : rowKindOf(kind).glyph
  const GlyphIcon = mark ? mark.icon : GLYPH_ICON[glyph as RowGlyph]
  const stop = (e: ReactMouseEvent) => e.stopPropagation()

  const row = (
    /*
     * 行是 `<div role="treeitem">` **而不是 `<button>`**(设计 §3.1):树的项由
     * 容器接键,不各占一个 Tab 位 —— 469 条会话就是 469 个 Tab 位,那是「键盘可达」
     * 的反面。所以裸钮三类判在这里不适用(它压根不是 button),而点击语义由
     * `role="treeitem"` 自己承担。
     */
    /* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus --
     * 两条都为 **APG 的 activedescendant 形**让路(设计 §3.1,不是抄近路):
     *  · `click-events-have-key-events` —— 键盘等价物不在这一行上:↵ / Space / ←→
     *    由树容器接(事件委托,见 ExposeView),给每一行再挂一份 onKeyDown 就是
     *    第二个产地,那正是响应链立法要消掉的东西;
     *  · `interactive-supports-focus` —— 树的项**故意不可聚焦**:焦点停在
     *    `role="tree"` 那一个 Tab 位上,由 `aria-activedescendant` 指人。
     *    469 条会话不该是 469 个 Tab 位;规则不认识 activedescendant 这一形。 */
    <div
      role="treeitem"
      id={`expose-row-${id}`}
      className={s.row}
      data-testid={`session-row-${sessionId}`}
      data-session-id={sessionId}
      data-row-id={id}
      data-depth={depth}
      data-active={active ? 'true' : undefined}
      /* 键盘位的环:载体自述,配方在 styles/global.css(判据就是上面那一格 data-active)。 */
      data-focus-ring="active"
      data-menu-open={menuOpen ? 'true' : undefined}
      data-title-faint={titleFaint ? '' : undefined}
      data-actions={onMenu ? '' : undefined}
      aria-level={level}
      aria-selected={current}
      aria-expanded={expandable ? expanded : undefined}
      onClick={() => onEnter(id)}
      onPointerDown={(e) => onDragPointerDown(id, e)}
      onPointerEnter={(e) => {
        /*
         * 行只报「指针进了我这条」；**薄膜落点归列表那一层**（`SidebarTree` 的
         * `handlePointerOver`）。这里从前也写一遍膜，两个产地各自算 offsetTop，
         * 指针跨行时就会从上一行滑到新行 —— 用户报的「阴影从 1 移到 3」就是它。
         */
        onHoverStart?.(e.currentTarget.getBoundingClientRect())
      }}
      onPointerLeave={() => onHoverEnd?.()}
      onContextMenu={
        onMenu
          ? (e) => {
              e.preventDefault()
              // 点锚(光标坐标)——「点锚不跟滚」那一档,与文件树行的右键同一条裁定。
              onMenu(sessionId, { x: e.clientX, y: e.clientY })
            }
          : undefined
      }
    >
      {/*
       * 形态字形。**每一行都有这一格**(09-13 对齐律 §8 第 2 条;09-12 那一版是
       * 条件渲染,被用户第三次画线裁定推翻)—— 列宽 16 以红灯中心那条线为中心,
       * 所以整块面只有一条文字线。普通聊天画的是最弱那一档的淡灰气泡(见
       * `GLYPH_ICON` 的判词),不是一格空白:空列在 240px 里是白交的税,
       * 而一枚淡到几乎只是个记号的图标是「这一行是什么」的最低成本回答。
       *
       * `data-row-glyph` 的值就是那一档的名字(从前是空串)。两个用处,都是
       * **读表**而不是分支:CSS 按它给 `none` 调淡一档;门按 `[data-row-glyph]`
       * 量图标列的中心(属性选择器,带不带值都命中,取件口逐字未变)。
       *
       * 它是 `<div>` 而不是 `<span>`:契约「`[data-session-id]` 里**第一个
       * `<span>` 是完整标题**」由 gate-data 按 `querySelector('span')` 读,
       * 行首插一个 span 就会把它顶掉。
       */}
      {mark?.label ? (
        // 新列表里会念出来的那一枚(项目):它说的是这一行**是什么**,读屏要听得到。
        <div className={s.glyph} role="img" aria-label={mark.label} data-row-glyph={glyph}>
          <mark.icon className={s.glyphIcon} strokeWidth={1.75} aria-hidden="true" />
        </div>
      ) : providerId ? (
        <div className={s.glyph} aria-hidden="true" data-row-glyph={glyph}>
          <ProviderMark providerId={providerId} label={titlePending ? null : title} />
        </div>
      ) : (
        <div className={s.glyph} aria-hidden="true" data-row-glyph={glyph}>
          {GlyphIcon && <GlyphIcon className={s.glyphIcon} strokeWidth={1.75} />}
          {glyph === 'initial' && <div className={s.initial}>{titlePending ? null : firstChar(title)}</div>}
        </div>
      )}

      {/*
       * 第一个 span = 完整标题。`Highlight` 只在里面切片,不许把 span 切碎。
       * **没在搜的时候不进那一层**(文件头病历第 ④ 笔):`splitHighlight(text, '')`
       * 交出的就是 `[{text, hit:false}]` 一片,画出来与这里的裸文本逐字相同 ——
       * 差别只在冷开时白挂 400 只组件。一有词就照旧走 `Highlight`(切片、`<mark>`
       * 的产地仍然只有那一处)。
       *
       * **不挂 `ui/Tooltip` 报全名**(09-12 拍板,交卷报留账):400 行 400 只
       * Tooltip 是冷开预算否决过的(见文件头第 ① 笔的读数);全名靠 Quick Look
       * 与总览形那一档的宽度。native `title=` 更不行 —— 那是明令禁止的。
       */}
      {/*
       * ── A2:改名时这一格换成一只输入框 ─────────────────────────────────
       * **换而不是叠**:一行会话容不下「标题 + 一只框」两件弯腰件(律一),
       * 而原地编辑的语义本来就是「那段文字自己变成了输入框」(`ui/inline-edit`
       * 的文件头:休止态是一段文字,它自己就是入口)。
       *
       * 换掉的那一拍上面那条契约(「第一个 `<span>` 是完整标题」)在**这一行**
       * 上不成立 —— `ui/Field` 交出来的是 label + input,一个 span 都没有。
       * 这是有意的而且只影响正在改名的那一行:那一刻屏幕上的事实就是
       * 「这一行没有标题文本,它是一只输入框」,拿一个隐藏的 span 去骗读取方
       * 才是说谎。**这处写在 A2 的交卷报留账里**(gate-data 读的是第一行,
       * 而门里没有一处在改名态下读标题)。
       */}
      {renaming ? (
        <SessionRename
          sessionId={sessionId}
          title={titlePending || titleFaint ? '' : title}
          t={t}
          onCommit={onRenameCommit}
          onCancel={onRenameCancel}
        />
      ) : splitTitle ? (
        /*
         * **一个 item 左右分开**(2026-11-18)。两个名字各占一半,中间一道细线;
         * 整行仍然是一个 treeitem:点哪一半都是切整组。
         */
        <span className={s.splitTitle}>
          <span className={s.splitHalf}>
            <span className={s.splitText}>
              <PendingTitle pending={splitTitle.leftPending ?? false} pendingLabel={t('session.naming')}>
                {query ? <Highlight text={splitTitle.left} query={query} /> : splitTitle.left}
              </PendingTitle>
            </span>
          </span>
          <span className={s.splitHalf}>
            {splitRightProvider && (
              <ProviderMark providerId={splitRightProvider} label={splitTitle.rightPending ? null : splitTitle.right} />
            )}
            <span className={s.splitText}>
              <PendingTitle pending={splitTitle.rightPending ?? false} pendingLabel={t('session.naming')}>
                {query ? <Highlight text={splitTitle.right} query={query} /> : splitTitle.right}
              </PendingTitle>
            </span>
          </span>
        </span>
      ) : (
        <span className={s.title}>
          <PendingTitle pending={titlePending} pendingLabel={t('session.naming')}>
            {query ? <Highlight text={title} query={query} /> : title}
          </PendingTitle>
        </span>
      )}

      {expandable && (
        <IconButton
          icon={expanded ? ChevronDown : ChevronRight}
          size="xs"
          tip={false}
          tabIndex={-1}
          className={s.caret}
          label={t(expanded ? 'expose.collapseRoom' : 'expose.expandRoom', { name: title })}
          testId={`session-row-caret-${sessionId}`}
          onClick={(e) => {
            // 展开不是「进这条会话」:这一下必须在行的 onClick 之前截住。
            stop(e)
            onToggleRoom(id)
          }}
        />
      )}

      {/*
       * **这一条开着没有**(W5-b 裁定 7)。它坐在标题之后、悬停动作之前 ——
       * 与文件树行那颗点同一个相对位置(名字右边、行尾动作左边),一套判据两处消费。
       * 没开时整格不在场:那一格 `margin-left` 是位置,没有点就不该占位。
       */}
      {openState !== null && (
        <span className={s.openDot}>
          <OpenDot
            state={openState}
            label={t('expose.openStateHidden')}
            testId={`session-row-open-${id}`}
            onRestore={() => onRestore(id)}
          />
        </span>
      )}

      {showProject && projectName && <span className={s.project}>{projectName}</span>}

      {/* 项目那一行的亮点(新列表):状态色只上点,不换底(验收第 1 轴)。坐在标题之后、时间之前(样例页)。 */}
      {light && <StatusDot tone={light.tone} size="sm" label={light.label} className={s.light} />}

      {time && <span className={s.time} data-shown={timeShown || undefined}>{time}</span>}

      {/*
        **这一条此刻在干什么**(2026-10-26):一格**常驻的** 16px。
        没有状态时它也是一个 16px 的空格 —— 所以状态出现 / 消失 / 换一种,**行的宽高与
        标题的截断点都不动**(这一单的基本要求:状态变、几何不变)。
        画法(2026-10-27 用户拍板;2026-11-28 去掉中止那一档):在跑 = 匀速光弧;
        等你批准 = 盾徽章;上一轮失败 = 叉徽章。**上一轮被中止什么都不画** ——
        用户 2026-11-28:「aborted 也不要」,中止常常是他自己按停的,不需要一个记号。
        有记号的三档都占同一格 16px,取消后仍是那一格空着,几何不变。
      */}
      <span className={s.presence} data-kind={shown?.kind} aria-hidden={shown ? undefined : true}>
        {shown?.kind === 'running' && <span className={s.comet} data-spin="" />}
        {shown?.kind === 'permission' && <ShieldCheck className={s.presenceIcon} strokeWidth={1.9} aria-hidden="true" />}
        {shown?.kind === 'failed' && <TriangleAlert className={s.presenceIcon} strokeWidth={2} aria-hidden="true" />}
      </span>

      {/*
       * 悬停动作:**一颗 ⋯,常驻 DOM、只动 opacity**(无位移原则,同旧卡那只
       * 眼睛的判例)。条件渲染会让它出现时挤一下别人,而这里连一像素的位移都不该有。
       * 显形的三个判据:行 `:hover`、**键盘活动行**(`[data-active]` —— 键盘的人
       * 也要看得见自己能按什么)、以及**它的菜单正开着**(`[data-menu-open]`)。
       *
       * 它排在时间 / 项目签**之后**是刻意的:动作层绝对定位并带 `z-index`,
       * DOM 顺序在后 + 层级在上 = 它稳稳画在那两格之上(09-12 报障「悬停的
       * 眼睛点不到」的病根正是反过来:`.time { opacity: 0 }` 让时间成了独立
       * 层叠上下文,而它的 DOM 顺序在动作之后 → 透明地盖在钮上面接鼠标)。
       *
       * `tabIndex={-1}`:它不进 Tab 序(树只有一个 Tab 位);键盘走的是
       * ⇧F10 / 菜单键 / 右键那条路。
       *
       * ── `tip={false}` 是**冷开预算**买的(09-04 gate:perf)────────────────
       * `IconButton` 缺省会把自己包进一只 `ui/Tooltip`,而那一只在**没悬停时**
       * 就已经是十来格 hook 加一次 `cloneElement`。它们全部在冷开那一段主线程
       * 任务里挂载 —— 实测那一段 71–74ms,越过 50ms 的长帧线。
       * 而这一颗尤其不该有提示:菜单本身就叫「更多操作」,悬停再弹一句同样的话
       * 是噪音,还会盖在紧挨着的下一行上(与文件树行那颗 ⋯ 逐字同一条判词)。
       * `label` 一个字没省,所以读屏念到的仍然是「更多操作」。
       */}
      {onMenu && (
        <div className={s.actions}>
          <IconButton
            icon={Ellipsis}
            size="xs"
            tip={false}
            tabIndex={-1}
            label={t('expose.rowMenu')}
            testId={`session-row-menu-${sessionId}`}
            onClick={(e) => {
              stop(e)
              const r = e.currentTarget.getBoundingClientRect()
              // 钮的左下角。点锚(不跟滚)—— 与右键那一口同一格形状,
              // 越出视口那一下由 `ui/float` 的 clamp 收回来。
              onMenu(sessionId, { x: Math.round(r.left), y: Math.round(r.bottom) })
            }}
          />
        </div>
      )}
    </div>
  )
  return tip ? <Tooltip content={tip}>{row}</Tooltip> : row
}

export const SessionRow = memo(SessionRowView)
