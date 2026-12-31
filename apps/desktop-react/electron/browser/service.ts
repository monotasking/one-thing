/**
 * `BrowserService` —— tab 表的**真源**,以及它的落盘(方案 §9-5)。
 *
 * ## 表的家在主进程,不在渲染进程的 localStorage
 *
 * v2 初稿写「url 记在本地小账本(壳侧)」——那是把真源的一半搬回壳里:同一件事
 * 两个产地,而其中一个还会被清缓存清掉。表落在 `<store>/browser/tabs.json`,于是
 * ①tab id 跨重启稳定(拼贴树上的 `browser:<id>` 重启后照常指着东西);②会话恢复
 * 白拿;③`opened` 这条事实的产地只有一个 —— 视图真的建起来那一刻。
 *
 * 终端那条「本地小账本」不改,理由相反:PTY 真的死了,壳记 cwd 只是为了「再开
 * 一个」那颗钮。
 *
 * ## 惰性重建
 *
 * 启动时按表建 `BrowserTab`(**有记录、无视图**),壳报来第一个 `visible` /
 * `activate` 才 `materialize()`。见 `tab.ts` 的文件头。
 *
 * ## 落盘:节流 + 原子写
 *
 * 一次导航会连着改几格状态(loading / url / title / 图标),每格都写盘是拿磁盘换
 * 一份随时可以重建的派生数据。所以攒 `PERSIST_DELAY_MS` 再写一次,并且走
 * `writeJsonFile`(tmp + rename)—— 半截文件会在下次启动时被 `parseTabTable`
 * 当成空账本吞掉,那是一次静默的数据丢失。
 *
 * 零 electron import:视图工厂、session 策略、时钟全是注入的(DIP)。
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import { resolveStoreRoot } from '../discovery.js'
import type { BrowserTabPatch, BrowserTabState, PersistedTabTable } from './tab-state.js'
import { EMPTY_TAB_TABLE, parseTabTable, persistTab } from './tab-state.js'
import type { BrowserViewAdopter, BrowserViewFactory, WindowOpenRoute } from './tab.js'
import { BrowserTab } from './tab.js'
import type { BrowserFindReadout } from './find.js'
import type { WindowOpenDecision } from './session-policy.js'
import { BrowserSessionPolicy, DEFAULT_BROWSER_PROFILE } from './session-policy.js'
import { BROWSER_AGENT_PROFILE } from './agent-bridge.js'
import type { PopupWindowLike, PopupWindows } from './popup-window.js'

/** 攒够这么久再写一次盘。与 sessions 仓库的 300ms 节流同一个量级、同一条理由。 */
export const PERSIST_DELAY_MS = 300

/**
 * **一个页面能替你开多少格 tab**(2026-09-12)。滑动窗:同一个 opener 在
 * `SPAWN_WINDOW_MS` 之内最多开 `SPAWN_BURST` 格,之后的一律拒。
 *
 * ── 为什么要有这一格 ──────────────────────────────────────────────────
 * `window.open` 这条路上,**按下的是页面不是人**:一句 `for (…) window.open(…)`
 * 就能把拼贴台塞满标签,而收养那一侧每多一格就是一片叶 + 一次 `read tabs`
 * 重拉 —— 手感与性能两头都塌。真正的浏览器在这儿的做法是「弹窗拦截」,判据
 * 也都是「这一下是不是人点出来的」的某种近似;我们手上没有 user-gesture 这一格
 * (`setWindowOpenHandler` 的 `details` 里没有),所以用**速率**近似:人点链接
 * 一秒开三格是可能的,一秒开三十格不是。
 *
 * 拒掉的那一发**要说出来**(`spawnBlocked` 事实)—— 静默吞掉的话,页面上点了
 * 第四下什么都没发生,而那正是这一单在治的病(「点了没反应」)。
 *
 * 三格 / 两秒是保守值:它大到任何真人的连点都碰不着,小到一次 `for` 循环第四发
 * 就被挡住。
 */
export const SPAWN_WINDOW_MS = 2_000
export const SPAWN_BURST = 3

