/**
 * 浮层层(试验,设计在 Agent 浏览器设计文档「浮层层设计」一节)。
 *
 * ## 它解的是哪件事
 *
 * 内置浏览器的每个标签页是一片 `WebContentsView`,永远压在壳的整页 DOM 之上。壳里的浮层
 * (提示、菜单、toast……)盖到网页上时,今天的治法是「先拍快照、再藏网页、在占位格里铺图」
 * (`browser/layout.ts`),那条路会闪,盖着期间网页也只是一张每秒一帧的图。
 *
 * 这里换一条路:**浮层自己住进一片透明的原生视图,叠在所有网页之上**,网页从头到尾是真页面。
 *
 * ## 为什么不用同步状态
 *
 * 那片视图是壳自己 `window.open('about:blank', 'onething-overlay:<id>')` 开出来的。同站的子窗口
 * 由 Electron 建在**同一个渲染进程**里,壳的 JS 能直接摸到它的 `document`,React 用 `createPortal`
 * 画进去 —— 组件树、zustand 的 store 都还是同一份。主进程这一侧只做三件事:
 *
 * 1. `setWindowOpenHandler` 里认出这种请求,用 `createWindow` 把子窗口的 webContents 收进一片
 *    `WebContentsView`(透明底),挂进这扇窗的 `contentView`,缺省不可见、零大小;
 * 2. 收 `overlay-frame`(壳报来的矩形与显隐),`setBounds` / `setVisible`,每次显示时把它抬到最上面;
 * 3. 窗关了就全摘。
 *
 * 视图只铺浮层自己占的那块矩形,所以矩形外面的点击照常落到网页上(没有点击穿透这回事:
 * 原生视图之间不穿透,只是这片视图根本不盖那里)。
 *
 * ## 零 electron import(DIP)
 *
 * 视图由注入的工厂造,宿主是结构化端口 —— 于是「认不认这条请求」「显示时抬到最上」在 vitest 里量得到。
 */

import type { NativeViewBounds } from './native-view-protocol.js'

/** 子窗口的名字前缀。壳那一侧(`src/ui/overlay-layer.ts`)用同一个串。 */
export const OVERLAY_FRAME_PREFIX = 'onething-overlay:'

const OVERLAY_ID = /^[A-Za-z0-9_-]{1,64}$/

/** `WebContentsView` 上用到的那几口。 */
export interface OverlayView {
  readonly webContents: { close(): void; isDestroyed(): boolean; on(event: 'focus', listener: () => void): unknown }
  setBounds(bounds: NativeViewBounds): void
  setVisible(visible: boolean): void
  setBackgroundColor(color: string): void
}

/** `win.contentView` 上用到的那两口。`addChildView` 不带下标 = 放到最上面。 */
export interface OverlayHost {
  addChildView(view: OverlayView): void
  removeChildView(view: OverlayView): void
}

/** `setWindowOpenHandler` 交来的那一份里用到的两格。 */
export interface OverlayOpenDetails {
  readonly url: string
  readonly frameName: string
}

/**
 * `createWindow` 收到的 options。`webContents` 是 Electron 已经替子窗口建好的那一份,
 * 造出来的视图**必须**收养它(不然 Electron 当场抛)。
 */
export interface OverlayCreateOptions {
  readonly webContents?: unknown
  readonly webPreferences?: unknown
}

/** 造一片视图。真实现是 `new WebContentsView({ webContents, webPreferences })`。 */
export type OverlayViewFactory = (options: OverlayCreateOptions) => OverlayView

export interface OverlayOpenAllow {
  readonly action: 'allow'
  readonly createWindow: (options: OverlayCreateOptions) => unknown
}

/** 取整到整数 DIP;分数矩形会在边上留一道缝。 */
function roundBounds(bounds: NativeViewBounds): NativeViewBounds {
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(0, Math.round(bounds.width)),
    height: Math.max(0, Math.round(bounds.height)),
  }
}

const ZERO: NativeViewBounds = { x: 0, y: 0, width: 0, height: 0 }

export class OverlayLayer {
  private readonly views = new Map<string, OverlayView>()
  private disposed = false

  /**
   * @param refocusShell 浮层视图拿到原生焦点时把焦点还给壳。点浮层里的选项、toast 的按钮,
   *   点击照常送到浮层视图,但键盘焦点不能留在那里:壳的键盘派发、输入框、快捷键都在壳的文档里,
   *   焦点留在一片空空的浮层文档里,接下来的打字就没人接了。
   */
  constructor(
    private readonly host: OverlayHost,
    private readonly createView: OverlayViewFactory,
    private readonly refocusShell: () => void = () => {},
  ) {}

  /**
   * `setWindowOpenHandler` 的那一半:是浮层层的请求就答 allow + `createWindow`,
   * 不是就答 `undefined`(调用方照旧处理)。
   */
  decide(details: OverlayOpenDetails): OverlayOpenAllow | undefined {
    if (this.disposed || details.url !== 'about:blank') return undefined
    if (!details.frameName.startsWith(OVERLAY_FRAME_PREFIX)) return undefined
    const id = details.frameName.slice(OVERLAY_FRAME_PREFIX.length)
    if (!OVERLAY_ID.test(id) || this.views.has(id)) return undefined
    return {
      action: 'allow',
      createWindow: options => {
        const view = this.createView(options)
        view.webContents.on('focus', () => { if (!this.disposed) this.refocusShell() })
        view.setBackgroundColor('#00000000')
        view.setBounds(ZERO)
        view.setVisible(false)
        this.host.addChildView(view)
        this.views.set(id, view)
        return view.webContents
      },
    }
  }

  /** 壳报来一帧。显示时先抬到最上面(新标签页的视图可能刚被挂在它上面)。 */
  frame(id: string, bounds: NativeViewBounds, visible: boolean): void {
    const view = this.views.get(id)
    if (!view || view.webContents.isDestroyed()) return
    if (!visible) {
      view.setVisible(false)
      view.setBounds(ZERO)
      return
    }
    this.host.addChildView(view)
    view.setBounds(roundBounds(bounds))
    view.setVisible(true)
  }

  /** 窗关了:全摘。幂等。 */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const view of this.views.values()) {
      try { this.host.removeChildView(view) } catch { /* 窗已经没了 */ }
      try { if (!view.webContents.isDestroyed()) view.webContents.close() } catch { /* 同上 */ }
    }
    this.views.clear()
  }
}
