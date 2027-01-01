/**
 * `installBrowserHost()` —— 内嵌浏览器这一整块的**唯一装配点**,也是整个
 * `electron/browser/` 里**唯一** `import … from 'electron'` 的地方。
 *
 * 别的每一只文件都收结构化端口(视图工厂、session 工厂、`app.commandLine`、
 * `ipcMain`、`contentView`),于是它们在 vitest 里跑得起来 —— `createShellHostPorts`
 * 那次的前车之鉴:一旦有一只文件顶层 import 了 electron,整棵依赖它的测试树就只能
 * 靠 mock 电梯,而那份 mock 会慢慢长成第二个 Electron。
 *
 * ────────────────────────────────────────────────────────────────────────────
 * ## 接线(第④步批 2b 起;`main.ts` 那一侧)
 *
 *   ① **app `ready` 之前**:`applyChromiumFlags(app)` 与 `applyCdpFlag(app, readCdpLaunchFlag(store))`
 *      (`appendSwitch` 之后 Chromium 才读命令行;CDP 那一格是旗文件而不是读设置,判词在 `cdp-flag.ts`)。
 *   ② **窗口建成、后端连上之后**:`installBrowserHost({ window, storePath, settings })`。后端是 Electron
 *      拉起的子进程(`../backend-process.ts`),`browser:` 不再进程内 `backend.resources.mount(provider)`,
 *      而是由 `main.ts` 把这里交回的 `provider` 登记进主进程那一扇壳(`../shell-resources.ts`,
 *      `resources.mountShell`;决策 D4 (A))。渲染层一行不改。
 *   ③ 设置从主进程那台客户端的设置 feed 来(`../core-client.ts` 的 `createSettingsFeed`):身份名册、CDP
 *      旗文件两只 watcher 订它;连上之前名册按出厂那一格算。
 *   ④ 内存:内置浏览器的标签页住在 Electron 这几个进程里,后端量不到它们的内存,所以休眠判据由这里自己
 *      每 30 秒采一次**网页渲染进程**的工作集(桌面界面那一个不算,12-31 第三期),对着网页自己的预算
 *      (`memory-holder.ts` 的 `resolveBrowserMemoryBudget`,缺省 1.5GB / 2.5GB)判
 *      (`startBrowserMemoryGovernor`),不再登记进后端的内存登记表。
 *   ⑤ `installBrowserHost` 自己**不**收尾:它交回一个 disposer,由 `main.ts` 在退出时调。
 *   ⑥ `--mode web` 没有主进程,这一整块根本不加载;`browser:` 没人认领,网页壳那一侧 `do(browser:…)`
 *      诚实答「没人认领」。网页壳连着**桌面拉起的后端**时,AI 在网页壳里说「开个页」会开在桌面窗里 ——
 *      那是「一个后端」的形,不是 bug。
 * ────────────────────────────────────────────────────────────────────────────
 */

import fs from 'node:fs'
import nodePath from 'node:path'
import { BrowserWindow as ElectronWindow, Menu, WebContentsView, app, ipcMain, session, type BrowserWindow, type Session } from 'electron'
import { getLogger } from '@onething/backend/logging'
import { DEFAULT_BROWSER_PROFILE_ID } from '@shared/ipc/settings.js'
import { NATIVE_VIEW_CHANNEL, type NativeViewPush } from '../native-view-protocol.js'
import { shellProxyPolicy } from '../proxy-settings.js'
import type { SettingsFeed } from '../core-client.js'
import type { ElectronProxySessionLike } from '../network-proxy.js'
import { KeymapBridge } from './keymap-bridge.js'
import { installCdpSettingsWatcher } from './cdp-settings.js'
import {
  installBrowserProfilesWatcher,
  type BrowserProfileTable,
} from './profiles.js'
import { NativeViewLayout, type NativeViewHost } from './layout.js'
import { createBrowserMemoryHolder, resolveBrowserMemoryBudget, startBrowserMemoryGovernor, webPageBytesOf } from './memory-holder.js'
import { installNativeViewIpc } from './native-view-ipc.js'
import { NativeFocus } from './native-focus.js'
import { NativePopup } from './native-popup.js'
import { applyAppMenuSpec, configureAppMenuCommandSender } from '../app-menu-install.js'
import { BrowserResourceProvider, type BrowserOps, type BrowserTabView } from './resource-provider.js'
import { BrowserSessionPolicy, type BrowserSessionLike } from './session-policy.js'
import { BrowserService, getBrowserTabsPath } from './service.js'
import type { BrowserTab, NativeView } from './tab.js'
import { WebPermissionBroker } from './permission.js'
import type { AgentTabFacts, AgentTabOps } from './agent-bridge.js'
import { AgentRenderer, namesInternalHost, type RenderSurface } from './agent-render.js'
import { userAgentPolicy } from './user-agent.js'
import { uploadFiles } from './agent-upload.js'
import { installBrowserDownloads, resolveDownloadDirectory } from './download.js'
import { PopupWindows, type PopupParentLike } from './popup-window.js'