export function getBrowserTabsPath(storePath?: string): string {
  return path.join(storePath ?? resolveStoreRoot(), 'browser', 'tabs.json')
}

/** service 向外说的四句话。`index.ts` 把它们转手给 provider 发成资源事件。 */
export interface BrowserServiceObserver {
  onOpened(tab: BrowserTab): void
  onClosed(tabId: string): void
  /**
   * **一个网页自己开了一格 tab**(`window.open` / `target=_blank` / ⌘-click)。
   *
   * ── 它为什么不是 `onOpened` 的一种 ────────────────────────────────────
   * `onOpened` 由「视图真的建起来了」那一刻发(文件头),而一格**后台**开出来的
   * tab 按设计根本不 materialize —— 于是它永远不会发 `onOpened`。壳要为这一格摆
   * 一片叶,靠 `onOpened` 就永远等不到,人得到的是「点了个链接什么都没发生,
   * 而后台多了一台在放视频的页面」(2026-09-12 真机报障,读数:用户账本里 16 格
   * tab 有 14 格 YouTube、活动那格是一段正在放的视频,屏幕上一片叶都没有)。
   *
   * 所以这是**另一条事实**:表里多了一行,而**开它的是一个网页**。两条判据各自
   * 成立、各自有消费者 —— `opened` 说「这一格活了」,它说「这一格是谁开的」。
   *
   * `openerId` 永远在场(没有 opener 的开法根本不走这条路:壳 / AI 的 `open` 是
   * 命令,命令的结局由发命令的人自己接着)。
   */
  onSpawned(tab: BrowserTabState, openerId: string): void
  /**
   * **这一页开得太快,拦了一发**(配额见 `SPAWN_BURST`)。
   *
   * 它是一条**事实**不是一次错误:拦下来的那一下页面那边什么都不会发生,
   * 而「什么都不会发生」正是这一单在治的病 —— 所以这条路要说得出口。
   */
  onSpawnBlocked(openerId: string, url: string): void
  onNavigated(tab: BrowserTab): void
  onLoading(tab: BrowserTab): void
  /** 视图刚建出来,交给 layout / keymap-bridge 登记。 */
  onMaterialized(tab: BrowserTab): void
  /** 视图要摘了,登记方先撤。 */
  onDematerialized(tabId: string): void
  /**
   * 一次页内查找的读数(B3-a)。**它与上面五条不同族,而那是有意的**:前五条是
   * 数据面 / 生命周期的事实,这一条是**视图状态**(查找不进 `browser:` 的自述,
   * 判词在 `native-view-protocol.ts` 的 `verb: 'find'` 上)。它经这条链只是因为
   * 持有 webContents 的是 tab,而 service 是 tab 的唯一持有者 —— 与
   * `onMaterialized` / `onDematerialized` 同一个理由、同一条路。
   */
  onFind(tab: BrowserTab, readout: BrowserFindReadout): void
}

export interface BrowserServiceOptions {
  readonly sessionPolicy: BrowserSessionPolicy
  readonly createView: BrowserViewFactory
  /**
   * 把 Chromium 建好的子窗口 webContents 收进一片视图(12-30,登录弹窗要 opener)。
   * 缺席 = 前台开的那一格也自己建视图加载,opener 照旧会断(单测与老装配点)。
   */
  readonly adoptView?: BrowserViewAdopter
  /**
   * 浮动小窗(12-31,`popup-window.ts`)。带尺寸开的弹窗交给它,开它的页面留在原地。
   * 缺席 = 这台宿主没有小窗,那种弹窗也收进 tab(单测与老装配点)。agent 身份的弹窗
   * 永远进 tab:agent 只看得见、操作得了 tab。
   */
  readonly popupWindows?: PopupWindows
  /** 日志(同名弹窗合并那一下要记得住,排障靠它)。缺席 = 不记。 */
  readonly log?: { info(msg: string, fields?: Record<string, unknown>): void }
  readonly observer: BrowserServiceObserver
  /** 落盘路径。缺席 = 按当前 store 解析。测试传临时目录。 */
  readonly tabsPath?: string
  /**
   * 新 tab 缺省用哪一格身份(B3-b)。**是一只函数不是一个值**:名册与缺省
   * 住在设置里,人在设置页改完那一刻起就该生效 —— 缓存一个值等于「改了要重启」,
   * 而这一格没有任何需要重启的理由(与 CDP 那一格刚好相反)。
   * 缺席 = 出厂那一格(单测与老装配点照旧)。
   */
  readonly defaultProfile?: () => string
  /** 测试缝:把节流写盘换成同步。 */
  readonly persistDelayMs?: number
}

