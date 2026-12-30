/**
 * 浮层层,壳这一侧(试验)。主进程那一侧与整段判词在 `electron/overlay-layer.ts`。
 *
 * 一片「浮层视图」= 壳自己 `window.open('about:blank', 'onething-overlay:<id>')` 开出来的子窗口。
 * 主进程把它收进一片透明的原生视图,叠在所有内置浏览器标签页之上;它和壳在同一个渲染进程,
 * 所以这里能直接拿到它的 `document`,浮层用 `createPortal` 画进去,组件树与 store 都还是同一份。
 *
 * ## 坐标
 *
 * 浮层照旧在**壳的坐标**里定位(`ui/float` 那一套不用改)。子文档里放一块和壳窗口一样大的
 * `root`,整体平移 `-offset`;视图本身铺在 `offset` 那一块矩形上。于是 root 里一个
 * `left: L` 的元素落在视图里的 `L - offset.x`,在屏幕上正好还是 `L`。
 *
 * `root` 带 `transform`,它就成了里面 `position: fixed` 元素的包含块 —— 浮层的 fixed 定位
 * 相对的是 root(= 壳窗口),不是那片小视图。
 *
 * ## 样式
 *
 * 壳 `<head>` 里的样式表整份拷进去,之后盯着变化重拷(dev 下 vite 会热插样式)。`<html>` 上的
 * 主题属性与内联变量也照抄一份。子文档自己的底色强制透明,不然壳的全局样式会给它刷一层底。
 *
 * ## 退路
 *
 * 不在桌面壳里(浏览器壳、测试)、主进程太旧(`overlayLayer` 那一格缺席)、`window.open` 被拒,
 * 或者用户在 localStorage 里写了 `onething.overlayLayer = "0"` —— 一律答 `null`,调用方照旧画进
 * `document.body`。
 */

import { useLayoutEffect, useState } from 'react'
import { nativeViewBridge } from '../data/browser-port'

const FRAME_PREFIX = 'onething-overlay:'
const SWITCH_KEY = 'onething.overlayLayer'

export interface OverlayRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface OverlaySurface {
  /** 浮层画进这里(子文档里那块和壳窗口一样大的 root)。 */
  readonly root: HTMLElement
  /**
   * 浮层此刻在壳坐标里占的矩形(不含阴影);`null` = 先别显示。
   * 视图会多铺一圈 `--overlay-bleed` 给阴影留地方。
   */
  place(rect: OverlayRect | null): void
  /**
   * 跟着里面的内容走:每帧量一次 root 里全部墨水的外接矩形,变了才报主进程(内容为空就藏)。
   * 给 toast、下拉框、悬停预览这类内容会变、会动画的浮层用。返回停表。
   */
  follow(): () => void
  /** 还回池子:视图藏起来、零大小。 */
  release(): void
}

interface Slot {
  readonly id: string
  readonly win: Window
  readonly root: HTMLElement
  busy: boolean
  stopSync: () => void
}

const pool: Slot[] = []
let nextId = 0

function enabled(): boolean {
  if (typeof window === 'undefined' || typeof window.open !== 'function') return false
  if (!nativeViewBridge()?.overlayLayer) return false
  try {
    return window.localStorage.getItem(SWITCH_KEY) !== '0'
  } catch {
    return true
  }
}

function bleed(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--overlay-bleed')
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : 0
}

/** 壳 `<head>` 里的样式表 → 子文档。链接改成绝对地址(子文档是 about:blank)。 */
function copyStyles(target: Document): void {
  for (const old of target.head.querySelectorAll('[data-overlay-copied]')) old.remove()
  for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
    const clone = node.cloneNode(true) as HTMLElement
    if (clone.tagName === 'LINK') {
      clone.setAttribute('href', (node as HTMLLinkElement).href)
    }
    clone.setAttribute('data-overlay-copied', '')
    target.head.appendChild(clone)
  }
  const reset = target.createElement('style')
  reset.setAttribute('data-overlay-copied', '')
  reset.textContent =
    'html,body{background:transparent!important;margin:0;padding:0;overflow:hidden;width:100%;height:100%}'
  target.head.appendChild(reset)
}

/** `<html>` 上的属性(主题、明暗、内联 CSS 变量)照抄。 */
function copyRootAttributes(target: Document): void {
  const from = document.documentElement
  const to = target.documentElement
  for (const attr of [...to.attributes]) {
    if (!from.hasAttribute(attr.name)) to.removeAttribute(attr.name)
  }
  for (const attr of from.attributes) to.setAttribute(attr.name, attr.value)
}

function sizeRoot(root: HTMLElement): void {
  root.style.width = `${window.innerWidth}px`
  root.style.height = `${window.innerHeight}px`
}

function startSync(target: Document, root: HTMLElement): () => void {
  let frame = 0
  const restyle = (): void => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      copyStyles(target)
    })
  }
  const heads = new MutationObserver(restyle)
  heads.observe(document.head, { childList: true, subtree: true, characterData: true })
  const roots = new MutationObserver(() => copyRootAttributes(target))
  roots.observe(document.documentElement, { attributes: true })
  const onResize = (): void => sizeRoot(root)
  window.addEventListener('resize', onResize)
  return () => {
    if (frame) cancelAnimationFrame(frame)
    heads.disconnect()
    roots.disconnect()
    window.removeEventListener('resize', onResize)
  }
}

