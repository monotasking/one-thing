import type { ClientActionDone, ComputerMiniWindowRequest } from '@shared/contracts/client-action'

/**
 * **电脑操控的置顶小窗口**(computer use 第三期,设计文档「看得见」一节,用户 12-27 拍「独立的置顶小窗口」)。
 *
 * 后台操控时用户多半在别的 app 里,主窗口可能被挡着;所以操控一开始,onething 弹一扇置顶的小窗口,画被操控那扇窗口的
 * 每一步(一帧截图、onething 自己的鼠标、点击波纹、输入气泡)。窗里画什么归渲染层(`src/computer-mini/`),这只文件只管
 * **什么时候开、什么时候收**:
 *
 * | 来的事 | 做什么 |
 * |---|---|
 * | 主窗口报「有会话占着」,且设置里开着自动弹出 | 弹出(不抢焦点),除非这一段里你已经点过「收起」 |
 * | 主窗口报「没人占着了」 | 停 3 秒(画最后一帧)再收;下一段重新算「点过收起」 |
 * | 小窗口的「收起」 | 收,这一段里不再自动弹 |
 * | 标题栏「正在操控」旁的开关 | 开着就收(同上),收着就开 |
 * | 小窗口的「回到会话」 | 把主窗口拿到前面、打开那个会话 |
 *
 * 主窗口是驱动者(它订着 `computer.status`):主窗口关着时(macOS 关窗不退出)不会自动弹,那时 ⌘⇧Esc 照样能停。
 *
 * 零 electron import:造窗、取主窗口由 `main.ts` 以端口注入,于是这只文件在 vitest(node)里跑得起来。
 */

/** 没人占着之后小窗口再停多久(让人看清最后一帧)。 */
export const MINI_WINDOW_LINGER_MS = 3_000

export interface MiniWindowHandle {
  /** 显示但不激活(不抢你正在用的那个 app 的焦点)。 */
  showInactive(): void
  hide(): void
  isDestroyed(): boolean
}

export interface ComputerMiniWindowPorts {
  /** 造一扇小窗口(用到才造,造好留着复用);它被关掉时调 `closed`。 */
  create(closed: () => void): MiniWindowHandle
  /** 把主窗口拿到前面并打开这个会话(主窗口关着就开一扇)。 */
  openSession(sessionId: string): void
  setTimeout(run: () => void, ms: number): () => void
}

export class ComputerMiniWindow {
  #window: MiniWindowHandle | undefined
  #visible = false
  #holder: string | null = null
  /** 这一段操控里你点过「收起」:不再自动弹,直到没人占着。 */
  #collapsed = false
  #cancelLinger: (() => void) | undefined

  constructor(private readonly ports: ComputerMiniWindowPorts) {}

  get visible(): boolean {
    return this.#visible
  }

  run(request: ComputerMiniWindowRequest): ClientActionDone {
    switch (request.op) {
      case 'holding':
        this.#holding(request.sessionId, request.autoOpen)
        return { ok: true }
      case 'toggle':
        if (this.#visible) this.#collapse()
        else this.#show()
        return { ok: true }
      case 'collapse':
        this.#collapse()
        return { ok: true }
      case 'openSession':
        this.ports.openSession(request.sessionId)
        return { ok: true }
    }
  }

  dispose(): void {
    this.#cancelLinger?.()
    this.#cancelLinger = undefined
    this.#hide()
  }

  #holding(sessionId: string | null, autoOpen: boolean): void {
    if (sessionId === null) {
      if (this.#holder === null) return
      this.#holder = null
      this.#collapsed = false
      this.#cancelLinger?.()
      this.#cancelLinger = this.ports.setTimeout(() => {
        this.#cancelLinger = undefined
        if (this.#holder === null) this.#hide()
      }, MINI_WINDOW_LINGER_MS)
      return
    }
    this.#cancelLinger?.()
    this.#cancelLinger = undefined
    if (sessionId !== this.#holder) this.#collapsed = false
    this.#holder = sessionId
    if (autoOpen && !this.#collapsed) this.#show()
  }

  #collapse(): void {
    if (this.#holder !== null) this.#collapsed = true
    this.#hide()
  }

  #show(): void {
    this.#collapsed = false
    if (!this.#window || this.#window.isDestroyed()) {
      this.#window = this.ports.create(() => {
        this.#window = undefined
        this.#visible = false
      })
    }
    this.#window.showInactive()
    this.#visible = true
  }

  #hide(): void {
    if (this.#window && !this.#window.isDestroyed()) this.#window.hide()
    this.#visible = false
  }
}

export interface MiniBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 缺省大小(设计文档:约 360×240)与最小大小。 */
export const MINI_WINDOW_SIZE = { width: 360, height: 240 } as const
export const MINI_WINDOW_MIN = { width: 240, height: 170 } as const
/** 第一次出现时离屏幕右下角多远。 */
const MINI_WINDOW_MARGIN = 16

/**
 * 小窗口摆在哪:记过的位置还在某块屏的工作区里就用它(大小夹到最小值以上),否则放在主屏工作区右下角。
 * 换过显示器之后,记下的位置可能整个在屏外,那时回到右下角,不让它找不着。
 */
export function placeMiniWindow(saved: MiniBounds | null, workAreas: readonly MiniBounds[]): MiniBounds {
  const primary = workAreas[0] ?? { x: 0, y: 0, width: 1440, height: 900 }
  if (saved && isFinite4(saved)) {
    const width = Math.max(MINI_WINDOW_MIN.width, Math.round(saved.width))
    const height = Math.max(MINI_WINDOW_MIN.height, Math.round(saved.height))
    const home = workAreas.find((area) => overlaps({ ...saved, width, height }, area))
    if (home) {
      const x = clamp(Math.round(saved.x), home.x, home.x + home.width - width)
      const y = clamp(Math.round(saved.y), home.y, home.y + home.height - height)
      return { x, y, width: Math.min(width, home.width), height: Math.min(height, home.height) }
    }
  }
  return {
    x: primary.x + primary.width - MINI_WINDOW_SIZE.width - MINI_WINDOW_MARGIN,
    y: primary.y + primary.height - MINI_WINDOW_SIZE.height - MINI_WINDOW_MARGIN,
    width: MINI_WINDOW_SIZE.width,
    height: MINI_WINDOW_SIZE.height,
  }
}

/** 读回来的位置文件只认四个有限数。 */
export function parseMiniBounds(raw: unknown): MiniBounds | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const bounds = { x: value.x, y: value.y, width: value.width, height: value.height }
  return isFinite4(bounds) ? bounds as MiniBounds : null
}

function isFinite4(bounds: { readonly x: unknown; readonly y: unknown; readonly width: unknown; readonly height: unknown }): boolean {
  return [bounds.x, bounds.y, bounds.width, bounds.height].every((n) => typeof n === 'number' && Number.isFinite(n))
}

function overlaps(a: MiniBounds, b: MiniBounds): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high))
}