export class BrowserService {
  private readonly options: BrowserServiceOptions
  private readonly tabs = new Map<string, BrowserTab>()
  private order: string[] = []
  private active: string | null = null
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * 每个 opener 最近那几发的时刻(滑动窗的全部实现)。
   *
   * **只留窗内那几个**:每次问的时候先把过期的扔掉,所以这张表的大小由「此刻
   * 正在开窗的那几页」决定,不由「这台浏览器活了多久」决定。tab 关掉时那一行
   * 顺手删(`close`)。
   */
  private readonly spawnLog = new Map<string, number[]>()
  /** 收下来的子窗口那一格 → 开它的那一格。只为「弹窗自己关了,活动位回到谁」而存在。 */
  private readonly openerOf = new Map<string, string>()
  /** 收进 tab 的同名弹窗:开它的那一格 + 窗口名 → 那一格。同名再开时新的顶替旧的。 */
  private readonly popupTabByName = new Map<string, string>()
  private readonly tabsPath: string
  private disposed = false

  constructor(options: BrowserServiceOptions) {
    this.options = options
    this.tabsPath = options.tabsPath ?? getBrowserTabsPath()
  }

  /**
   * 按账本重建。**不建任何视图**(见文件头)。只在构造之后调一次。
   *
   * 读坏了 = 空账本,不是一次崩溃(`parseTabTable` 的判据)。
   */
  restore(): void {
    const table = parseTabTable(readJsonFile(this.tabsPath, EMPTY_TAB_TABLE))
    for (const row of table.tabs) {
      const tab = this.construct({ id: row.id, profile: row.profile, url: row.url, title: row.title })
      this.tabs.set(tab.id, tab)
      this.order.push(tab.id)
    }
    this.active = table.activeId
  }

  get activeId(): string | null { return this.active }

  list(): BrowserTabState[] {
    return this.order.map(id => this.tabs.get(id)!.state)
  }

  get(tabId: string): BrowserTab | undefined { return this.tabs.get(tabId) }

  /**
   * 开一格。
   *
   * `background: true` 不抢活动 tab —— `window.open` 的 background-tab
   * disposition 与 AI 的「先开着别打扰我」走的是同一格。**开一格不等于建视图**:
   * 前台那一格顺手 `materialize`(用户 / AI 马上就要看它),后台那一格等壳报可见。
   */
  open(init: { url?: string; background?: boolean; profile?: string } = {}): BrowserTabState {
    const tab = this.construct({
      id: randomUUID(),
      // **点名 > 缺省 > 出厂**(B3-b)。缺省那一格现问(见 `defaultProfile` 的注),
      // 所以「在设置页把缺省身份改掉,下一格新 tab 就跟着变」不需要重启。
      profile: init.profile ?? this.options.defaultProfile?.() ?? DEFAULT_BROWSER_PROFILE,
      url: init.url,
    })
    this.tabs.set(tab.id, tab)
    this.order.push(tab.id)
    if (!init.background || this.active === null) {
      this.active = tab.id
      tab.materialize()
    }
    this.schedulePersist()
    return tab.state
  }

  /** 激活一格(顺手把它的视图建出来)。不存在的 id 静默忽略。 */
  activate(tabId: string): void {
    const tab = this.tabs.get(tabId)
    if (!tab) return
    this.active = tabId
    tab.materialize()
    this.schedulePersist()
  }