function openSlot(): Slot | null {
  const id = `o${nextId++}`
  let win: Window | null = null
  try {
    win = window.open('about:blank', `${FRAME_PREFIX}${id}`)
  } catch {
    win = null
  }
  if (!win) return null
  const target = win.document
  copyStyles(target)
  copyRootAttributes(target)
  const root = target.createElement('div')
  root.setAttribute('data-overlay-root', '')
  root.style.position = 'fixed'
  root.style.left = '0'
  root.style.top = '0'
  root.style.transformOrigin = '0 0'
  sizeRoot(root)
  target.body.appendChild(root)
  const slot: Slot = { id, win, root, busy: false, stopSync: startSync(target, root) }
  pool.push(slot)
  return slot
}

function send(slot: Slot, bounds: { x: number; y: number; width: number; height: number }, visible: boolean): void {
  nativeViewBridge()?.send({ verb: 'overlay-frame', overlayId: slot.id, bounds, visible })
}

/**
 * 借一片浮层视图。答 `null` = 这台宿主没有浮层层(见文件头「退路」),调用方画进 `document.body`。
 */
export function acquireOverlaySurface(): OverlaySurface | null {
  if (!enabled()) return null
  const slot = pool.find(one => !one.busy && !one.win.closed) ?? openSlot()
  if (!slot) return null
  slot.busy = true
  let released = false
  const room = bleed()
  // 上一次报给主进程的那一帧;一样就不再报(跟随档每帧都量)。
  let last = ''
  let following = 0
  const report = (bounds: { x: number; y: number; width: number; height: number }, visible: boolean): void => {
    const key = visible ? `${bounds.x},${bounds.y},${bounds.width},${bounds.height}` : 'hidden'
    if (key === last) return
    last = key
    if (visible) slot.root.style.transform = `translate(${-bounds.x}px, ${-bounds.y}px)`
    send(slot, bounds, visible)
  }
  const place = (rect: OverlayRect | null): void => {
    if (released) return
    if (!rect) {
      report({ x: 0, y: 0, width: 0, height: 0 }, false)
      return
    }
    const x = Math.max(0, Math.floor(rect.left - room))
    const y = Math.max(0, Math.floor(rect.top - room))
    const right = Math.min(window.innerWidth, Math.ceil(rect.right + room))
    const bottom = Math.min(window.innerHeight, Math.ceil(rect.bottom + room))
    report({ x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) }, true)
  }
  const stopFollow = (): void => {
    if (following) cancelAnimationFrame(following)
    following = 0
  }
  return {
    root: slot.root,
    place,
    follow() {
      stopFollow()
      const tick = (): void => {
        if (released) return
        place(overlayContentRect(slot.root))
        following = requestAnimationFrame(tick)
      }
      tick()
      return stopFollow
    },
    release() {
      if (released) return
      released = true
      stopFollow()
      slot.busy = false
      last = ''
      send(slot, { x: 0, y: 0, width: 0, height: 0 }, false)
    },
  }
}

/**
 * 挂载期间借一片浮层视图,卸载时还。第一帧答 `null`(借是副作用,不能在 render 里做:StrictMode 会
 * 把 render 跑两遍,多借的那片就永远还不回来),调用方那一帧照旧画进 body,下一帧换进视图。
 */
export function useOverlaySurface(options: { follow?: boolean; active?: boolean } = {}): OverlaySurface | null {
  const [surface, setSurface] = useState<OverlaySurface | null>(null)
  const follow = options.follow === true
  // `active: false` = 先不借(下拉框这类常驻组件,只在列表开着时才要一片视图)。
  const active = options.active !== false
  useLayoutEffect(() => {
    if (!active) return
    const got = acquireOverlaySurface()
    setSurface(got)
    const stop = follow ? got?.follow() : undefined
    return () => {
      stop?.()
      got?.release()
      setSurface(null)
    }
  }, [follow, active])
  return surface
}

/** 一块浮层画出来的全部墨水在壳坐标里的外接矩形(SVG 画出界的部分也算)。 */
export function overlayInkRect(el: Element, root: HTMLElement): OverlayRect | null {
  return inkRectOf([el, ...el.querySelectorAll('*')], root)
}

/** root 里**全部**内容的墨水外接矩形(root 自己那块与壳窗口一样大,不算)。空 = `null`。 */
export function overlayContentRect(root: HTMLElement): OverlayRect | null {
  return inkRectOf(root.querySelectorAll('*'), root)
}

function inkRectOf(nodes: Iterable<Element>, root: HTMLElement): OverlayRect | null {
  const shift = root.getBoundingClientRect()
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const node of nodes) {
    const box = node.getBoundingClientRect()
    if (box.width <= 0 && box.height <= 0) continue
    left = Math.min(left, box.left)
    top = Math.min(top, box.top)
    right = Math.max(right, box.right)
    bottom = Math.max(bottom, box.bottom)
  }
  if (!Number.isFinite(left)) return null
  // root 被平移了 -offset:子文档里量到的坐标加回 offset(= -shift)就是壳坐标。
  return { left: left - shift.left, top: top - shift.top, right: right - shift.left, bottom: bottom - shift.top }
}

/** 测试与热更用:关掉池子里所有子窗口。 */
export function resetOverlaySurfaces(): void {
  for (const slot of pool.splice(0)) {
    slot.stopSync()
    try { slot.win.close() } catch { /* 已经关了 */ }
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetOverlaySurfaces)
}
