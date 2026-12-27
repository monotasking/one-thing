import type { MiniActivity as ComputerActivity } from '../data/next/computer-mini-next'

/**
 * 操控小窗口的纯判词(第三期):截图怎么铺进窗口、onething 的鼠标停在哪、这一步画什么标记。
 * 坐标都从「帧上的像素」(后端 computer.activity 给的)换成「窗口里的像素」;不认识 React,也不读任何 store。
 */

export interface Size {
  readonly width: number
  readonly height: number
}

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Rect extends Point, Size {}

/** 截图按比例完整放进那块地(不裁、不拉伸,居中),答它在那块地里的位置与缩放。 */
export function fitFrame(box: Size, frame: Size): Rect & { readonly scale: number } {
  if (box.width <= 0 || box.height <= 0 || frame.width <= 0 || frame.height <= 0) return { x: 0, y: 0, width: 0, height: 0, scale: 0 }
  const scale = Math.min(box.width / frame.width, box.height / frame.height)
  const width = frame.width * scale
  const height = frame.height * scale
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height, scale }
}

/** 帧上的一点 → 窗口里的一点。 */
export function placePoint(fit: Rect & { readonly scale: number }, point: Point): Point {
  return { x: fit.x + point.x * fit.scale, y: fit.y + point.y * fit.scale }
}

export function placeRect(fit: Rect & { readonly scale: number }, rect: Rect): Rect {
  const corner = placePoint(fit, rect)
  return { ...corner, width: rect.width * fit.scale, height: rect.height * fit.scale }
}

/** 这一步在鼠标旁画什么。 */
export type MiniMark =
  | { readonly kind: 'ripple'; readonly rings: 1 | 2; readonly secondary: boolean }
  | { readonly kind: 'bubble'; readonly text: string }
  | { readonly kind: 'arrow'; readonly direction: 'up' | 'down' | 'left' | 'right' }
  | { readonly kind: 'trail'; readonly to: Point }

/**
 * 鼠标停在哪(帧上像素):这一步有作用点就去那里,没有(输入、按键、看一眼)就留在上一个位置。
 * 换了 app(上一个位置是别的窗口上的)不沿用。
 */
export function cursorOf(activity: ComputerActivity, previous: { readonly app: string; readonly point: Point } | null): Point | null {
  if (activity.point !== null) return activity.point
  if (previous !== null && previous.app.toLowerCase() === activity.app.toLowerCase()) return previous.point
  return null
}

/**
 * 标记只在动作真发出去的那一刻画:点击波纹、输入气泡、滚动箭头、拖拽轨迹画在 before 那一步
 * (鼠标滑到位置上之后);asking 时鼠标停在要点的位置,不画波纹(还没点)。
 */
export function markOf(activity: ComputerActivity): MiniMark | null {
  if (activity.phase !== 'before') return null
  switch (activity.action) {
    case 'click':
      return { kind: 'ripple', rings: (activity.count ?? 1) > 1 ? 2 : 1, secondary: activity.button === 'right' }
    case 'set_value':
    case 'secondary_action':
    case 'select_text':
      return { kind: 'ripple', rings: 1, secondary: false }
    case 'type':
      return activity.typed === null ? null : { kind: 'bubble', text: activity.typed }
    case 'key':
      return activity.keys === null ? null : { kind: 'bubble', text: keyLabel(activity.keys) }
    case 'scroll':
      return activity.direction === null ? null : { kind: 'arrow', direction: activity.direction }
    case 'drag':
      return activity.to === null ? null : { kind: 'trail', to: activity.to }
    default:
      return null
  }
}

const KEY_GLYPHS: Readonly<Record<string, string>> = {
  cmd: '⌘', command: '⌘', meta: '⌘', super: '⌘',
  shift: '⇧', alt: '⌥', option: '⌥', opt: '⌥', ctrl: '⌃', control: '⌃',
  return: '↩', enter: '↩', tab: '⇥', escape: '⎋', esc: '⎋', delete: '⌫', backspace: '⌫', space: '␣',
  up: '↑', down: '↓', left: '←', right: '→',
}

/** 「cmd+shift+s」→「⌘⇧S」:用 macOS 菜单里的写法,一眼认得出。 */
export function keyLabel(keys: string): string {
  return keys
    .split(/\s*\+\s*/)
    .filter((part) => part !== '')
    .map((part) => KEY_GLYPHS[part.toLowerCase()] ?? (part.length === 1 ? part.toUpperCase() : part))
    .join('')
}

/** 小窗口整体的样子:等你确认时换橙框、出「允许 / 拒绝」;出错、没做时底部那行字换色。 */
export type MiniTone = 'working' | 'asking' | 'stopped' | 'idle'

export function toneOf(activity: ComputerActivity | null, holding: boolean): MiniTone {
  if (activity === null) return holding ? 'working' : 'idle'
  if (activity.phase === 'asking') return 'asking'
  if (activity.phase === 'refused' || activity.phase === 'failed') return 'stopped'
  return holding ? 'working' : 'idle'
}
