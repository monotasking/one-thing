/**
 * **电脑操控画面开不开**(12-27 用户拍:操控画面是嵌在会话里的浮动小窗,不再是一扇独立的置顶窗口)。
 *
 * 从前这件事由主进程的置顶小窗口管;那扇窗口为了在所有桌面上可见要调 `setVisibleOnAllWorkspaces`,Electron 在 macOS 上
 * 每调一次就把整个 onething 的进程类型来回换一次,会话窗口跟着被藏一下(用户实测「会话窗口被隐藏了」)。
 * 现在画面画在占着电脑的那个会话里(`content/computer/ComputerLivePanel.tsx`),开合的判词搬到渲染层:
 *
 * | 来的事 | 做什么 |
 * |---|---|
 * | 有会话占着电脑,且设置里开着自动打开 | 在那个会话里打开,除非这一段里你已经点过「收起」 |
 * | 没人占着了 | 停 3 秒(画最后一帧)再收;下一段重新算「点过收起」 |
 * | 画面上的「收起」 | 收,这一段里不再自动打开 |
 * | 标题栏「正在操控」旁的开关 | 开着就收(同上),收着就开 |
 */

/** 没人占着之后画面再停多久(让人看清最后一帧)。 */
export const COMPUTER_PANEL_LINGER_MS = 3_000

export interface ComputerPanelState {
  /** 画面开着没有。 */
  readonly visible: boolean
  /** 画面画在哪个会话里:占着电脑的那个,没人占着之后是刚才那个(停 3 秒那段);从没人占过为 null。 */
  readonly sessionId: string | null
}

export interface ComputerPanelPorts {
  setTimeout(run: () => void, ms: number): () => void
}

const REAL_PORTS: ComputerPanelPorts = {
  setTimeout: (run, ms) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}

export class ComputerPanel {
  #state: ComputerPanelState = { visible: false, sessionId: null }
  readonly #listeners = new Set<() => void>()
  #holder: string | null = null
  /** 这一段操控里你点过「收起」:不再自动打开,直到没人占着。 */
  #collapsed = false
  #cancelLinger: (() => void) | undefined

  constructor(private readonly ports: ComputerPanelPorts = REAL_PORTS) {}

  get state(): ComputerPanelState {
    return this.#state
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  /** 谁占着电脑(没人为 null)、有人占着时要不要自动打开(设置 computer.miniWindow)。 */
  holding(sessionId: string | null, autoOpen: boolean): void {
    if (sessionId === null) {
      if (this.#holder === null) return
      this.#holder = null
      this.#collapsed = false
      this.#cancelLinger?.()
      this.#cancelLinger = this.ports.setTimeout(() => {
        this.#cancelLinger = undefined
        if (this.#holder === null) this.#set({ visible: false })
      }, COMPUTER_PANEL_LINGER_MS)
      return
    }
    this.#cancelLinger?.()
    this.#cancelLinger = undefined
    if (sessionId !== this.#holder) this.#collapsed = false
    this.#holder = sessionId
    // 换会话与打开一次说完,订阅的人只重画一次。
    this.#set({ sessionId, ...(autoOpen && !this.#collapsed ? { visible: true } : {}) })
  }

  /** 标题栏的开关:开着就收,收着就开。答开了没有。 */
  toggle(): boolean {
    if (this.#state.visible) this.collapse()
    else this.#show()
    return this.#state.visible
  }

  /** 画面上的「收起」。 */
  collapse(): void {
    if (this.#holder !== null) this.#collapsed = true
    this.#set({ visible: false })
  }

  dispose(): void {
    this.#cancelLinger?.()
    this.#cancelLinger = undefined
  }

  #show(): void {
    if (this.#state.sessionId === null) return
    this.#collapsed = false
    this.#set({ visible: true })
  }

  #set(patch: Partial<ComputerPanelState>): void {
    const next = { ...this.#state, ...patch }
    if (next.visible === this.#state.visible && next.sessionId === this.#state.sessionId) return
    this.#state = next
    for (const listener of [...this.#listeners]) listener()
  }
}

/** 全应用一份:画面只有一块,画在占着电脑的那个会话里。 */
export const computerPanel = new ComputerPanel()

if (import.meta.hot) {
  import.meta.hot.dispose(() => computerPanel.dispose())
}
