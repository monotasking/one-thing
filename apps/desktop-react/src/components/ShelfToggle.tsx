import { useCallback } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { PanelBottom, PanelLeft, PanelRight } from './icons'
import type { LucideIcon } from './icons'
import { currentMotionTier, LAND_MS } from './motion'
import { IconButton } from '../ui/IconButton'
import { useStageStore } from '../stage/store'
import { stageLauncherForShelf } from '../stage/launchers'
import { shelfPickerRef } from '../content/kinds/shelf-picker-ref'
import { edgeRegion } from '../workbench/regions'
import { useWorkbenchStore } from '../workbench/store'
import { useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { NavigateArrows } from '../workbench/NavigateArrows'
import type { ShelfSide } from '../stage/types'

/**
 * **架子的收 / 展钮**(2026-11-16)。
 *
 * 一条架子收起来之后只剩 12px 的细梁(`--shelf-rail`),那颗「收起」钮
 * 连同整条檐一起藏进了 `content-visibility: hidden` 的树身里。用户要的是:
 * 左架子收起来时那颗钮**搬到顶栏去**,而且看起来是「同一颗钮滑过去」——
 * 不是原地消失、在另一处重新出现。
 *
 * 于是左架子这颗钮在两种住处之间只有**一颗**:
 *  · 展开时住在架子自己的檐上(`EdgeShelf` 的 `PaneHostChrome.actions`);
 *  · 收起时住在顶栏(`TopBar` 的 `.lead`)。
 * 两处渲染的是同一个 `ShelfToggleButton`,身份靠 `data-shelf-toggle` 找。
 *
 * **右架子与下侧面板不同**(用户第二次点名):顶栏上那两颗**常驻**,面板开着
 * 也在;它们不搬家,所以不演飞行,状态靠 `aria-pressed` 说。面板自己檐上那颗钮
 * 也留着 —— 用户原话「这个出现是可以的」。
 *
 * ── 飞行的那一段在 `toggleShelfWithFlight` ──────────────────────────────
 * 两处切换是 React 的两个分支,原节点不可能跨分支搬家。所以收 / 展那一刻
 * 先给源钮拍一张「快照」(clone 成 `position: fixed` 的 ghost),再让快照
 * 逐帧追目标钮的真实矩形 —— 目标钮在架子宽度过渡(140ms)里一直在动,
 * 一次性的 FLIP 终点会差一截,逐帧读才落得准。落稳之后摘快照、显目标、
 * 焦点交给目标(键盘用户不该在钮搬家时掉到 body 上)。
 *
 * 动效档 `none`、或者量不到矩形(jsdom / 还没排版)时直接切 —— 不演。
 * 这一条同时让单测不必等动画。
 */

/**
 * **一枚面板图,里面没有箭头**(2026-11-24,用户「我不要这个里面带箭头的」)。
 * 图标只说「这是哪条边」;开 / 合由 `aria-pressed` 与提示说 —— 拿两枚带箭头的图
 * 去分状态,屏幕上多出来的那一笔问的是「往哪边动」,而用户要的是「开关哪一栏」。
 */
const TOGGLE_ICON: Record<ShelfSide, LucideIcon> = {
  left: PanelLeft,
  right: PanelRight,
  bottom: PanelBottom,
}

const NAME_KEY: Record<ShelfSide, MessageKey> = {
  left: 'shelf.labelLeft',
  right: 'shelf.labelRight',
  bottom: 'shelf.labelBottom',
}

interface ShelfToggleButtonProps {
  side: ShelfSide
  /**
   * 这一下要不要走「从旧位置飞到新位置」。缺省 true;顶栏上那两颗**常驻**的钮
   * 用 false(它们不搬家),「下侧面板还不存在、这一下只是去开它」也 false
   * (那一支的目标还没生出来,没有可飞的地方)。
   */
  flight?: boolean
  /**
   * 这一侧此刻算不算「收着」—— 只决定 `aria-label` 说「展开」还是「收起」。
   * 缺省读 store;「下侧面板还不存在」那一支得由调用方说「算收着」。
   */
  collapsed?: boolean
  /** 这一下真正要做的事。缺省 = 收 / 展这条架子(带走飞行)。 */
  onToggle?: () => void
  /** 常驻的那一颗:开着时给 `aria-pressed`,界面上多一层浅底(hover 那一档)。 */
  pressed?: boolean
}

export function ShelfToggleButton({
  side,
  flight = true,
  collapsed: collapsedOverride,
  onToggle,
  pressed,
}: ShelfToggleButtonProps) {
  const t = useT()
  const storedCollapsed = useStageStore((st) => st.shelves[side].collapsed)
  const collapsed = collapsedOverride ?? storedCollapsed
  const name = t(NAME_KEY[side])
  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      if (onToggle) {
        onToggle()
        return
      }
      if (flight) toggleShelfWithFlight(side, event.currentTarget)
      else useStageStore.getState().toggleShelfCollapsed(side)
    },
    [flight, onToggle, side],
  )

  return (
    <IconButton
      icon={TOGGLE_ICON[side]}
      size="xs"
      label={t(collapsed ? 'shelf.expand' : 'shelf.collapse', { name })}
      pressed={pressed}
      data-shelf-toggle={side}
      onClick={handleClick}
    />
  )
}

