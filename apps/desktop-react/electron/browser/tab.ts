/**
 * 一格 tab = **一份状态 + 一片惰性的 `WebContentsView`**(方案 §9-5)。
 *
 * ## 惰性的理由
 *
 * tab 表落在 `<store>/browser/tabs.json`,重启时按表重建。如果重建 = 立刻建八片
 * `WebContentsView` 并各自 `loadURL`,那么开机就是八个渲染进程 + 八次出网,而用户
 * 也许一格都不会看。所以「有记录、无视图」是一个**正常状态**:壳报来第一个
 * `visible` 或 `activate` 才建视图并加载。
 *
 * 这也把 `opened` 这条事件的产地钉死了:它由「视图真的建起来了」那一刻发,而不是
 * 由「表里多了一行」—— 后者是账本的事实,前者才是「这一格开着」。
 *
 * ## 藏起来的那一格被节流到 1Hz,这是**接受的形**
 *
 * B0-② 实测:`setVisible(false)` 的视图 `visibilityState` 变 `hidden`,Chromium 把它的
 * 渲染节流到每秒一帧(网络与定时器照走)。所以切走的那一格页面上的动画会变慢 ——
 * 这与真 Chrome 的后台标签页是同一个形,**不要**为此调 `setBackgroundThrottling(false)`:
 * 那等于让八格看不见的 tab 每格 60fps 地烧 CPU,换来的是没人在看的那几帧。
 * 遮挡快照那一侧照着这个上限走(`layout.ts` 的 1Hz 重拍)。
 *
 * ## 零 electron import(DIP)
 *
 * 视图由注入的 `BrowserViewFactory` 造。真工厂在 `index.ts` 里 `new WebContentsView(...)`,
 * 测试里是一只记调用的替身 —— 于是「事件怎么折进状态」「惰性有没有真的惰」这两件
 * 事在 vitest 里量得到。
 */

import type { BrowserTabPatch, BrowserTabState, BrowserZoomDirection } from './tab-state.js'
import { createTabState, nextZoomLevel, reduceTabState } from './tab-state.js'
import type { BrowserViewPreferences, WindowOpenDecision } from './session-policy.js'
import { decideWindowOpen, isAllowedNavigation } from './session-policy.js'
import type { BrowserFindReadout } from './find.js'
import { beginsNewFindSession, foldFoundInPage } from './find.js'
import type { AgentDebugger } from './agent-upload.js'
import { AGENT_WORLD_ID } from './agent-page.js'

/** agent 浏览器截图最多等多久;等不到就答拍不到,不让一次截图卡住整条队列。 */
export const AGENT_CAPTURE_TIMEOUT_MS = 5_000

export type AgentEditCommand = 'copy' | 'cut' | 'paste' | 'selectAll' | 'undo' | 'redo'

/** `webContents.navigationHistory` 上用到的那几口。 */
export interface NativeNavigationHistory {
  canGoBack(): boolean
  canGoForward(): boolean
  goBack(): void
  goForward(): void
}

/** `capturePage()` 交回来的那只 NativeImage 上用到的两口。 */
export interface NativeImageLike {
  isEmpty(): boolean
  toDataURL(): string
}

