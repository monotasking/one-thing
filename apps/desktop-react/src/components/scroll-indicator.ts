/**
 * 悬浮滚动条:默认隐、滚动时显(11-25 用户拍),**贴边、不占宽度**(12-04 用户拍)。
 *
 * ── 它为什么是一条自己画的拇指,而不是原生滚动条的皮 ──────────────────────
 * `::-webkit-scrollbar` 一旦被定制,Chromium 就切回**经典滚动条**:它固定占掉
 * 一条槽(本机 10px),`scrollbar-gutter` 还会把那一条槽一直留着。于是「贴边」
 * (拇指离最外缘永远差 3px 透明边)与「不占宽度」(正文被挤窄 10px)两件都做不到。
 * 原生那条现在在 `styles/global.css` 里收成 0 宽,拇指由这里画成 `position: fixed`
 * 的一层浮条 —— 盖在内容上,滚动口的可用宽回到整条。
 *
 * ── 谁显形 ───────────────────────────────────────────────────────────────
 * 只给**正在滚的那个容器**显:滚动事件在 window 上捕获,记下事件目标;样式写在
 * 它自己那两条拇指上。用逐元素的记录而不是「整页一个开关」,理由是想得到:后者
 * 是「任何一处滚动都点亮整屏所有竖条」,一屏好几条墨条同时冒出来,正是这次要收掉
 * 的噪声。标记 `data-scroll-active` 仍挂在正在滚的容器上(`data-scroll-active`
 * 的旧消费者与用例都还在),但它今天只是「谁在滚」的一份账。
 *
 * 文档自己滚时事件目标是 `document`,拿 `document.scrollingElement` 的尺寸、按
 * 视口画;标记与旧版一样落在 `body` 上。
 *
 * ── 什么时候收 ───────────────────────────────────────────────────────────
 * 最后一次滚动之后由一只定时器收回(时长 `SCROLLBAR_IDLE_MS`,motion.ts)。它是
 * **读认窗口不是动画** —— 与 ESC_STOP_WINDOW_MS / COPY_FEEDBACK_MS 同族,动效档
 * `none` 不清零它。拖动拇指期间不收。
 *
 * ── 拇指怎么画 ───────────────────────────────────────────────────────────
 * 几何是纯函数 `thumbAxis`(有单测):长度 = 滚动口 / 内容总长 × 滚动口,起点 =
 * 已滚掉的比例 × 可走距离,最短 `SCROLLBAR_MIN_PX`(与 tokens 的 `--scrollbar-min`
 * 同值)。位置用 `position: fixed` 的 `right` / `bottom` 直接把浮条推到滚动口外缘,
 * 贴边那 4px 的视觉在 `scroll-indicator.module.css` 的 `::after` 里,命中区 12px
 * 往内让出,指针抓得住。
 *
 * 滚动本身(滚轮 / 键盘 / 程序滚)一律不经过这里 —— 这里只读事实、只画。唯一写回
 * 滚动位置的一处是拖动拇指(指针按下后按位移比值改 `scrollTop` / `scrollLeft`)。
 */
import s from './scroll-indicator.module.css'
import { SCROLLBAR_IDLE_MS } from './motion'

const ACTIVE_ATTR = 'data-scroll-active'

/** tokens.css `--scrollbar-min` 的镜像:拇指短于这条时按这条画。 */
export const SCROLLBAR_MIN_PX = 24

/** 一条轴上拇指的几何,相对滚动口(已扣掉边框)。 */
export interface ThumbAxis {
  /** 拇指长度(px)。 */
  size: number
  /** 拇指起点距滚动口起点的距离(px)。 */
  start: number
}

/**
 * 一条轴的拇指几何。`client` 是滚动口长度,`scroll` 是内容总长,`offset` 是已经
 * 滚掉的距离;内容装得下(不滚)答 `null`。纯函数,单测在
 * `__tests__/scroll-indicator.test.ts`。
 */
export function thumbAxis(client: number, scroll: number, offset: number): ThumbAxis | null {
  if (client <= 0 || scroll <= client + 1) return null
  const size = Math.min(client, Math.max(SCROLLBAR_MIN_PX, Math.round((client * client) / scroll)))
  const travel = client - size
  const range = scroll - client
  const ratio = range > 0 ? Math.min(1, Math.max(0, offset / range)) : 0
  return { size, start: Math.round(travel * ratio) }
}

/** 一次滚动的事实:谁的、多大、滚到哪。文档那一档 `el` 为 `null`。 */
interface Subject {
  el: Element | null
  rect: { top: number; left: number; right: number; bottom: number }
  borderTop: number
  borderRight: number
  borderBottom: number
  borderLeft: number
  clientW: number
  clientH: number
  scrollW: number
  scrollH: number
  scrollLeft: number
  scrollTop: number
}