const log = getLogger('shell.browser')

export interface InstallBrowserHostOptions {
  /** 视图挂进它的 `contentView`,推送也发给它的 `webContents`。 */
  readonly window: BrowserWindow
  /** 设置订阅源(主进程那台客户端的设置 feed)。 */
  readonly settings: SettingsFeed
  /** tab 表落在 `<storePath>/browser/tabs.json`。缺席 = 按当前 store 解析。 */
  readonly storePath?: string
  /** 这扇窗的浮层层(试验,`../overlay-layer.ts`)。它的帧走同一条原生视图通道,所以从这里转。 */
  readonly overlays?: { frame(id: string, bounds: { x: number; y: number; width: number; height: number }, visible: boolean): void }
}

export interface BrowserHost {
  /** `browser:` 的实现:`main.ts` 把它登记进主进程那一扇壳(`../shell-resources.ts`),再 `attach` 事件出口。 */
  readonly provider: BrowserResourceProvider
  /** agent 浏览器(新后端的 `browser` 扩展)在主进程这一侧要的标签页操作,`./agent-bridge.ts` 读它。 */
  readonly agent: AgentTabOps
  /**
   * 把一条 tab 事实推给渲染层(`host:native-view` 的 `view-event`)。
   * 新后端下没有旧 RPC 客户端的壳侧资源,人用的那一半读的是这一条。
   */
  emitViewEvent(viewId: string, name: string, payload: unknown): void
  /** 摘掉 IPC、摘掉全部视图、摘掉事件出口、把 tab 表写下来。幂等。 */
  dispose(): Promise<void>
}