/** `WebContents` 上这只文件用到的那一片。 */
export interface NativeWebContents {
  on(event: string, listener: (...args: never[]) => void): unknown
  setWindowOpenHandler(handler: (details: WindowOpenDetails) => WindowOpenResponse): void
  loadURL(url: string): Promise<void>
  reload(): void
  stop(): void
  focus(): void
  close(): void
  isDestroyed(): boolean
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
  /**
   * agent 浏览器的页内脚本跑在隔离环境里(`agent-page.ts` 的 `AGENT_WORLD_ID`),网页看不到它留下的任何东西。
   * 真 Electron 一定有;测试替身可以不实现,那时退回 `executeJavaScript`。
   */
  executeJavaScriptInIsolatedWorld?(worldId: number, scripts: { code: string }[], userGesture?: boolean): Promise<unknown>
  capturePage(): Promise<NativeImageLike>
  /** 页内查找(B3-a)。`findNext` 的判据在 `find.ts` 的 `beginsNewFindSession` 上。 */
  findInPage(text: string, options?: { forward?: boolean; findNext?: boolean }): number
  /** `'clearSelection'` = 收起高亮并把选区也清掉(壳那一行关掉时要的正是这一档)。 */
  stopFindInPage(action: 'clearSelection' | 'keepSelection' | 'activateSelection'): void
  /**
   * 页面缩放级(K3)。**读也在这里**:真源是 Chromium 自己那一格,
   * 状态里那份是它的投影 —— 拿投影当被加的数会在任何一条我们没经手的路上
   * (页面自己 ⌘滚轮、以后的百分比丸)悄悄分叉。
   */
  getZoomLevel(): number
  setZoomLevel(level: number): void
  /** 页面当前是否在播放声音。测试替身可以不实现。 */
  isCurrentlyAudible?(): boolean
  /** agent 浏览器第二期发可信的鼠标 / 键盘事件用。测试替身可以不实现。 */
  sendInputEvent?(event: AgentInputEvent): void
  insertText?(text: string): Promise<void>
  getZoomFactor?(): number
  /** agent 浏览器:复制、粘贴这一族走浏览器自己的编辑命令(合成的 ⌘C / ⌘V 在 Mac 上不经过编辑菜单,不生效)。 */
  copy?(): void
  cut?(): void
  paste?(): void
  selectAll?(): void
  undo?(): void
  redo?(): void
  /** agent 截图前临时关掉节流(窗口被挡住、藏起来时页面不出帧,capturePage 等不到)。 */
  setBackgroundThrottling?(allowed: boolean): void
  invalidate?(): void
  /** agent 浏览器的 upload 经调试协议交文件(`agent-upload.ts`)。 */
  readonly debugger?: AgentDebugger
  readonly navigationHistory: NativeNavigationHistory
}

/**
 * `setWindowOpenHandler` 答回去的两种。`allow` 那一支一定带 `createWindow`:
 * Chromium 建好的子窗口 webContents 由我们收进一格 tab,而不是让 Electron 另开一扇
 * 我们管不着的 `BrowserWindow`。`outlivesOpener: true` —— 关掉开它的那一格不连带
 * 关掉它(tab 之间没有父子,关一格只关一格)。
 */
export type WindowOpenResponse =
  | { readonly action: 'deny' }
  | {
    readonly action: 'allow'
    readonly outlivesOpener: true
    readonly createWindow: (options: { readonly webContents?: unknown }) => unknown
  }
  | {
    /** 浮动小窗(`popup-window.ts`):Electron 自己建 `BrowserWindow`,建好发 `did-create-window`。 */
    readonly action: 'allow'
    readonly outlivesOpener: true
    readonly overrideBrowserWindowOptions: object
  }

/** `setWindowOpenHandler` 的 details 里用到的几格。 */
export interface WindowOpenDetails {
  readonly url: string
  readonly disposition?: string
  readonly frameName?: string
  readonly features?: string
}

/**
 * service 对「页面要开一扇新窗」的答复:拒、收进一格 tab(`adopt`)、或者开一扇浮动小窗
 * (Electron 用这份参数建窗,建好之后经 `onPopupWindow` 交回来)。
 */
export type WindowOpenRoute =
  | { readonly kind: 'deny' }
  | { readonly kind: 'adopt'; readonly tab: BrowserTab }
  | { readonly kind: 'window'; readonly options: object }

/** 等 Chromium 交子窗口的那一份 webContents 最多等多久;过了就按普通 tab 自己建视图加载。 */
export const GUEST_WAIT_MS = 2_000

/** `sendInputEvent` 收的那几种(Electron 的 MouseInputEvent / KeyboardInputEvent 的子集)。 */
export type AgentInputEvent =
  | { readonly type: 'mouseMove' | 'mouseDown' | 'mouseUp'; readonly x: number; readonly y: number; readonly button?: 'left'; readonly clickCount?: number }
  | { readonly type: 'keyDown' | 'char' | 'keyUp'; readonly keyCode: string; readonly modifiers?: ('shift' | 'control' | 'alt' | 'meta')[] }

/** `WebContentsView` 上这只文件用到的那一片。 */
export interface NativeView {
  readonly webContents: NativeWebContents
  setBounds(bounds: { x: number; y: number; width: number; height: number }): void
  setVisible(visible: boolean): void
}

export type BrowserViewFactory = (preferences: BrowserViewPreferences) => NativeView

/** 把 Chromium 已经建好的那份 webContents 收进一片视图。真实现是 `new WebContentsView({ webContents })`。 */
export type BrowserViewAdopter = (webContents: unknown) => NativeView