/** 滚动事件的目标 → 那一格滚动口的事实。不是可滚的盒子答 `null`。 */
function subjectOf(target: EventTarget | null): Subject | null {
  if (target === document || target === window || target === null) {
    const root = document.scrollingElement ?? document.documentElement
    if (!root) return null
    return {
      el: null,
      rect: { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight },
      borderTop: 0,
      borderRight: 0,
      borderBottom: 0,
      borderLeft: 0,
      clientW: root.clientWidth,
      clientH: root.clientHeight,
      scrollW: root.scrollWidth,
      scrollH: root.scrollHeight,
      scrollLeft: root.scrollLeft,
      scrollTop: root.scrollTop,
    }
  }
  if (!(target instanceof Element)) return null
  const cs = getComputedStyle(target)
  /*
   * 「这条轴本来就不要滚动条」的容器(Tabs / 文件面包屑 / 改动列表 / 附件条…)
   * 写着 `scrollbar-width: none` —— 它们有自己的一套手势,别再给它们画一条。
   */
  if (cs.scrollbarWidth === 'none') return null
  const r = target.getBoundingClientRect()
  return {
    el: target,
    rect: { top: r.top, left: r.left, right: r.right, bottom: r.bottom },
    borderTop: Number.parseFloat(cs.borderTopWidth) || 0,
    borderRight: Number.parseFloat(cs.borderRightWidth) || 0,
    borderBottom: Number.parseFloat(cs.borderBottomWidth) || 0,
    borderLeft: Number.parseFloat(cs.borderLeftWidth) || 0,
    clientW: target.clientWidth,
    clientH: target.clientHeight,
    scrollW: target.scrollWidth,
    scrollH: target.scrollHeight,
    scrollLeft: target.scrollLeft,
    scrollTop: target.scrollTop,
  }
}

/** 文档那一档要落到哪个元素上滚(拖动拇指时用)。 */
function scrollTargetOf(subject: Subject): Element | null {
  return subject.el ?? document.scrollingElement ?? document.documentElement
}

/** 拖动中的那一格事实。 */
interface Drag {
  axis: 'x' | 'y'
  el: Element
  pointerId: number
  /** 按下时的指针位置(clientX / clientY)。 */
  from: number
  /** 按下时的滚动位置。 */
  offset: number
  /** 内容还能滚多远。 */
  range: number
  /** 拇指还能走多远。 */
  travel: number
}

/** 滚动事件的目标 → 该挂标记的那个元素(文档记在 body 上)。 */
function scrollerOf(target: EventTarget | null): Element | null {
  if (target === document || target === window) return document.body
  return target instanceof Element ? target : null
}

/**
 * 接上「滚动显形」。**幂等**:第二次调用拿到的是同一个停止函数。
 *
 * 谁调它:外壳起来那一步(`main.tsx`),写在 createRoot 之前 —— 这只监听不依赖
 * 任何一块面,也不该等连通。
 */