function viewErrorOf(error: unknown): { name: string; message: string } {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

export function installBrowserHost(options: InstallBrowserHostOptions): BrowserHost {
  const { window } = options

  const push = (message: NativeViewPush): void => {
    /*
     * 壳的页面所在的渲染进程没了(崩了 / 被系统杀了)时不推:推了 Electron 只报一句「Render frame was disposed」,
     * 什么都送不到。页面重新载入后(`../renderer-watch.ts`)`webContents` 还是这一份,推送照常。
     */
    if (window.isDestroyed() || window.webContents.isDestroyed() || window.webContents.isCrashed()) return
    if (message.kind === 'focus') {
      if (popup.open || !window.isFocused()) return
      message = { ...message, revision: nativeFocus.revision }
    }
    window.webContents.send(NATIVE_VIEW_CHANNEL, message)
  }

  const nativeFocus = new NativeFocus(viewId => {
    if (window.isDestroyed() || !window.isFocused()) return
    if (viewId === null) {
      if (!window.webContents.isFocused()) window.webContents.focus()
    } else {
      const tab = service.get(viewId)
      if (tab?.nativeView && layout.isVisible(viewId)) tab.focus()
    }
  })
  const popup = new NativePopup(items => {
    const menu = Menu.buildFromTemplate(items)
    return {
      popup: args => menu.popup({ ...args, window }),
      closePopup: () => menu.closePopup(window),
    }
  }, push, open => nativeFocus.suspend(open))

  // `contentView` 就是 `NativeViewHost`(结构上逐格对上)—— 这一处 cast 是本模块里
  // 「结构化端口」与真 Electron 对接的那一道缝,全部五处 cast 都集中在这只文件里。
  const layout = new NativeViewLayout(window.contentView as unknown as NativeViewHost, push)
  const keymap = new KeymapBridge(push)
  /*
   * **菜单点击的回程**(K4)。菜单是 `app.whenReady()` 那一拍装上的(K1:第一扇窗
   * 之前),但「点了要交给谁」要等这扇窗 —— 所以它在这里填,与 `push` 同一只闭包。
   * 撤销进下面那张 `dispose` 的清单:窗口没了之后菜单上点一下只记一行 debug。
   */
  const offMenuSender = configureAppMenuCommandSender(id => {
    push({ kind: 'command', id })
  })
  /*
   * **窗口失焦由这里说**(2026-09-15,判词在 `native-view-protocol.ts` 的 `window-blur`
   * 与壳侧 `focus/window-focus.ts`):焦点在壳与 WebContentsView 之间换手时窗口不 blur,
   * 只有用户真的离开这扇窗(Cmd-Tab / 点了别的窗)才推这一发。
   */
  const onWindowBlur = (): void => { popup.close(); push({ kind: 'window-blur' }) }
  window.on('blur', onWindowBlur)
  /** 每格 tab 一份「摘 keymap 监听」的退订。 */
  const keymapOff = new Map<string, () => void>()

  let provider: BrowserResourceProvider | undefined

  /*
   * ── 「哪片 webContents 属于哪一格 tab」(B3-a)────────────────────────────
   *
   * 权限询问与下载这两件事,Electron 交来的身份都是**那片 webContents**,而壳那
   * 一侧要的是一格 tab 的地址(`browser:<id>`)。这张表在装配点,不在 policy、也
   * 不在 service:policy 不认识 tab(那正是它测得动的原因),而 service 手上有的是
   * `BrowserTab`,不是「谁的 webContents」这条反向问句。**登记与撤销各只有一处**
   * —— 视图落地那一刻记,视图摘掉那一刻删,与 `layout` / `keymapOff` 逐字同序。
   */
  const tabIdByContents = new Map<unknown, string>()

  /*
   * 一次询问结了就发一条事实 —— **三条收场共用这一句**(答了 / 超时 / tab 没了)。
   * 判词在 `resource-spec.ts` 的 `permissionResolved` 上:没有它,一张问过就没人
   * 管的卡会永远举在屏幕上。
   */
  const permissions = new WebPermissionBroker({
    onAsk: event => { provider?.emitPermissionRequested(event) },
    onResolved: event => { provider?.emitPermissionResolved(event) },
  })

  /*
   * 下载落哪儿。**每次下载现问**(`directory` 是个函数)—— 于是门那一格覆盖与
   * 将来设置里那一格「下到哪」都不必重挂监听。判词在 `download.ts` 上。
   */
  const downloads = resolveDownloadDirectory(app.getPath('downloads'), process.env)
  if (downloads.override) {
    /*
     * 覆盖生效时把宿主自己那一格也指过去 —— 沙箱的**读根**里有「下载目录」一条
     * (`getOnethingDownloadsDirectory` 走的正是 `app.getPath('downloads')`),两边
     * 不一致的话门里下出来的文件就落在读根之外,`dir:` 的 `reveal` 会说它越界。
     * 只在门那一档下发生;`setPath` 对不存在的目录会抛,所以兜一下。
     */
    try { app.setPath('downloads', downloads.dir) } catch { /* 目录不在:照旧用覆盖值落盘 */ }
  }
  /** 每格 profile 一份「摘 will-download」的退订。 */
  const downloadsOff: (() => void)[] = []
  /** 每格 profile 一份「不再跟着重套代理」的退订。 */
  const proxyOff: (() => void)[] = []

  const sessionPolicy = new BrowserSessionPolicy(partition => session.fromPartition(partition), {
    /*
     * ── 代理:**分区建出来那一拍就登记**(2026-09-12)─────────────────────────
     *
     * 报障的形状:用户设置里代理开着,而 `applyShellNetworkProxySettings()` 只对
     * `session.defaultSession` 一个人 `setProxy` —— 这里每一格身份是
     * `session.fromPartition('persist:browser-<id>')`,是**另一个** Session,于是
     * 标签直连出网,被墙的站在 TLS 握手那一步被关(日志里成串的 `net_error -100`)。
     *
     * 修法不是在这里补一句 `setProxy`,而是**把这一格网络面交给策略对象**:
     * `register` 当场回放当前配置(policy 把那个 promise 记成 `ready(profile)`,
     * 第一发 `loadURL` 等它),而且此后每一次「设置里改了代理」都由策略挨个重套。
     * 判词整段在 `electron/network-proxy.ts` 的文件头。
     *
     * 这里的 cast 与本文件另外五处同族:`BrowserSessionLike` 是分区策略认识的
     * 那一片(它不该认识代理的词汇),真 `Session` 两边的口都有。
     */
    proxy: {
      register: created => {
        const registration = shellProxyPolicy.register(created as unknown as ElectronProxySessionLike)
        proxyOff.push(() => { registration.unregister() })
        return registration.ready
      },
    },
    ask: request => {
      const tabId = tabIdByContents.get(request.webContents)
      // 认不出是哪一格 = 没有地方画那张卡 = 只能拒(「没人能答的时候唯一诚实的
      // 答案就是不」,与 policy 里 `ask` 缺席那一档逐字同一句)。
      if (!tabId) return Promise.resolve(false)
      return permissions.ask({ tabId, permission: request.permission, origin: request.origin })
    },
    onSession: (created: BrowserSessionLike) => {
      downloadsOff.push(
        installBrowserDownloads(created as never, {
          directory: () => downloads.dir,
          tabIdOf: webContents => tabIdByContents.get(webContents),
          exists: target => fs.existsSync(target),
          join: (dir, name) => nodePath.join(dir, name),
          onEvent: event => { provider?.emitDownload(event) },
        }),
      )
    },
  })

  const viewOf = (tab: BrowserTab): BrowserTabView => ({
    ...tab.state,
    active: service.activeId === tab.id,
  })

  /*
   * ── 身份名册此刻是什么样(B3-b)──────────────────────────────────────────
   * 名册的真源是**设置**;这一格是它在主进程这一侧的**投影**,由下面那只
   * watcher 每次 `settings:changed` 刷新。service 每开一格 tab 现问缺省身份,
   * 所以「在设置页把缺省改成工作号」下一格新 tab 就跟着变,不必重启。
   * 设置 feed 还没交第一份时(刚连上那一拍)按出厂那一格算。
   */
  let profiles: BrowserProfileTable = { ids: [DEFAULT_BROWSER_PROFILE_ID], defaultProfile: DEFAULT_BROWSER_PROFILE_ID }

  /*
   * 登录弹窗 = 浮在这扇主窗口上方的小窗(判词在 `popup-window.ts` 的文件头)。
   * 两只回调晚绑定 service(它在下一句才建,而它们只在弹窗真的开了之后才被调)。
   */
  const popupWindows = new PopupWindows({
    parent: window as unknown as PopupParentLike & object,
    log,
    openTab: (openerTabId, url, background, profile) => { service.spawnFrom(openerTabId, url, background, profile) },
    admit: (openerKey, url) => service.admitPopup(openerKey, url),
  })

  const service = new BrowserService({
    sessionPolicy,
    popupWindows,
    log,
    createView: preferences =>
      new WebContentsView({ webPreferences: preferences as never }) as unknown as NativeView,
    // 登录弹窗要 opener:Chromium 建好的子窗口原样收进一片视图(判词在 `decideWindowOpen` 上)。
    adoptView: contents =>
      new WebContentsView({ webContents: contents as never }) as unknown as NativeView,
    ...(options.storePath ? { tabsPath: getBrowserTabsPath(options.storePath) } : {}),
    defaultProfile: () => profiles.defaultProfile,
    observer: {
      onMaterialized: tab => {
        const view = tab.nativeView
        if (!view) return
        layout.register(tab.id, view)
        keymapOff.set(tab.id, keymap.attach(tab.id, view.webContents))
        tabIdByContents.set(view.webContents, tab.id)
      },
      onDematerialized: tabId => {
        keymapOff.get(tabId)?.()
        keymapOff.delete(tabId)
        for (const [contents, id] of tabIdByContents) {
          if (id === tabId) tabIdByContents.delete(contents)
        }
        layout.release(tabId)
      },
      onOpened: tab => { provider?.emitOpened(viewOf(tab)) },
      /*
       * 页面自己开的那一格(2026-09-12)。**照 `viewOf` 那一份读数发**,与别的
       * 事实同一个产地;`openerId` 是 service 递过来的,装配点不去反查(它手上
       * 那张 `tabIdByContents` 答的是 webContents → tab,而这里问的是 tab → tab)。
       */
      onSpawned: (state, openerId) => {
        provider?.emitSpawned({ ...state, active: service.activeId === state.id }, openerId)
      },
      onSpawnBlocked: (openerId, url) => {
        // 一行日志 + 一条事实:拦下来的那一下页面那边什么都不会发生,而
        // 「什么都不会发生」正是这一单在治的病,所以这条路要说得出口。
        log.warn('browser spawn refused (rate)', { openerId, url })
        provider?.emitSpawnBlocked(openerId, url)
      },
      onClosed: tabId => {
        // 这一格没了:它身上还悬着的每一问当场按拒结掉 —— 页面那边在等一个
        // `callback`,而那个页面马上就要被销毁了,悬着只会留一条永不回的路。
        permissions.withdrawTab(tabId)
        provider?.emitClosed(tabId)
      },
      onFind: (tab, readout) => {
        push({ kind: 'find', viewId: tab.id, active: readout.active, total: readout.total })
      },
      onNavigated: tab => { provider?.emitNavigated(viewOf(tab)) },
      onLoading: tab => { provider?.emitLoading(viewOf(tab)) },
    },
  })
  service.restore()

  /**
   * provider 看得见的那一小片(见 `resource-provider.ts` 的 `BrowserOps`)。
   *
   * 一格不存在时 `has()` 答 false,provider 抛一句说得出口的话 —— 而不是在这里
   * 静默吞掉:模型说「关掉 browser:xyz」而那一格早没了,它该知道。
   */
  const ops: BrowserOps = {
    list: () => service.list().map(state => ({ ...state, active: service.activeId === state.id })),
    activeId: () => service.activeId,
    open: init => {
      const state = service.open(init)
      return { ...state, active: service.activeId === state.id }
    },
    navigate: (tabId, url) => { service.get(tabId)?.navigate(url) },
    back: tabId => { service.get(tabId)?.back() },
    forward: tabId => { service.get(tabId)?.forward() },
    reload: tabId => { service.get(tabId)?.reload() },
    activate: tabId => { service.activate(tabId) },
    close: tabId => { service.close(tabId) },
    zoom: (tabId, level) => { service.get(tabId)?.zoom(level) },
    has: tabId => service.get(tabId) !== undefined,
    readText: (tabId, maxChars) => service.get(tabId)?.readText(maxChars) ?? Promise.resolve(''),
    capture: tabId => service.get(tabId)?.capture() ?? Promise.resolve(undefined),
    get: tabId => {
      const tab = service.get(tabId)
      return tab ? viewOf(tab) : undefined
    },
    respondPermission: (requestId, allow) => permissions.respond(requestId, allow),
  }

  const factsOf = (tab: BrowserTab): AgentTabFacts => {
    const { state } = tab
    return { id: state.id, url: state.url, title: state.title, loading: state.loading, profile: state.profile, active: service.activeId === state.id, ...(state.error !== undefined ? { error: state.error } : {}) }
  }
  const fetchPages = createFetchSurfaces(proxyOff)
  const agent: AgentTabOps = {
    list: () => service.list().flatMap(state => {
      const tab = service.get(state.id)
      return tab ? [factsOf(tab)] : []
    }),
    get: tabId => {
      const tab = service.get(tabId)
      return tab ? factsOf(tab) : undefined
    },
    open: (url, sessionId) => {
      /*
       * agent 开的网页也要在界面上有一格(12-31 标签整理第一期):照「网页自己开的那一格」那条路
       * 报一声 `spawned`。2027-01-01 起壳把它摆进右架、点亮、架子展开,不再后台开在用户那一格旁边
       * (用户原话「让browser的open也好,始终让用户可见,在右架子打开浏览器」);不挪用户的焦点。
       */
      const openerId = service.activeId ?? ''
      const state = service.open({ url })
      const tab = service.get(state.id)
      if (!tab) throw new Error(`browser tab ${state.id} vanished right after open`)
      provider?.emitSpawned({ ...viewOf(tab), active: true }, openerId, { agent: true, sessionId })
      return factsOf(tab)
    },
    navigate: (tabId, url) => { service.get(tabId)?.navigate(url) },
    back: tabId => { service.get(tabId)?.back() },
    close: tabId => { service.close(tabId) },
    activate: tabId => { service.activate(tabId) },
    materialize: tabId => { service.materialize(tabId) },
    evaluate: (tabId, code) => service.get(tabId)?.evaluate(code) ?? Promise.resolve({ ok: false }),
    capture: tabId => service.get(tabId)?.agentCapture() ?? Promise.resolve(undefined),
    click: (tabId, x, y) => { service.get(tabId)?.agentClick(x, y) },
    edit: (tabId, command) => service.get(tabId)?.agentEdit(command) ?? false,
    upload: (tabId, ref, files) => {
      const tab = service.get(tabId)
      const debug = tab?.agentDebugger()
      return tab === undefined || debug === undefined ? Promise.resolve('upload-failed') : uploadFiles(debug, tab, ref, files, log)
    },
    insertText: (tabId, text) => service.get(tabId)?.agentInsertText(text) ?? Promise.resolve(),
    key: (tabId, chord) => { service.get(tabId)?.agentKey(chord.keyCode, chord.modifiers, chord.char) },
    wasShown: tabId => layout.wasShown(tabId),
    visible: tabId => layout.isVisible(tabId),
    reveal: (tabId, sessionId) => {
      const tab = service.get(tabId)
      if (tab) provider?.emitAgentShown(tab.id, sessionId)
    },
    fetchPage: url => fetchPages.fetchPage(url),
  }

  const created = new BrowserResourceProvider(ops)
  provider = created

  const offIpc = installNativeViewIpc(ipcMain, {
    frame: frame => {
      // 壳说「这一格该看得见」= 惰性视图落地的那一刻(方案 §9-5)。
      if (frame.visible) service.materialize(frame.viewId)
      layout.applyFrame(frame)
    },
    occlude: viewId => { void layout.occlude(viewId) },
    unocclude: viewId => { layout.unocclude(viewId) },
    snapshotShown: viewId => { layout.snapshotShown(viewId) },
    focus: (viewId, revision) => { nativeFocus.request(viewId, revision) },
    focusShell: revision => { nativeFocus.request(null, revision) },
    popup: request => {
      if (window.isFocused()) popup.show(request)
      else push({ kind: 'popup-result', requestId: request.requestId })
    },
    popupClose: requestId => { popup.close(requestId) },
    overlayFrame: request => { options.overlays?.frame(request.overlayId, request.bounds, request.visible) },
    keymap: (chords, menu) => {
      keymap.setBoundChords(chords)
      /*
       * 菜单表(K4)。**同一条帧的另一半** —— 两张表都是命令表的投影,同源同时,
       * 所以它们共用一个动词而不是各占一条(判词在协议那条动词上)。
       * `undefined` = 这一帧没说菜单,主进程保留上一份。
       */
      applyAppMenuSpec(menu)
    },
    // 查找是视图状态,所以它走这条通道而不是资源面(判词在协议那两条上)。
    find: request => { service.get(request.viewId)?.findInPage(request.text, { forward: request.forward }) },
    findStop: viewId => { service.get(viewId)?.stopFindInPage() },
    /*
     * 人用的那一半的数据面:读 / 做都不再绕后端一圈。授权那一层在这里不出现
     * —— 用户自己按的按钮本来就零效果,旧后端对人也是零效果;AI 那一侧还没接,
     * 等它接的时候按 U48 ⑤ 单独设计「后端请壳执行」的通道。
     */
    viewRead: request => {
      void created.read(request.name, request.viewId ?? '', request.query).then(
        value => push({ kind: 'view-result', requestId: request.requestId, result: { ok: true, value } }),
        error => push({ kind: 'view-result', requestId: request.requestId, result: { ok: false, error: viewErrorOf(error) } }),
      )
    },
    viewRun: request => {
      void created.run(request.op, request.viewId ?? '', request.params).then(
        value => push({ kind: 'view-result', requestId: request.requestId, result: { ok: true, value } }),
        error => push({ kind: 'view-result', requestId: request.requestId, result: { ok: false, error: viewErrorOf(error) } }),
      )
    },
  }, event => (event as { sender?: unknown })?.sender === window.webContents)

  /*
   * 设置里那一格 CDP 开关 → `<store>/run/cdp.json`(B2′,§9-4)。
   *
   * **它挂在这里而不是设置域里**:`--remote-debugging-port` 只能在 app `ready`
   * 之前加,而设置是装配之后才读得到的 —— 折叠这件事因此是宿主的活,与
   * `applyCdpFlag` 同家(判据全文在 `cdp-settings.ts` 的文件头)。
   *
   * 写失败只记一行:这一格砸了的全部后果是「下次启动 CDP 口状态没跟上」,
   * 不该让它把一次保存设置炸掉。
   */
  /*
   * 名册变更 → 后果(B3-b)。**删一格身份**才有后果,而那两步的次序是判据本身:
   * 先关掉它的 tab、再清它的分区(反过来做等于清一半,判词整段在 `profiles.ts`)。
   * 与 CDP 那一格同一条判例:设置域只管存,「会让数据消失」这件事是宿主的活。
   */
  const offProfiles = installBrowserProfilesWatcher({
    subscribe: listener => options.settings.subscribe(listener),
    onTable: table => { profiles = table },
    closeTabs: profile => service.closeProfileTabs(profile),
    clearPartition: profile => sessionPolicy.clear(profile),
    onError: (profile, error) => { log.error('browser profile clear failed', { profile }, error) },
  })

  const offCdpSettings = installCdpSettingsWatcher({
    ...(options.storePath ? { storePath: options.storePath } : {}),
    subscribe: listener => options.settings.subscribe(listener),
    onError: error => { log.error('cdp launch flag write failed', undefined, error) },
  })

  /*
   * 内置浏览器的内存持有者:长时间在后台且未播放声音的标签页会被释放渲染进程,切回时重新加载。
   * 释放条件见 `memory-holder.ts`。第④步批 2b 起由这里自己的采样器判压力(见文件头 ④),
   * 不再登记进后端的内存登记表 —— 后端量的是它自己的进程,这些标签页不在里面。
   */
  const offMemory = startBrowserMemoryGovernor(createBrowserMemoryHolder({
    tabs: () => service.list().flatMap(state => {
      const tab = service.get(state.id)
      return tab ? [tab] : []
    }),
    hiddenForMs: tabId => layout.hiddenForMs(tabId),
    hibernate: tabId => {
      const released = service.hibernate(tabId)
      if (released) log.info('browser tab hibernated', { tabId })
      return released
    },
  }), {
    budget: resolveBrowserMemoryBudget(process.env),
    /* 第三期:只量网页自己的渲染进程;桌面界面那一个(浮层层与它同一个进程)不算。 */
    sampleBytes: () => webPageBytesOf(app.getAppMetrics(), new Set([window.webContents.getOSProcessId()])),
    onTrim: (pressure, released) => { log.info('browser tabs hibernated under memory pressure', { pressure, released }) },
    onError: error => { log.warn('browser memory sample failed', undefined, error) },
  })

  log.info('browser host installed', {
    tabs: service.list().length,
    profiles: profiles.ids.length,
    defaultProfile: profiles.defaultProfile,
  })

  let disposed = false
  return {
    provider: created,
    agent,
    emitViewEvent(viewId, name, payload) {
      push({ kind: 'view-event', viewId, name, payload })
    },
    async dispose(): Promise<void> {
      if (disposed) return
      disposed = true
      offMemory()
      offCdpSettings()
      offProfiles()
      offIpc()
      popup.close()
      nativeFocus.dispose()
      /*
       * 菜单的推送口(K4)。排在 `offIpc()` 之后、别的一切之前:这一刻起菜单上
       * 点一下只记一行 debug,而菜单本身**不拆** —— 它是 `app` 级的,比这块地长命。
       */
      offMenuSender()
      if (!window.isDestroyed()) window.removeListener('blur', onWindowBlur)
      /*
       * 先把还悬着的每一问按拒结掉,**再**摘 provider:反过来的话那几条
       * `permissionResolved` 会打在一只已经 dispose 的 hub 上(它自己吞得掉,
       * 但页面那边等的 `callback` 就真的没人调了)。
       */
      permissions.dispose()
      for (const off of downloadsOff) off()
      downloadsOff.length = 0
      // 这几格分区不再跟着重套代理 —— 视图马上就要摘掉,而 `Session` 对象本身
      // 是 Electron 的(`fromPartition` 对同一个分区名永远交回同一个),留在策略
      // 的登记表里只会让下一次 `apply` 对着一批没人用的面空套。
      for (const off of proxyOff) off()
      proxyOff.length = 0
      // 先摘事件出口(登记由 `main.ts` 那一扇壳注销),再拆视图 —— 反过来的话
      // 视图销毁时那几条 `closed` 会往一条已经在拆的连接上写。
      provider?.dispose()
      provider = undefined
      for (const off of keymapOff.values()) off()
      keymapOff.clear()
      tabIdByContents.clear()
      layout.clear()
      popupWindows.dispose()
      service.dispose()
      log.info('browser host disposed')
    },
  }
}

/** 替 web_fetch 抓页的那块看不见的页面用的分区:不带 `persist:`,只在内存里,与用户的每一格身份都不相干(Agent 浏览器第三期)。 */
const FETCH_PARTITION = 'onething-web-fetch'

/**
 * `agent-render.ts` 要的那块看不见的页面:一扇不显示的离屏窗口(`offscreen: true` 才照常排版、跑 `requestAnimationFrame`,
 * 懒加载的内容才出得来),开在匿名分区里,不弹窗、不下载、不要任何权限、静音、帧率压到最低。用完就关。
 * 分区第一次用到时才建:UA 与用户的标签同一份判据,代理跟着设置走(与每一格身份同一个登记口,退订记进 `proxyOff`)。
 *
 * 防内网只按主机名拦(每一个请求,含跳转):不看响应的对端 IP —— 开着本机代理时每个响应的对端都是 127.0.0.1,按 IP 拦
 * 会把所有网页都拦掉。主机名是公网、DNS 却解到内网的那一种,由后端按最终网址再判一次(`capability-browser-web-fetch.ts`)。
 */
function createFetchSurfaces(proxyOff: (() => void)[]): AgentRenderer {
  let prepared: Session | undefined
  const blockedContents = new Set<number>()
  const partition = (): Session => {
    if (prepared) return prepared
    const created = session.fromPartition(FETCH_PARTITION)
    created.setUserAgent(userAgentPolicy.apply(created.getUserAgent()))
    created.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
    created.setPermissionCheckHandler(() => false)
    created.on('will-download', (event) => { event.preventDefault() })
    created.webRequest.onBeforeRequest((details, callback) => {
      const url = URL.parse(details.url)
      const allowed = url !== null && (url.protocol === 'data:' || url.protocol === 'blob:' || ((url.protocol === 'http:' || url.protocol === 'https:') && !namesInternalHost(url.hostname)))
      // 页里的子请求拦下就算了;主页面(含它自己的跳转)被拦 = 这一页整个不交回。
      if (!allowed && details.resourceType === 'mainFrame' && details.webContentsId !== undefined) blockedContents.add(details.webContentsId)
      callback({ cancel: !allowed })
    })
    const registration = shellProxyPolicy.register(created as unknown as ElectronProxySessionLike)
    proxyOff.push(() => { registration.unregister() })
    prepared = created
    return created
  }
  const surface = (): RenderSurface => {
    const window = new ElectronWindow({
      show: false,
      width: 1280,
      height: 900,
      webPreferences: { session: partition(), offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
    })
    const contents = window.webContents
    const id = contents.id
    contents.setAudioMuted(true)
    contents.setFrameRate(4)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    return {
      load: async (url) => {
        try {
          await contents.loadURL(url)
          return { ok: true }
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
      },
      url: () => (contents.isDestroyed() ? '' : contents.getURL()),
      title: () => (contents.isDestroyed() ? '' : contents.getTitle()),
      evaluate: async (code) => {
        if (contents.isDestroyed() || blockedContents.has(id)) return { ok: false }
        try {
          return { ok: true, value: await contents.executeJavaScript(code, false) as unknown }
        } catch {
          return { ok: false }
        }
      },
      blocked: () => blockedContents.has(id),
      destroy: () => {
        blockedContents.delete(id)
        if (!window.isDestroyed()) window.destroy()
      },
    }
  }
  return new AgentRenderer({ surface })
}