/** 一格 tab 向外说的话。service 收着,转手给 provider 发成资源事件。 */
export interface BrowserTabObserver {
  /** 状态折过一次,而且**真的变了**(reducer 答的身份不等)。 */
  onState(tab: BrowserTab, patch: BrowserTabPatch): void
  /**
   * 视图已创建。`reopened: true` 表示标签页被释放后重新创建:需要重新注册视图,
   * 但不应再次发送「已打开」事件。
   */
  onOpened(tab: BrowserTab, info?: { reopened: boolean }): void
  /**
   * 页面要开一扇新窗。service 把它折成一格新 tab(或者拒掉)。
   *
   * `adopt` = 答回来的那一格在等 Chromium 交子窗口的 webContents(`keepOpener` 那一支),
   * 由 `BrowserTab.adopt` 收下,opener 关系因此不断。`window` = 开一扇浮动小窗。
   * `deny` = 拒了,或者是后台那种不要 opener 的惰性 tab(service 自己开)。
   */
  onWindowOpen(tab: BrowserTab, decision: WindowOpenDecision, features?: string): WindowOpenRoute
  /** 浮动小窗建好了(Electron 的 `did-create-window`)。`window` 是那扇 `BrowserWindow`。 */
  onPopupWindow?(tab: BrowserTab, window: unknown, details: { readonly url?: string; readonly frameName?: string }): void
  /** 页面自己 `window.close()` 了(登录弹窗交完结果常这么做)。service 关掉这一格。 */
  onClosedByPage(tab: BrowserTab): void
  /**
   * 一次页内查找的读数(B3-a)。
   *
   * **它经的是观察者链,而不是资源事件**:查找是视图状态,`browser:` 的自述里
   * 一个字都没有它(判词在 `native-view-protocol.ts` 的 `verb: 'find'` 上)。
   * 走这条链的先例是 `onMaterialized` / `onDematerialized` —— 那两条同样是窗口
   * 系统的事实,同样由 service 转手给装配点,装配点再经 `host:native-view` 推回壳。
   */
  onFind(tab: BrowserTab, readout: BrowserFindReadout): void
}

/** 读页面正文的字数上限(P0)。超出截断,并在正文末尾说明截断了。 */
export const PAGE_TEXT_MAX_CHARS = 20_000

const PAGE_ICON_MAX = 32 * 1024

function isPageIcon(url: string): boolean {
  return url.startsWith('https://') || (url.startsWith('data:image/') && url.length <= PAGE_ICON_MAX)
}

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).host : ''
}

const READ_TEXT_SCRIPT = `(() => {
  const root = document.body || document.documentElement
  return root ? root.innerText || '' : ''
})()`

export interface BrowserTabInit {
  readonly id: string
  readonly profile: string
  readonly url?: string
  readonly title?: string
}

export interface BrowserTabDeps {
  readonly createView: BrowserViewFactory
  /** 缺席 = 这台宿主收不了子窗口,`adopt` 退回自己建视图(opener 照旧会断)。 */
  readonly adoptView?: BrowserViewAdopter
  readonly preferencesFor: (profile: string) => BrowserViewPreferences
  readonly observer: BrowserTabObserver
  /**
   * 这一格身份的网络策略落地了没有(2026-09-12)。**每一发 `loadURL` 之前等它**。
   *
   * 判词整段在 `electron/network-proxy.ts` 的文件头:`setProxy` 是异步的,分区
   * 又是懒建的,回放还没落地就把第一发请求打出去 = **直连一发** —— 在只有代理
   * 能出网的网络上那一发不是慢,是失败,而且泄露直连 IP。旧壳
   * (`whenBrowserPartitionReady`)立的这条判例,原样搬过来。
   *
   * 缺席 = 这台宿主没有这件事,行为与从前逐字相同。
   */
  readonly ready?: (profile: string) => Promise<void>
}