export function startScrollIndicator(): () => void {
  if (stop) return stop

  const root = document.createElement('div')
  root.className = s.root ?? ''
  root.setAttribute('aria-hidden', 'true')

  const makeThumb = (axis: 'x' | 'y'): HTMLDivElement => {
    const el = document.createElement('div')
    el.className = s.thumb ?? ''
    el.dataset.axis = axis
    el.dataset.visible = 'false'
    root.append(el)
    return el
  }
  const vertical = makeThumb('y')
  const horizontal = makeThumb('x')
  document.body.append(root)

  let current: Subject | null = null
  let active: Element | null = null
  let timer: number | undefined
  let frame = 0
  let pending: EventTarget | null = null
  let drag: Drag | null = null

  const setVisible = (thumb: HTMLElement, on: boolean): void => {
    const next = on ? 'true' : 'false'
    if (thumb.dataset.visible !== next) thumb.dataset.visible = next
  }

  const hide = (): void => {
    current = null
    pending = null
    setVisible(vertical, false)
    setVisible(horizontal, false)
    active?.removeAttribute(ACTIVE_ATTR)
    active = null
  }

  const armIdle = (): void => {
    if (timer !== undefined) window.clearTimeout(timer)
    // 正在拖拇指时不收:手上还按着,它就该一直在。
    if (drag) return
    timer = window.setTimeout(() => {
      timer = undefined
      hide()
    }, SCROLLBAR_IDLE_MS)
  }

  const paint = (): void => {
    frame = 0
    if (pending) {
      current = subjectOf(pending)
      pending = null
    }
    const subject = current
    if (!subject) {
      setVisible(vertical, false)
      setVisible(horizontal, false)
      return
    }

    const y = thumbAxis(subject.clientH, subject.scrollH, subject.scrollTop)
    if (y) {
      vertical.style.top = `${subject.rect.top + subject.borderTop + y.start}px`
      vertical.style.height = `${y.size}px`
      // 视觉条贴在滚动口外缘;`right` 直接量到视口右缘,窗口拖出屏外时也不跑到负数。
      vertical.style.right = `${Math.max(0, window.innerWidth - subject.rect.right + subject.borderRight)}px`
    }
    setVisible(vertical, y !== null)

    const x = thumbAxis(subject.clientW, subject.scrollW, subject.scrollLeft)
    if (x) {
      horizontal.style.left = `${Math.max(0, subject.rect.left + subject.borderLeft + x.start)}px`
      horizontal.style.width = `${x.size}px`
      horizontal.style.bottom = `${Math.max(0, window.innerHeight - subject.rect.bottom + subject.borderBottom)}px`
    }
    setVisible(horizontal, x !== null)
  }

  const schedule = (): void => {
    if (frame) return
    frame = window.requestAnimationFrame(paint)
  }

  const onScroll = (event: Event): void => {
    const el = scrollerOf(event.target)
    if (!el) return
    if (active !== el) {
      active?.removeAttribute(ACTIVE_ATTR)
      active = el
    }
    // 事件每帧一来,值没变就别再写一次属性 —— 写属性会让这一格重算样式。
    if (!el.hasAttribute(ACTIVE_ATTR)) el.setAttribute(ACTIVE_ATTR, '')
    pending = event.target
    schedule()
    armIdle()
  }

  /** 读一次「谁在滚」,并在下一帧画。目标是元素时把 `current` 换成它的事实。 */
  const resolve = (): Subject | null => (pending ? subjectOf(pending) : null)

  /* 指针拖动:按拇指走了多少映射到内容滚多少。只有这一处写回滚动位置。 */
  const onPointerDown = (event: PointerEvent, axis: 'x' | 'y'): void => {
    const subject = current ?? resolve()
    const el = subject ? scrollTargetOf(subject) : null
    const thumb = axis === 'y' ? thumbAxis(subject?.clientH ?? 0, subject?.scrollH ?? 0, subject?.scrollTop ?? 0)
      : thumbAxis(subject?.clientW ?? 0, subject?.scrollW ?? 0, subject?.scrollLeft ?? 0)
    if (!subject || !el || !thumb) return
    event.preventDefault()
    event.stopPropagation()
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timer = undefined
    }
    const thumbEl = axis === 'y' ? vertical : horizontal
    thumbEl.setPointerCapture(event.pointerId)
    drag = {
      axis,
      el,
      pointerId: event.pointerId,
      from: axis === 'y' ? event.clientY : event.clientX,
      offset: axis === 'y' ? subject.scrollTop : subject.scrollLeft,
      range: axis === 'y' ? subject.scrollH - subject.clientH : subject.scrollW - subject.clientW,
      travel: axis === 'y' ? subject.clientH - thumb.size : subject.clientW - thumb.size,
    }
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) return
    const delta = (drag.axis === 'y' ? event.clientY : event.clientX) - drag.from
    if (drag.travel <= 0) return
    const next = drag.offset + (delta * drag.range) / drag.travel
    if (drag.axis === 'y') drag.el.scrollTop = next
    else drag.el.scrollLeft = next
  }

  const onPointerUp = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) return
    const thumb = drag.axis === 'y' ? vertical : horizontal
    // 捕获可能已被系统收回(窗口失焦 / 指针被别处接走),这里只是兜底,不该炸。
    if (thumb.hasPointerCapture(event.pointerId)) thumb.releasePointerCapture(event.pointerId)
    drag = null
    armIdle()
  }

  const onResize = (): void => {
    if (current) schedule()
  }

  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  window.addEventListener('resize', onResize, { passive: true })
  for (const [thumb, axis] of [[vertical, 'y'], [horizontal, 'x']] as const) {
    thumb.addEventListener('pointerdown', (event) => onPointerDown(event, axis))
    thumb.addEventListener('pointermove', onPointerMove)
    thumb.addEventListener('pointerup', onPointerUp)
    thumb.addEventListener('pointercancel', onPointerUp)
  }

  const dispose = (): void => {
    window.removeEventListener('scroll', onScroll, { capture: true })
    window.removeEventListener('resize', onResize)
    if (timer !== undefined) window.clearTimeout(timer)
    timer = undefined
    if (frame) window.cancelAnimationFrame(frame)
    frame = 0
    hide()
    root.remove()
    stop = null
  }
  stop = dispose
  return dispose
}

/** 幂等用的那格停止函数。 */
let stop: (() => void) | null = null

/* 模块被 HMR 换掉时把旧的东西收干净(监听 / 定时器 / 浮层那一层 DOM)——
 * 不然改一次样式就在 body 里多一条浮条,下一次滚动两条一起亮。生产构建里
 * `import.meta.hot` 是 undefined,整段被 tree-shake。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => stop?.())
}
