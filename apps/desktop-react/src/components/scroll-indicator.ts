import s from './scroll-indicator.module.css'
import { SCROLLBAR_IDLE_MS } from './motion'

const ACTIVE_ATTR = 'data-scroll-active'

export const SCROLLBAR_MIN_PX = 24

export interface ThumbAxis {
  size: number
  start: number
}

export function thumbAxis(client: number, scroll: number, offset: number): ThumbAxis | null {
  if (client <= 0 || scroll <= client + 1) return null
  const size = Math.min(client, Math.max(SCROLLBAR_MIN_PX, Math.round((client * client) / scroll)))
  const travel = client - size
  const range = scroll - client
  const ratio = range > 0 ? Math.min(1, Math.max(0, offset / range)) : 0
  return { size, start: Math.round(travel * ratio) }
}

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

function scrollTargetOf(subject: Subject): Element | null {
  return subject.el ?? document.scrollingElement ?? document.documentElement
}

interface Drag {
  axis: 'x' | 'y'
  el: Element
  pointerId: number
  from: number
  offset: number
  range: number
  travel: number
}

function scrollerOf(target: EventTarget | null): Element | null {
  if (target === document || target === window) return document.body
  return target instanceof Element ? target : null
}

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
  let observed: Element | null = null

  const setVisible = (thumb: HTMLElement, on: boolean): void => {
    const next = on ? 'true' : 'false'
    if (thumb.dataset.visible !== next) thumb.dataset.visible = next
  }

  const observe = (el: Element | null): void => {
    if (observed === el) return
    observed = el
    sizes?.disconnect()
    if (el) sizes?.observe(el)
  }

  const hide = (): void => {
    current = null
    observe(null)
    pending = null
    setVisible(vertical, false)
    setVisible(horizontal, false)
    active?.removeAttribute(ACTIVE_ATTR)
    active = null
  }

  const armIdle = (): void => {
    if (timer !== undefined) window.clearTimeout(timer)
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
      observe(current?.el ?? null)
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

  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    if (!current) return
    pending ??= current.el ?? document
    if (frame) window.cancelAnimationFrame(frame)
    paint()
  })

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
    if (!el.hasAttribute(ACTIVE_ATTR)) el.setAttribute(ACTIVE_ATTR, '')
    pending = event.target
    schedule()
    armIdle()
  }

  const resolve = (): Subject | null => (pending ? subjectOf(pending) : null)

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
    if (thumb.hasPointerCapture(event.pointerId)) thumb.releasePointerCapture(event.pointerId)
    drag = null
    armIdle()
  }

  const onResize = (): void => {
    if (!current) return
    pending ??= current.el ?? document
    schedule()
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

let stop: (() => void) | null = null

if (import.meta.hot) {
  import.meta.hot.dispose(() => stop?.())
}