export class BrowserTab {
  private current: BrowserTabState
  private view: NativeView | undefined
  private readonly deps: BrowserTabDeps
  /**
   * 还没建视图时攒下的那一发导航(`navigate` 先于第一次 `activate` 到)。
   *
   * **它不是「这一格的地址」** —— 地址那一句已经进状态了(判词在 `navigate` 上)。
   * 这里攒的只是「视图建起来那一刻要打出去的那一发」,寿命到 `materialize` 为止。
   */
  private pendingUrl: string | undefined
  /**
   * 上一次找的那个词(B3-a)。**只为算 `findNext` 而存在** —— 它不是状态,
   * 不发事件、不落盘、不进 `BrowserTabState`:查找是视图状态,而视图状态的寿命
   * 是这片视图。视图一摘(`dispose`)它就没了,与那块查找高亮一起。
   */
  private findText: string | undefined
  private shownHost = ''
  private disposed = false
  /** 视图是否创建过;释放后再次创建时据此标记 `reopened`。 */
  private openedOnce = false
  /** 被释放的次数,用于内存报告。 */
  private hibernations = 0
  /**
   * 这一格在等 Chromium 交子窗口(`expectGuest` 起,`adopt` 或超时止)。等的时候
   * `materialize` 不自己建视图 —— 否则壳报「可见」那一拍抢先建了一片,子窗口那份
   * 就无处可放。超时 = 子窗口没来(Chromium 自己拦下了),按普通 tab 补建。
   */
  private guestTimer: ReturnType<typeof setTimeout> | undefined
  private materializeAfterGuest = false
  /** 这一格的视图是收下来的子窗口(有 opener)。 */
  private adopted = false

  constructor(init: BrowserTabInit, deps: BrowserTabDeps) {
    this.current = createTabState(init)
    this.deps = deps
    this.pendingUrl = init.url && init.url.length > 0 ? init.url : undefined
  }

  get id(): string { return this.current.id }
  get state(): BrowserTabState { return this.current }
  /** 视图建起来了没有。`false` = 账上有这一格,但它还没花过一个渲染进程。 */
  get materialized(): boolean { return this.view !== undefined }
  /** 只给 layout 用:把这一格的视图交出去登记。没建就是 `undefined`。 */
  get nativeView(): NativeView | undefined { return this.view }

  /**
   * 把视图**真的建出来**并把攒着的那发导航打出去。幂等。
   *
   * 由 service 在收到这一格的第一个 `visible` / `activate` 时调。没有 URL 的一格
   * (起始页)照样建视图 —— 壳那边画的是自己的 DOM 起始页,视图在它底下,
   * `setVisible(false)` 由 layout 说了算,不是这里。
   */
  materialize(): void {
    if (this.disposed || this.view) return
    if (this.guestTimer) {
      this.materializeAfterGuest = true
      return
    }
    const view = this.deps.createView(this.deps.preferencesFor(this.current.profile))
    this.view = view
    this.wire(view.webContents)
    const reopened = this.openedOnce
    this.openedOnce = true
    this.deps.observer.onOpened(this, { reopened })
    this.patch({ sleeping: undefined })
    const pending = this.pendingUrl
    this.pendingUrl = undefined
    if (pending) void this.load(pending)
  }

  /** 开始等子窗口(见 `guestTimer`)。只在 service 答 `keepOpener` 那一支时调。 */
  expectGuest(): void {
    if (this.disposed || this.view || this.guestTimer) return
    this.guestTimer = setTimeout(() => {
      this.guestTimer = undefined
      if (this.materializeAfterGuest) this.materialize()
    }, GUEST_WAIT_MS)
  }

  /**
   * 收下 Chromium 替页面建好的子窗口 webContents(`createWindow` 那一拍)。
   *
   * **答回去的必须就是交进来的那一份**:Electron 见到别的 webContents 会直接抛。
   * 子窗口自己在导航(它的第一个地址、POST 体都在 Chromium 手上),所以这里**不**
   * `loadURL` —— 那一发会把 opener 交给它的第一页冲掉。
   *
   * 没有子窗口(Chromium 没给)或这台宿主收不了 → 退回普通建法,答新视图的那份。
   */
  adopt(guest: unknown): unknown {
    if (this.guestTimer) clearTimeout(this.guestTimer)
    this.guestTimer = undefined
    this.materializeAfterGuest = false
    if (guest && this.disposed) {
      // 这一格在等的那几拍里被关了:子窗口无处可放,当场关掉,免得留一个看不见的页面。
      try { (guest as NativeWebContents).close() } catch { /* 已经没了 */ }
      return guest
    }
    if (!guest || !this.deps.adoptView || this.view) {
      this.materialize()
      return this.view?.webContents ?? guest
    }
    const view = this.deps.adoptView(guest)
    this.view = view
    this.adopted = true
    this.pendingUrl = undefined
    this.wire(view.webContents)
    const reopened = this.openedOnce
    this.openedOnce = true
    this.deps.observer.onOpened(this, { reopened })
    return view.webContents
  }

