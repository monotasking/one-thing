/**
 * 屏外档(`ONETHING_GATE_OFFSCREEN`)的窗摆在哪(10-24,`gate:next-chat-layout` ④⑤ 偶发红那一次 A/B 量出来的)。
 *
 * 从前一律 `setPosition(20000, 0)` 再 `showInactive()`,指望窗落在主屏右侧之外。今天的 macOS 不这么做:**第一次显示时,
 * 整扇都在屏外的窗会被挪到离它最近的那块屏上、整扇摆进去**。用户接着一块 30Hz 的外接屏(右边沿比主屏远),窗于是
 * 整扇落在那块屏的右下角(screenY = −860,人看得见),而合成器的节拍跟着窗所在的那块屏走:rAF 帧间隔中位数 33.3ms,
 * 门量到的是那块屏的刷新点,不是产品(任何产物都有四到五成概率在 ⑤ 上红)。
 *
 * 这里做两件事:
 *  ① 挑屏:刷新率 ≥ 60Hz 的屏里先主屏,再按刷新率从高到低;一块都没有就答 `null`,调用方照旧摆
 *     (门自己量 rAF 帧间隔,太慢判「环境不合格」,见 `scripts/lib/gate-frame-environment.mjs`)。
 *  ② 摆法:窗身挂在那块屏**工作区**某个角的外面,只留 1px 宽的一条在工作区里 —— 有交叠,窗就归那块屏(节拍跟它);
 *     交叠只有一条细线,工作区又不含 Dock 与菜单栏,所以人看不见、也挡不着什么。macOS 只在「整扇都在屏外」时才把窗
 *     拽回来:第一次显示时整扇拽进屏(所以先 `setOpacity(0)` 再显示,拽回来那一下看不见),显示之后的挪动只在竖直
 *     方向钳回一截(留出标题栏,实测 32px)。四个角里挑窗身不碰别的屏的那个;落定之后再核一次,没落住就照旧摆。
 *
 * Electron 接口通过参数注入,本文件不直接引用 electron(与 `memory-probe.ts` 同一个做法,纯函数可单测)。
 */

export interface GateRect {
  x: number
  y: number
  width: number
  height: number
}

/** `Electron.Display` 里用到的几格。 */
export interface GateDisplay {
  id: number
  label?: string
  bounds: GateRect
  workArea: GateRect
  displayFrequency: number
}

/** `BrowserWindow` 里用到的几只方法。 */
export interface GateOffscreenWindow {
  getBounds(): GateRect
  setPosition(x: number, y: number): void
  setOpacity(opacity: number): void
  showInactive(): void
}

export type GateOffscreenPlacement =
  | { kind: 'sliver'; display: GateDisplay; bounds: GateRect }
  | { kind: 'legacy'; reason: 'no-fast-display' | 'no-free-corner' | 'not-landed'; bounds: GateRect }

/** 门的毫秒读数要的最低刷新率(第 5 轴的 16ms 一帧)。 */
export const GATE_MIN_REFRESH_HZ = 60

/** 留在工作区里的那一条有多宽。 */
const SLIVER_PX = 1

/** macOS 显示之后会把窗竖直方向往回钳一截(留标题栏,实测 32px);挑角时按最多钳这么多算窗身可能碰到的地方。 */
const VERTICAL_CLAMP_SLACK_PX = 64

/** 老摆法:主屏右侧很远的地方(macOS 会把它挪到最近的屏上)。 */
const LEGACY_POSITION = { x: 20_000, y: 0 } as const

function intersects(a: GateRect, b: GateRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** ≥ 60Hz 的屏里先主屏、再按刷新率从高到低;一块都没有答 `null`。 */
export function pickGateDisplay(displays: readonly GateDisplay[], primaryId: number): GateDisplay | null {
  const fast = displays.filter(display => display.displayFrequency >= GATE_MIN_REFRESH_HZ)
  if (fast.length === 0) return null
  return fast.find(display => display.id === primaryId)
    ?? [...fast].sort((a, b) => b.displayFrequency - a.displayFrequency)[0]
}

/**
 * 窗挂在 `target` 工作区四个角外、只留 1px 宽一条在里面时的左上角坐标,顺序右下、左下、右上、左上;
 * 窗身(连同 macOS 可能钳回的那一截)碰到别的屏的角不要。
 */
export function gateSliverPositions(
  target: GateDisplay,
  displays: readonly GateDisplay[],
  size: { width: number; height: number },
): Array<{ x: number; y: number }> {
  const area = target.workArea
  const right = area.x + area.width - SLIVER_PX
  const left = area.x + SLIVER_PX - size.width
  const bottom = area.y + area.height - SLIVER_PX
  const top = area.y
  const others = displays.filter(display => display.id !== target.id)
  return [
    { x: right, y: bottom },
    { x: left, y: bottom },
    { x: right, y: top },
    { x: left, y: top },
  ].filter(corner => {
    const reach = { x: corner.x, y: corner.y - VERTICAL_CLAMP_SLACK_PX, width: size.width, height: size.height + VERTICAL_CLAMP_SLACK_PX }
    return !others.some(display => intersects(reach, display.bounds))
  })
}

/** 落定的窗只与 `target` 相交、不碰别的屏。 */
export function landedOnlyOn(bounds: GateRect, target: GateDisplay, displays: readonly GateDisplay[]): boolean {
  if (!intersects(bounds, target.bounds)) return false
  return displays.every(display => display.id === target.id || !intersects(bounds, display.bounds))
}

/** 在 `ready-to-show` 里调一次:挑屏、摆窗、不激活地显示。答这一次落在哪(主进程记日志,门另从主进程读)。 */
export function placeGateWindowOffscreen(
  window: GateOffscreenWindow,
  displays: readonly GateDisplay[],
  primaryId: number,
): GateOffscreenPlacement {
  const target = pickGateDisplay(displays, primaryId)
  const positions = target ? gateSliverPositions(target, displays, window.getBounds()) : []
  if (!target || positions.length === 0) {
    window.setPosition(LEGACY_POSITION.x, LEGACY_POSITION.y)
    window.showInactive()
    return { kind: 'legacy', reason: target ? 'no-free-corner' : 'no-fast-display', bounds: window.getBounds() }
  }
  window.setOpacity(0)
  try {
    window.setPosition(positions[0].x, positions[0].y)
    window.showInactive()
    for (const position of positions) {
      window.setPosition(position.x, position.y)
      const bounds = window.getBounds()
      if (landedOnlyOn(bounds, target, displays)) return { kind: 'sliver', display: target, bounds }
    }
    window.setPosition(LEGACY_POSITION.x, LEGACY_POSITION.y)
    return { kind: 'legacy', reason: 'not-landed', bounds: window.getBounds() }
  } finally {
    window.setOpacity(1)
  }
}