  /**
   * 释放标签页的渲染进程:先从窗口移除视图,再关闭进程。标签页本身、地址、
   * 活动状态与持久化记录保持不变。返回是否确实释放。
   */
  hibernate(tabId: string): boolean {
    const tab = this.tabs.get(tabId)
    if (!tab?.materialized) return false
    this.options.observer.onDematerialized(tabId)
    return tab.hibernate()
  }

  /** 壳报来第一个 `visible` 时调:惰性视图在这一刻落地。 */
  materialize(tabId: string): void {
    this.tabs.get(tabId)?.materialize()
  }

  /**
   * 关一格。**不自动补一格新的** —— 旧壳会在关掉最后一格时 respawn 一个起始页,
   * 那是因为它的面板没有「没有 tab」这个状态;拼贴树里一格 `browser:<id>` 就是一片
   * 叶,关掉 = 那片叶没了,壳自己会收拾。凭空补一格等于替用户开了一片他没要的叶。
   */
  close(tabId: string): void {
    const tab = this.tabs.get(tabId)
    if (!tab) return
    this.tabs.delete(tabId)
    this.spawnLog.delete(tabId)
    this.openerOf.delete(tabId)
    for (const [key, id] of this.popupTabByName) if (id === tabId) this.popupTabByName.delete(key)
    this.order = this.order.filter(id => id !== tabId)
    if (tab.materialized) this.options.observer.onDematerialized(tabId)
    tab.dispose()
    if (this.active === tabId) this.active = this.order[this.order.length - 1] ?? null
    this.options.observer.onClosed(tabId)
    this.schedulePersist()
  }

  /**
   * 关掉某一格身份下的**全部** tab(B3-b 删身份的第一步)。答关掉了几格。
   *
   * 它与 `close` 不是两条路:逐格走同一只 `close`(于是 `closed` 事件、
   * 视图摘除、活动位回落、落盘全部照旧发生)。这里多的只有「挑出哪几格」。
   */
  closeProfileTabs(profile: string): number {
    const doomed = this.order.filter(id => this.tabs.get(id)?.state.profile === profile)
    for (const id of doomed) this.close(id)
    return doomed.length
  }