/**
 * 顶栏上那几颗架子收 / 展钮。
 *
 * `place` 决定画在哪一格:
 *  · `lead`     左架子**收着**时,坐在红绿灯让位块右边(`TopBar` 的 `.lead`);展开时这一格不存在。
 *  · `trailing` 右架子与下侧面板那两颗常驻顶栏右端(`.trailing`),**下在左、右在最右**。
 *
 * ── 右与下常驻,左仍随收展走(2026-11-16 用户第二次点名)──────────────
 * 左架子展开时那颗「收起」在它自己的檐上,收起来才搬到顶栏 —— 这是第一版的
 * 「按钮搬过去」。右架子与下侧面板不同:用户要它们**一直在顶栏上**,面板开着也
 * 在,靠 `aria-pressed` 说「此刻开着还是收着」。面板自己的檐上那颗钮照旧留着
 * (用户原话「这个出现是可以的」)。
 *
 * ── 没有住户时点下去发生什么(2026-11-24)────────────────────────────────
 * 一颗钮常驻在这里,就不能有一颗按下去什么都不发生。所以:
 *  · 底架有自述 `shelf: 'bottom'` 的启动瓦(终端),点它 = 让那块瓦开一格;
 *  · 右侧栏没有默认住户,点它 = 开这一栏的**应用清单**(`shelf-picker:<side>`),
 *    从清单里选一个应用打开。清单自己只从空架子进来,不是 Dock 上的一块瓦。
 * 启动瓦那一格是数据(`stage/launchers.ts`),这里一个瓦名都不出现。
 */
export function TopBarShelfToggles({
  place,
  className,
}: {
  place: 'lead' | 'trailing'
  className?: string
}) {
  const leftPresent = useWorkbenchStore((st) => st.regions[edgeRegion('left')] !== undefined)
  const rightPresent = useWorkbenchStore((st) => st.regions[edgeRegion('right')] !== undefined)
  const bottomPresent = useWorkbenchStore((st) => st.regions[edgeRegion('bottom')] !== undefined)
  const leftCollapsed = useStageStore((st) => st.shelves.left.collapsed)
  const rightCollapsed = useStageStore((st) => st.shelves.right.collapsed)
  const bottomCollapsed = useStageStore((st) => st.shelves.bottom.collapsed)
  const bottomOpener = stageLauncherForShelf('bottom')

  if (place === 'lead') {
    if (!leftPresent || !leftCollapsed) return null
    return (
      <div className={className} data-testid="topbar-shelf-toggles-lead">
        {/* 这一格与架子檐上那颗是同一件事的两种形态:后退 / 前进排在 sidebar 开关钮的左边
          * (2026-11-28 用户:「在红绿灯那一栏 sidebar 按钮的左侧」)。 */}
        <NavigateArrows />
        <ShelfToggleButton side="left" />
      </div>
    )
  }

  /*
   * **两颗都常驻**(2026-11-24 用户第三次点名「右侧 Sidebar 还有下面的 Sidebar 是
   * 要常驻显示的」):这里没有一个「还没开过所以不画」的分支 —— 住户是后来才有的,
   * 而钮不是。没有住户就按上面那段走(默认启动瓦 / 这一栏的应用清单)。
   *
   * **次序:下侧那颗在左,右侧那颗在右**(用户原话「右侧的靠右侧,下边的在它
   * 左侧一点」)。所以 DOM 次序是 bottom → right,尾格最后一件就是右侧那颗。
   */
  return (
    <div className={className} data-testid="topbar-shelf-toggles-trailing">
      <ShelfToggleButton
        side="bottom"
        flight={false}
        collapsed={bottomPresent ? bottomCollapsed : true}
        pressed={bottomPresent && !bottomCollapsed}
        onToggle={
          bottomPresent
            ? undefined
            : bottomOpener
              ? /*
                 * **开在这一条架上,不按瓦自己的位置记忆开**(2026-11-25 用户:「点这个底部的
                 * sidebar 的时候,它打开的是一个弹出来的窗口,而不是在底部打开的」)。
                 * 病历:这里从前调的是 `open()`,而那一口按**位置记忆 > 天生落点**摆 ——
                 * 终端被拖成过浮窗之后,点「底栏」这颗钮开出来的就是一扇浮窗。点的是这一条
                 * 架的钮,落点就该是这条边;与空架子应用清单(`shelf-picker`)同一条判据,
                 * 只是那边从行 id 找瓦、这里手上已经有瓦。
                 */
                () => (bottomOpener.openIn ? bottomOpener.openIn(edgeRegion('bottom')) : bottomOpener.open())
              : () => openShelfPicker('bottom')
        }
      />
      <ShelfToggleButton
        side="right"
        flight={false}
        collapsed={rightPresent ? rightCollapsed : true}
        pressed={rightPresent && !rightCollapsed}
        onToggle={rightPresent ? undefined : () => openShelfPicker('right')}
      />
    </div>
  )
}