  /**
   * 去一个地址。
   *
   * ── 判词:**`url` 是这一格的地址(要去哪儿),到没到看 `loading`** ─────────
   *
   * `navigate` 与 `open` 从此同一口径 —— `createTabState(init)` 那一刻 `url` 就
   * 已经是目标地址了(`BrowserLeaf` 起始页那段注释写着「不必等 `did-navigate`」),
   * 所以走这条路的一格没有理由是另一种说法。于是这里**先**把状态改成「这一格
   * 现在的地址是它、而且在路上」,**再**去打那一发。
   *
   * 从前它一个字都不改状态,代价是 2026-09-17 逐帧量到的那一闪:壳的乐观补丁在
   * 8ms 把 `row.url` 写成目标地址、起始页摘掉;18ms 后端推来 `loading` 事实、壳
   * 重拉 tabs 表,读到的 `url` **仍是空串**(它要等到 1238ms 的 `did-navigate`
   * 才进状态)→ 23ms 起始页又装了回来。判词一句话:**一个会说谎半秒的读数,
   * 上游每个人都要替它写一段兜底**。
   *
   * 视图还没建 = 把那一发记下来,等 `materialize` 那一刻再打 —— 而不是「为了导航
   * 顺手把视图建出来」:那会让 AI 的一次 `navigate` 悄悄花掉一个渲染进程,而屏幕
   * 上什么都没有。**状态那一句两支都走**:账上这一格的地址就是它,只是还没有一片
   * 视图去兑现。
   *
   * 被拒的地址(`isAllowedNavigation` 假)**行为不变**:只留一句错话,`url` 一个
   * 字不动 —— 那一格没有去、也不会去,不该顶着一个它永远到不了的地址。
   *
   * 重复的那一发不会多发事件:`did-navigate` 之后 patch 同一个 url,
   * `reduceTabState` 逐格比完答的是**同一个对象**,`patch()` 见身份相等就返回。
   */
  navigate(url: string): void {
    if (this.disposed) return
    if (!isAllowedNavigation(url)) {
      this.patch({ error: `Blocked navigation to ${url}`, loading: false })
      return
    }
    this.patch({ url, loading: true, error: undefined })
    if (!this.view) {
      this.pendingUrl = url
      return
    }
    void this.load(url)
  }

  back(): void { const h = this.history(); if (h?.canGoBack()) h.goBack() }
  forward(): void { const h = this.history(); if (h?.canGoForward()) h.goForward() }
  reload(): void { this.alive()?.reload() }
  stop(): void { this.alive()?.stop() }
  focus(): void { this.alive()?.focus() }

  /**
   * 把这一页放大 / 缩小 / 回到实际大小(K3)。
   *
   * **没有视图 = 什么都不做**,与 `findInPage` / `readText` 逐字同一条判据:
   * 一次缩放不该把一片惰性的视图建出来(那会让一下按键悄悄花掉一个渲染进程,
   * 而屏幕上什么都没有)。同一条判据的另一半是**状态也不动** —— 记下一个没有
   * 视图去兑现的级数,就是让 `zoomLevel` 这一格开始说谎。
   */
  zoom(direction: BrowserZoomDirection): void {
    const wc = this.alive()
    if (!wc) return
    const next = nextZoomLevel(wc.getZoomLevel(), direction)
    wc.setZoomLevel(next)
    this.patch({ zoomLevel: next })
  }

  /**
   * 在这一页里找一个词(B3-a)。
   *
   * **没有视图 = 什么都不做**,与 `readText` 那一句同一条判据:一次查找不该把
   * 一片惰性的视图建出来(那会让壳上一行输入框悄悄花掉一个渲染进程,而屏幕上
   * 什么都没有)。空词走 `stopFindInPage` —— 「找一个空串」在 Chromium 那儿是
   * 一次抛,而人删光输入框时要的本来就是「别找了」。
   */
  findInPage(text: string, options: { forward?: boolean } = {}): void {
    const wc = this.alive()
    if (!wc) return
    if (!text) {
      this.stopFindInPage()
      return
    }
    // `findNext` 的意思与它的名字是反的(true = 开一段新会话)—— 整段判词在
    // `find.ts` 的 `beginsNewFindSession` 上,那是 `gate:browser` ⑫ 判红挖出来的。
    const findNext = beginsNewFindSession(this.findText, text)
    this.findText = text
    try {
      wc.findInPage(text, { forward: options.forward !== false, findNext })
    } catch {
      // 页面在这中间导航走了 / 上下文没了。一次找不成不是一次崩溃。
    }
  }