  /** 全关 + 把攒着的那一发写出去。`dispose()` 用,幂等。 */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    // 先把表写下来**再**摘视图:摘的过程不改表,但一次退出该留下退出那一刻的账。
    this.persistNow()
    for (const [tabId, tab] of this.tabs) {
      if (tab.materialized) this.options.observer.onDematerialized(tabId)
      tab.dispose()
    }
    this.tabs.clear()
    this.spawnLog.clear()
    this.openerOf.clear()
    this.popupTabByName.clear()
    this.order = []
    this.active = null
  }

  private construct(init: { id: string; profile: string; url?: string; title?: string }): BrowserTab {
    return new BrowserTab(init, {
      createView: this.options.createView,
      ...(this.options.adoptView ? { adoptView: this.options.adoptView } : {}),
      preferencesFor: profile => this.options.sessionPolicy.webPreferencesFor(profile),
      // 代理回放这一格的门(2026-09-12)。判词在 `BrowserTabDeps.ready` 上。
      ready: profile => this.options.sessionPolicy.ready(profile),
      observer: {
        onState: (tab, patch) => { this.onTabState(tab, patch) },
        onOpened: (tab, info) => {
          this.options.observer.onMaterialized(tab)
          // 释放后重建的标签页需要重新注册视图,但不再发送「已打开」事件。
          if (!info?.reopened) this.options.observer.onOpened(tab)
        },
        onWindowOpen: (tab, decision, features) => this.onWindowOpen(tab, decision, features),
        onPopupWindow: (tab, window, details) => { this.onPopupWindow(tab, window, details) },
        onClosedByPage: tab => { this.onClosedByPage(tab) },
        onFind: (tab, readout) => { this.options.observer.onFind(tab, readout) },
      },
    })
  }

  private onTabState(tab: BrowserTab, patch: BrowserTabPatch): void {
    // 「地址变了」与「转圈变了」是两条不同的事实,读到它们的人要做的事不同
    // (前者重拉正文 / 换标题,后者只改进度条),所以分两条发而不是一条「变了」。
    if ('url' in patch || 'title' in patch || 'error' in patch || 'favicon' in patch || 'sleeping' in patch) this.options.observer.onNavigated(tab)
    if ('loading' in patch) this.options.observer.onLoading(tab)
    if ('url' in patch || 'title' in patch) this.schedulePersist()
  }

  /**
   * 页面要开一扇新窗 → 一格新 tab,**并且当场说出「它是谁开的」**。
   *
   * 那一句不能省:开出来的这一格没有任何人在等它的结局(它不是谁发的命令),
   * 壳只有靠这条事实才知道该为它摆一片叶。不说 = 这一格 tab 在表里活着、在屏幕上
   * 不存在、关不掉 —— 2026-09-12 的报障就是这一格。
   */
  private onWindowOpen(tab: BrowserTab, decision: WindowOpenDecision, features?: string): WindowOpenRoute {
    if (decision.kind !== 'tab') return { kind: 'deny' }
    if (!this.admitSpawn(tab.id)) {
      this.options.observer.onSpawnBlocked(tab.id, decision.url)
      return { kind: 'deny' }
    }
    /*
     * 带尺寸开的登录弹窗:一扇浮动小窗(判词在 `popup-window.ts` 的文件头)。
     * agent 身份不走这条:agent 只看得见 tab。
     */
    const popups = this.options.popupWindows
    if (decision.keepOpener && decision.popup && popups && tab.state.profile !== BROWSER_AGENT_PROFILE) {
      return { kind: 'window', options: popups.windowOptions(features) }
    }
    /*
     * 前台开、要 opener 的那一格(判词在 `decideWindowOpen` 上):**先不建视图**,
     * 等 Chromium 在 `createWindow` 那一拍把子窗口交过来(`BrowserTab.adopt`)。
     * 这台宿主收不了子窗口时退回老路:当场建视图、自己加载。
     */
    if (decision.keepOpener && this.options.adoptView) {
      const spawned = this.construct({ id: randomUUID(), profile: tab.state.profile, url: decision.url })
      this.tabs.set(spawned.id, spawned)
      this.order.push(spawned.id)
      this.openerOf.set(spawned.id, tab.id)
      this.active = spawned.id
      spawned.expectGuest()
      this.schedulePersist()
      this.options.observer.onSpawned(spawned.state, tab.id)
      this.mergeNamedPopupTab(tab.id, decision.name, spawned.id)
      return { kind: 'adopt', tab: spawned }
    }
    this.spawnFrom(tab.id, decision.url, decision.background, tab.state.profile)
    return { kind: 'deny' }
  }

  /**
   * 同名弹窗(收进 tab 的那一支,agent 身份或没有小窗的宿主):同一格开的、同一个窗口名的
   * 第二扇顶替第一扇。真浏览器里那是「同一扇换了一页」;被 COOP 切开之后 Chromium 找不到
   * 第一扇,才会多出来一扇(判词在 `popup-window.ts` 的文件头)。
   */
  private mergeNamedPopupTab(openerId: string, name: string | undefined, newId: string): void {
    if (!name) return
    const key = `${openerId}\u0000${name}`
    const previous = this.popupTabByName.get(key)
    this.popupTabByName.set(key, newId)
    if (!previous || previous === newId || !this.tabs.has(previous)) return
    this.options.log?.info('browser popup tab merged', { closed: previous, kept: newId, openerTabId: openerId })
    this.close(previous)
    this.active = newId
    this.schedulePersist()
  }

  /** Electron 建好了浮动小窗:交给小窗那一块登记、接线、同名合并。 */
  private onPopupWindow(tab: BrowserTab, window: unknown, details: { readonly frameName?: string }): void {
    const popups = this.options.popupWindows
    if (!popups) return
    popups.adopt(window as PopupWindowLike, {
      openerTabId: tab.id,
      openerKey: tab.id,
      ...(details.frameName ? { frameName: details.frameName } : {}),
      profile: tab.state.profile,
    })
  }

  /**
   * 网页开出来的一格普通 tab(没有 opener 的老路),**并且当场说出「它是谁开的」**。
   * 浮动小窗里点出来的普通链接也走这里,记在最初开小窗的那一格名下。
   */
  spawnFrom(openerId: string, url: string, background: boolean, profile: string): void {
    const spawned = this.open({ url, background, profile })
    this.options.observer.onSpawned(spawned, openerId)
  }

  /** 弹窗配额(与 tab 同一个滑动窗)。浮动小窗那一块按「开它的人」来问。 */
  admitPopup(openerKey: string, url: string): boolean {
    if (this.admitSpawn(openerKey)) return true
    this.options.log?.info('browser popup refused (rate)', { openerKey, host: URL.canParse(url) ? new URL(url).host : '' })
    return false
  }

  /**
   * 收下来的子窗口自己关了(登录弹窗交完结果的常见收尾)。关掉这一格,活动位
   * 回到开它的那一格 —— 人刚才是从那里点出去的,结果也交到了那里。
   */
  private onClosedByPage(tab: BrowserTab): void {
    if (this.disposed || !this.tabs.has(tab.id)) return
    const openerId = this.openerOf.get(tab.id)
    this.close(tab.id)
    if (openerId && this.tabs.has(openerId)) this.activate(openerId)
  }

  /**
   * 这一发准不准开(滑动窗,判词在 `SPAWN_BURST` 上)。**准了就记一笔** ——
   * 问与记是同一件事,拆成两步迟早有人只问不记。
   *
   * 时钟现问 `Date.now()`:这一格不值得一个注入的时钟端口,单测用假时钟
   * (`vi.useFakeTimers`)照样量得到两条判据。
   */
  private admitSpawn(openerId: string): boolean {
    const now = Date.now()
    const fresh = (this.spawnLog.get(openerId) ?? []).filter(at => now - at < SPAWN_WINDOW_MS)
    if (fresh.length >= SPAWN_BURST) {
      // 窗内那几个仍旧留着 —— 拒掉的这一发**不进账**(不然一直点就一直往后推,
      // 窗口永远不过期,那是另一种病)。
      this.spawnLog.set(openerId, fresh)
      return false
    }
    fresh.push(now)
    this.spawnLog.set(openerId, fresh)
    return true
  }

  private schedulePersist(): void {
    if (this.disposed || this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.persistNow()
    }, this.options.persistDelayMs ?? PERSIST_DELAY_MS)
    this.persistTimer.unref?.()
  }

  private persistNow(): void {
    const table: PersistedTabTable = {
      version: 1,
      tabs: this.order.map(id => persistTab(this.tabs.get(id)!.state)),
      activeId: this.active,
    }
    try {
      writeJsonFile(this.tabsPath, table)
    } catch {
      // 写不下去(盘满 / 只读)不该让浏览器停摆:这是一份可以重建的派生数据。
      // 代价是下次启动少几格 tab,而那远好过一次关不掉的错误。
    }
  }
}

/*
 * ── tab 表的读写(第④步批 2b 起自己写这两只,不再运行期 import 后端的 storage)──────────────
 * 形与 `packages/backend/storage/storage-json-file.ts` 的同名两只逐条相同:读 —— 不在 / 空 / 坏了都答缺省值;
 * 写 —— 先写旁边的 `.tmp` 再 rename(半截文件不会留在正本的位置上),失败清掉 `.tmp` 再抛。
 */
function readJsonFile(filePath: string, defaultValue: unknown): unknown {
  try {
    if (!fs.existsSync(filePath)) return defaultValue
    const content = fs.readFileSync(filePath, 'utf-8').trim()
    return content ? JSON.parse(content) as unknown : defaultValue
  } catch {
    return defaultValue
  }
}

function writeJsonFile(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8')
    fs.renameSync(tmpPath, filePath)
  } catch (error) {
    try { fs.unlinkSync(tmpPath) } catch { /* 已不存在 */ }
    throw error
  }
}