/** 空架子那颗钮:把这一栏的应用清单摆进去。走 `placeRef`,照旧过同一把厚度预算尺。 */
function openShelfPicker(side: ShelfSide): void {
  useStageStore.getState().placeRef(shelfPickerRef(side), edgeRegion(side))
}

/* ── 飞行(共享元素过渡的那一半)────────────────────────────────────────── */

interface Flight {
  ghost: HTMLElement
  raf: number
  source: HTMLElement
  destination: HTMLElement | null
}

/** 同一侧同时最多一段飞行。再点一下 = 先把上一段收干净,再从当前这颗出发。 */
const flights = new Map<ShelfSide, Flight>()

/**
 * **快照在 x 上的单调约束**(判词与病历在 `toggleShelfWithFlight` 上)。
 * `axis`:-1 = 只许向左,1 = 只许向右,0 = 不约束(原样交回)。
 */
export function clampFlightX(axis: -1 | 0 | 1, rawX: number, lastX: number): number {
  if (axis === 0) return rawX
  return axis < 0 ? Math.min(rawX, lastX) : Math.max(rawX, lastX)
}

export function toggleShelfWithFlight(side: ShelfSide, source: HTMLElement): void {
  const collapsedBefore = useStageStore.getState().shelves[side].collapsed
  const toggle = useStageStore.getState().toggleShelfCollapsed
  const rect = source.getBoundingClientRect()
  /*
   * 量不到矩形(jsdom、元素还没排版)时直接切:没有起点就没有可演的动画。
   * 动效档「无」同样直接切 —— 那一档所有过渡都是 0ms,这里演 140ms 就是违背。
   */
  if (currentMotionTier() === 'none' || rect.width <= 0 || rect.height <= 0) {
    toggle(side)
    return
  }

  cancelFlight(side)
  const hadFocus = document.activeElement === source
  source.style.visibility = 'hidden'
  const ghost = snapshotOf(source, rect)
  document.body.appendChild(ghost)
  toggle(side)

  const flight: Flight = { ghost, raf: 0, source, destination: null }
  flights.set(side, flight)
  let waitStart = 0
  let startedAt = 0
  /*
   * **快照只朝目标那一侧走,不跟着目标自己的布局抖动回头**(2026-11-29,用户报
   * 「展开收起有点卡顿」)。
   *
   * 病历(隔离实例,鬼影的 transform 逐帧采样):收起那一刻顶栏左边那组钮是
   * **当场挂上**的,而架子宽度还在 140ms 的过渡里 —— 目标的 x 在头两帧里先向
   * **右**跳一下(源钮在架子檐的右端,目标在让位块右边),再随架子收缩向左跑。
   * 逐帧追真值的鬼影于是 `0 → +21.8 → -17.5 → -64.7 …`:先向右 22px、下一帧
   * 掉头向左 —— 屏幕上就是「顿一下」。那一组钮里多放一件(比如后退 / 前进)
   * 就把这个右跳放大到 ~68px,更明显。
   *
   * 约束只有一条:**左架子收起只许向左、展开只许向右**(其余两侧的钮不搬家,
   * 也不会走到这里)。反方向的那几帧快照原地等目标追上来;目标自己仍然按真值
   * 收尾,所以最后落点不变。纵向不约束(这一形里它恒为 0)。
   */
  const axis = side === 'left' ? (collapsedBefore ? 1 : -1) : 0
  let lastX = 0

  const frame = (now: number) => {
    if (!waitStart) waitStart = now
    const destination = liveToggleOf(side, source)
    if (!destination) {
      /*
       * 提交之后最多等 4 帧。目标还没铺上来时快照原地待着,不提前丢掉 ——
       * React 的一次提交可能排在 store 更新的下一帧。
       */
      if (now - waitStart > 64) finishFlight(side, null, false)
      else flight.raf = requestAnimationFrame(frame)
      return
    }
    if (!startedAt) {
      startedAt = now
      flight.destination = destination
      destination.style.visibility = 'hidden'
    }
    const target = destination.getBoundingClientRect()
    const progress = Math.min(1, (now - startedAt) / LAND_MS)
    // 减速曲线:easeOutCubic。与浮影卡片飞进空位那一拍同一条手感。
    const eased = 1 - (1 - progress) ** 3
    const x = clampFlightX(axis, (target.left - rect.left) * eased, lastX)
    lastX = x
    const y = (target.top - rect.top) * eased
    ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`
    if (progress >= 1) {
      finishFlight(side, destination, hadFocus)
      return
    }
    flight.raf = requestAnimationFrame(frame)
  }

  flight.raf = requestAnimationFrame(frame)
}

/** 把源钮拍成一张停在原地的快照。它不接指针、不进无障碍树、不拖布局。 */
function snapshotOf(source: HTMLElement, rect: DOMRect): HTMLElement {
  const ghost = source.cloneNode(true) as HTMLElement
  ghost.removeAttribute('data-shelf-toggle')
  ghost.removeAttribute('aria-describedby')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.tabIndex = -1
  const style = ghost.style
  /*
   * **快照必须自己显形**(2026-11-25,用户「左侧 sidebar 图标在闪烁 / 加个动画让它
   * 平滑地移动」)。`toggleShelfWithFlight` 在叫 `snapshotOf` 之前先把源钮的
   * `style.visibility` 设成了 `hidden` —— `cloneNode` 会把那条内联样式一起抄走,
   * 于是这张「正在飞的快照」从头到尾都是隐藏的:屏幕上看到的是源钮消失、目标钮
   * 在一百多毫秒后突然出现,而不是一颗图标从旧位置滑到新位置。
   */
  style.visibility = 'visible'
  style.position = 'fixed'
  style.left = `${rect.left}px`
  style.top = `${rect.top}px`
  style.width = `${rect.width}px`
  style.height = `${rect.height}px`
  style.margin = '0'
  style.pointerEvents = 'none'
  style.zIndex = 'calc(var(--z-toast) + 1)'
  style.transform = 'translate3d(0, 0, 0)'
  style.transition = 'none'
  style.willChange = 'transform'
  style.boxSizing = 'border-box'
  return ghost
}

/**
 * 此刻那一侧**在屏幕上**的那一颗钮。快照没有这个属性,所以不会被找回;
 * `source` 也要跳过 —— 常驻的那颗钮在收 / 展前后都还在,不跳过就会把
 * 「自己」当成目的地(ghost 原地不动,真正的目标钮永远不显形)。
 */
function liveToggleOf(side: ShelfSide, source: HTMLElement): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(`[data-shelf-toggle="${side}"]`)
  for (const node of nodes) {
    if (node !== source && node.getClientRects().length > 0) return node
  }
  return null
}

function finishFlight(side: ShelfSide, destination: HTMLElement | null, focus: boolean): void {
  const flight = flights.get(side)
  if (!flight) return
  flights.delete(side)
  cancelAnimationFrame(flight.raf)
  flight.ghost.remove()
  flight.source.style.removeProperty('visibility')
  const target = destination ?? flight.destination
  if (target) {
    target.style.removeProperty('visibility')
    if (focus) target.focus({ preventScroll: true })
  }
}

function cancelFlight(side: ShelfSide): void {
  finishFlight(side, null, false)
}