  /** 收起查找:清高亮、清选区、忘掉上一个词(下一次一定是「从头重找」)。 */
  stopFindInPage(): void {
    this.findText = undefined
    const wc = this.alive()
    if (!wc) return
    try {
      wc.stopFindInPage('clearSelection')
    } catch {
      // 同上。
    }
  }

  /**
   * 页面正文(P0 = `innerText`)。**没有视图 = 没有正文**,答空串而不是去把视图
   * 建出来:一次读不该有副作用(§2 不变量 1「读无效果」是结构性的)。
   *
   * 可读性抽取(去导航栏 / 去广告)住在 runtime,壳不该 import runtime —— 留账,
   * B3 走 core 侧 `web_open` 同一个函数。
   */
  /**
   * agent 浏览器读页面、按编号点击输入用:没有视图答 `{ ok: false }`,与 `readText` 同一条「读不建视图」的判据。
   * 跑在隔离环境里(01-01):编号表与点击探针都不落进网页自己的环境。
   */
  async evaluate(code: string): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }> {
    const wc = this.alive()
    if (!wc) return { ok: false }
    try {
      const value = wc.executeJavaScriptInIsolatedWorld
        ? await wc.executeJavaScriptInIsolatedWorld(AGENT_WORLD_ID, [{ code }], false)
        : await wc.executeJavaScript(code, false)
      return { ok: true, value }
    } catch {
      return { ok: false }
    }
  }

  /** agent 浏览器:在页面 CSS 像素坐标上点一下(乘缩放比换成视图坐标)。没有视图什么都不做。 */
  agentClick(x: number, y: number): void {
    const wc = this.alive()
    if (!wc?.sendInputEvent) return
    const zoom = wc.getZoomFactor?.() ?? 1
    const at = { x: Math.round(x * zoom), y: Math.round(y * zoom) }
    wc.focus()
    wc.sendInputEvent({ type: 'mouseMove', ...at })
    wc.sendInputEvent({ type: 'mouseDown', ...at, button: 'left', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', ...at, button: 'left', clickCount: 1 })
  }

  /** agent 浏览器:往焦点处插入文字。 */
  async agentInsertText(text: string): Promise<void> {
    const wc = this.alive()
    if (!wc?.insertText) return
    wc.focus()
    await wc.insertText(text)
  }

  /** agent 浏览器:按一次键。`char` 为 null 时不发字符事件(Control / Meta 组合、方向键这类)。 */
  agentKey(keyCode: string, modifiers: ('shift' | 'control' | 'alt' | 'meta')[], char: string | null): void {
    const wc = this.alive()
    if (!wc?.sendInputEvent) return
    wc.focus()
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    if (char !== null) wc.sendInputEvent({ type: 'char', keyCode: char, modifiers })
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }

  /** agent 浏览器:浏览器自己的编辑命令(复制、剪切、粘贴、全选、撤销、重做)。答有没有发出去。 */
  agentEdit(command: AgentEditCommand): boolean {
    const wc = this.alive()
    const run = wc?.[command]
    if (!wc || typeof run !== 'function') return false
    wc.focus()
    run.call(wc)
    return true
  }

  /** agent 浏览器 upload 用的调试器;没有视图答 `undefined`。 */
  agentDebugger(): AgentDebugger | undefined {
    return this.alive()?.debugger
  }

  /**
   * agent 浏览器的截图。与 `capture` 不同的是:拍之前临时关掉这一格的后台节流 —— 窗口被挡住、藏起来、最小化时
   * Chromium 不给它出帧,`capturePage` 会一直等下去(云端实测);拍完马上开回来(文件头那条「藏起来的那一格
   * 节流到 1Hz」照旧成立,只在拍的那一下例外)。最多等 `AGENT_CAPTURE_TIMEOUT_MS`,等不到答 `undefined`。
   */
  async agentCapture(timeoutMs = AGENT_CAPTURE_TIMEOUT_MS): Promise<string | undefined> {
    const wc = this.alive()
    if (!wc) return undefined
    const unthrottle = typeof wc.setBackgroundThrottling === 'function'
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      if (unthrottle) {
        wc.setBackgroundThrottling?.(false)
        wc.invalidate?.()
      }
      const late = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), timeoutMs) })
      const image = await Promise.race([wc.capturePage(), late])
      return image === undefined || image.isEmpty() ? undefined : image.toDataURL()
    } catch {
      return undefined
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      if (unthrottle && !wc.isDestroyed()) wc.setBackgroundThrottling?.(true)
    }
  }

  async readText(maxChars = PAGE_TEXT_MAX_CHARS): Promise<string> {
    const wc = this.alive()
    if (!wc) return ''
    let raw = ''
    try {
      raw = String(await wc.executeJavaScript(READ_TEXT_SCRIPT, false) ?? '')
    } catch {
      // 页面在读的中途导航走了 / 上下文没了。空串是事实,不是一次失败。
      return ''
    }
    if (raw.length <= maxChars) return raw
    return `${raw.slice(0, maxChars)}\n…[truncated at ${maxChars} characters]`
  }

  /** 一张 PNG dataURL。没有视图 / 拍空 = `undefined`(不编一张白图)。 */
  async capture(): Promise<string | undefined> {
    const wc = this.alive()
    if (!wc) return undefined
    try {
      const image = await wc.capturePage()
      return image.isEmpty() ? undefined : image.toDataURL()
    } catch {
      return undefined
    }
  }

  /** 摘掉视图。幂等。状态留着 —— 关不关这一格是 service 的事。 */
  dispose(): void {
    this.disposed = true
    if (this.guestTimer) clearTimeout(this.guestTimer)
    this.guestTimer = undefined
    this.releaseView()
  }

  /** 页面当前是否在播放声音;没有视图时为 `false`。 */
  get audible(): boolean {
    try { return this.alive()?.isCurrentlyAudible?.() === true } catch { return false }
  }

  get hibernationCount(): number { return this.hibernations }

  /**
   * 释放渲染进程,保留标签页。
   *
   * 地址和标题保留在状态中;下次可见或被激活时重新创建视图并加载当前地址。
   * 页面状态(滚动位置、未提交的表单内容、前进 / 后退历史)会丢失。
   * 没有视图或已关闭时返回 `false`。
   */
  hibernate(): boolean {
    if (this.disposed || !this.view) return false
    this.adopted = false
    const url = this.current.url
    this.pendingUrl = url && isAllowedNavigation(url) ? url : undefined
    this.releaseView()
    this.hibernations++
    // 进程已关闭,加载状态与前进 / 后退状态清空,重新创建后由页面重新报告。
    this.patch({ loading: false, canGoBack: false, canGoForward: false, sleeping: true })
    return true
  }

  private releaseView(): void {
    this.findText = undefined
    const wc = this.view?.webContents
    this.view = undefined
    if (wc && !wc.isDestroyed()) {
      try { wc.close() } catch { /* 窗已经没了 */ }
    }
  }

  private history(): NativeNavigationHistory | undefined {
    return this.alive()?.navigationHistory
  }

  private alive(): NativeWebContents | undefined {
    const wc = this.view?.webContents
    return wc && !wc.isDestroyed() ? wc : undefined
  }

  private async load(url: string): Promise<void> {
    /*
     * **先等网络策略落地,再取 webContents**(不是反过来):这一等可能跨好几拍,
     * 这中间这一格可能已经被关掉了,所以 `alive()` 要在等完之后问。
     */
    const ready = this.deps.ready?.(this.current.profile)
    if (ready) await ready
    const wc = this.alive()
    if (!wc) return
    try {
      await wc.loadURL(url)
    } catch {
      // `did-fail-load` 会把人话带过来;这里吞掉 promise 的那一份,免得
      // 一次取消的导航变成 unhandledRejection。
    }
  }

  private patch(patch: BrowserTabPatch): void {
    const next = reduceTabState(this.current, patch)
    if (next === this.current) return
    this.current = next
    this.deps.observer.onState(this, patch)
  }

  /** 导航旗标每次都从 webContents 现问 —— 它是唯一知道自己走过哪儿的人。 */
  private navFlags(): BrowserTabPatch {
    const h = this.history()
    if (!h) return {}
    return { canGoBack: h.canGoBack(), canGoForward: h.canGoForward() }
  }

  private wire(wc: NativeWebContents): void {
    wc.setWindowOpenHandler(details => {
      const route = this.deps.observer.onWindowOpen(
        this,
        decideWindowOpen(details.url, details.disposition, details.frameName),
        details.features,
      )
      // 浮动小窗:Electron 自己建窗,建好发 `did-create-window`(下面那一口)。
      if (route?.kind === 'window') return { action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: route.options }
      // 前台那一格:allow,但子窗口收进那一格 tab(判词在 `decideWindowOpen` 上)。
      if (route?.kind === 'adopt') {
        const target = route.tab
        return { action: 'allow', outlivesOpener: true, createWindow: options => target.adopt(options.webContents) }
      }
      // 拒了、或者后台那种惰性 tab:deny,tab 由 service 自己建。
      return { action: 'deny' }
    })

    // 只处理当前视图的事件:释放后,旧 webContents 在关闭过程中仍可能发出事件。
    const on = (event: string, listener: (...args: never[]) => void) => {
      wc.on(event, ((...args: never[]) => {
        if (this.view?.webContents !== wc) return
        listener(...args)
      }) as never)
    }

    on('did-start-loading', () => { this.patch({ loading: true }) })
    on('did-stop-loading', () => { this.patch({ loading: false, ...this.navFlags() }) })
    on('page-title-updated', ((_e: unknown, title: string) => {
      this.patch({ title })
    }) as never)
    on('page-favicon-updated', ((_e: unknown, favicons: string[]) => {
      this.patch({ favicon: favicons.find(isPageIcon) })
    }) as never)
    on('did-navigate', ((_e: unknown, url: string) => {
      /*
       * 换了一页 = 那块查找高亮没了(Chromium 自己清的)。忘掉上一个词,
       * 于是下一下 ↵ 是「在这一页从头找」而不是「接着上一页的第 7 处往下」——
       * 后者的接着处根本不存在。壳那一行照旧开着、词照旧留着(与浏览器一族
       * 的手感一致),它只是要重新按一次。
       */
      this.findText = undefined
      const moved = hostOf(url) !== this.shownHost
      this.shownHost = hostOf(url)
      this.patch({ url, error: undefined, ...(moved ? { favicon: undefined } : {}), ...this.navFlags() })
    }) as never)
    /*
     * 查找读数(B3-a)。**一发不落地全推** —— Chromium 对一次查找通常先报一发
     * 中间结果再报一发定稿,两发都推让读数一路长上去正是「它还在数」的诚实形态
     * (判词整段在 `find.ts` 的文件头)。
     */
    on('found-in-page', ((_e: unknown, result: unknown) => {
      this.deps.observer.onFind(this, foldFoundInPage(result))
    }) as never)
    on('did-navigate-in-page', ((_e: unknown, url: string, isMainFrame: boolean) => {
      if (isMainFrame) this.patch({ url, ...this.navFlags() })
    }) as never)
    on('did-fail-load', ((_e: unknown, code: number, description: string, _url: string, isMainFrame: boolean) => {
      // `-3` = ERR_ABORTED,用户自己按了停 / 换了地址。那不是坏,是一次正常的取消。
      if (!isMainFrame || code === -3) return
      this.patch({ loading: false, error: description || `Load failed (${code})` })
    }) as never)
    /*
     * 页面自己 `window.close()`:Chromium 把 webContents 销毁了。我们自己摘视图时
     * `releaseView` 先把 `this.view` 清掉,所以那一路走不到这里(`on` 只认当前视图)。
     *
     * **只认收下来的子窗口**:登录弹窗交完结果就关自己,那一格该跟着没;普通 tab 的
     * webContents 在关窗、退出时也会被销毁,那时把它们从账本里删掉 = 重启后 tab 全丢。
     */
    on('destroyed', () => {
      if (this.adopted && !this.disposed) this.deps.observer.onClosedByPage(this)
    })
    on('did-create-window', ((window: unknown, details: { url?: string; frameName?: string } | undefined) => {
      this.deps.observer.onPopupWindow?.(this, window, details ?? {})
    }) as never)
    on('render-process-gone', () => {
      this.patch({ loading: false, error: 'The page crashed' })
    })
  }
}
