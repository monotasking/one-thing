/**
 * 安全钳(方案 §2.2-7)—— 内嵌浏览器跑在**自己的**持久分区上,带自己的 UA、
 * 自己的权限策略、自己的导航白名单。
 *
 * ## 为什么不用 app UI 那个 defaultSession
 *
 * 三条,每条都是硬的:①持久 cookie / localStorage 要跨重启活着(登录才留得住),
 * 而 app 自己的 session 不该替一个陌生网站存东西;②app 的 CSP 会套在页面上;
 * ③UA / 权限 / 下载三样策略,浏览器与 app 要的是相反的两套 —— 浏览器要像 Chrome,
 * app 要什么都不许。
 *
 * ## 权限:一族问、其余拒(B3-a 起)
 *
 * B1-a 一律 `false`,理由是那时候壳里没有询问面 ——「今天壳里没有那张询问面,
 * `callback(true)` 会是一次谁都没看见的授权」。B3-a 把那张面建起来了
 * (`content/permission/WebPermissionCard.tsx`),于是「问」这条路第一次成立:
 * 哪一族能问、其余为什么一律拒、超时为什么按拒算,整段判词在 `permission.ts` 上。
 *
 * **没有注入 `ask` 的时候仍然全拒** —— 那是同一句话的另一半:没人能答的时候,
 * 唯一诚实的答案就是不。既有的每一份替身 session(单测)因此行为逐字不变。
 *
 * ## `setPermissionCheckHandler` 仍然一律 `false`(留账)
 *
 * 那一口是**同步**的检查面(`navigator.permissions.query()` 之类),它只答得出
 * 真 / 假两档,答不出「会问你一下」。答真 = 在没问任何人之前先说已经准了(那正是
 * 上面那句话禁的);答假 = 页面 `query()` 读到 `denied`,而它真去要的时候我们照样
 * 会弹一问。两害相权取后者:一次对页面保守的说法,好过一次对用户的静默授权。
 * 真解是 Electron 那一口能答三档,今天不能 —— 记在这里,不在这里将就。
 *
 * ## 零 electron import(DIP)
 *
 * `session.fromPartition` 由调用方注入 —— 于是这只文件在 vitest 里测得动
 * (`createShellHostPorts` 的前车之鉴:一旦顶层 `import { … } from 'electron'`,
 * 整棵测试树就只能靠 mock 电梯)。
 */

import { DEFAULT_BROWSER_PROFILE_ID } from '@shared/ipc/settings'
import { userAgentPolicy } from './user-agent.js'
import { decideWebPermission } from './permission.js'

/**
 * 一格 profile 的持久分区名。
 *
 * **出厂那一格的 id 住在契约层**(`@shared/ipc/settings` 的
 * `DEFAULT_BROWSER_PROFILE_ID`,B3-b):名册、defaults、壳、主进程四边要同一个串,
 * 而这只文件不该是那个产地 —— 它只是把 id 折成分区名的那一手。
 */
export const DEFAULT_BROWSER_PROFILE = DEFAULT_BROWSER_PROFILE_ID

export function browserPartitionFor(profile: string): string {
  return `persist:browser-${profile}`
}

/** Electron 交给权限处理器的那第四格(它才知道是**谁**在问)。 */
export interface BrowserPermissionDetails {
  readonly requestingUrl?: string
  readonly securityOrigin?: string
}

/** Electron `Session` 上这只文件用到的那几口。 */
export interface BrowserSessionLike {
  getUserAgent(): string
  setUserAgent(userAgent: string): void
  /**
   * 把这个分区里的东西全部清掉(B3-b 删身份那一步)。
   *
   * **不给 `options`**:删一格身份的意思就是「这套登录态整个不要了」,而
   * `clearStorageData({storages:[…]})` 那张表是一份会随 Electron 版本变的
   * 枚举 —— 少列一格就是留下一半(cookie 清了、IndexedDB 里的 refresh token
   * 还在)。缺省那一档清全部,那正是这一格要的语义。
   */
  clearStorageData(): Promise<void>
  setPermissionRequestHandler(
    handler:
      | ((
          webContents: unknown,
          permission: string,
          callback: (granted: boolean) => void,
          details?: BrowserPermissionDetails,
        ) => void)
      | null,
  ): void
  setPermissionCheckHandler(handler: (() => boolean) | null): void
}

export type BrowserSessionFactory = (partition: string) => BrowserSessionLike

/**
 * 问一次网页权限,答一个准不准。缺席 = 这台宿主答不出 = 一律拒(判词在文件头)。
 *
 * `webContents` 原样带出去:policy 不认识 tab,把它折成 tabId 是装配点的活
 * (它手上才有那张「哪片视图属于哪一格」的表)。
 */
export type BrowserPermissionAsk = (request: {
  readonly webContents: unknown
  readonly permission: string
  readonly origin: string
}) => Promise<boolean>

/**
 * 一格分区刚建出来,**把它交给这个进程的代理策略**(2026-09-12)。
 *
 * 答的是「回放落地」的那个 promise —— 判词整段在 `electron/network-proxy.ts`
 * 的文件头上;一句话:`setProxy` 是异步的,回放没落地就发第一发请求 =
 * **直连一发**,在只有代理能出网的网络上那一发不是慢,是失败,而且泄露直连 IP
 * (旧壳 `whenBrowserPartitionReady` 的判例,原样搬过来)。
 *
 * 端口收的是 `BrowserSessionLike`(这只文件认识的那一片),而不是一个带
 * `setProxy` 的形状 —— 分区策略不该认识代理的词汇,装配点手上才有真的 `Session`。
 */
export interface BrowserProxyPort {
  register(session: BrowserSessionLike): Promise<void>
}

export interface BrowserSessionPolicyOptions {
  /** 可询问的那一族走它。缺席 = 全拒。 */
  readonly ask?: BrowserPermissionAsk
  /**
   * 代理策略。**缺席 = 这台宿主不管代理**(单测与老装配点照旧:`ready()` 立刻
   * 答应,行为与从前逐字相同)。
   */
  readonly proxy?: BrowserProxyPort
  /**
   * 一格分区第一次建出来那一刻。装配点拿它挂 `will-download` ——
   * **每个 profile 各挂一次**(多 profile 是 B3 的账,这条缝先留对)。
   */
  readonly onSession?: (session: BrowserSessionLike, partition: string) => void
}

/**
 * 请求来自哪儿。`details` 缺席 / 拼不出主机名时答空串 —— 卡上那句话据它分档
 * (空 = 只说「这个网页」,不编一个来源出来)。
 */
export function originOfPermissionRequest(details: BrowserPermissionDetails | undefined): string {
  const raw = details?.securityOrigin || details?.requestingUrl || ''
  if (!raw) return ''
  try {
    return new URL(raw).origin
  } catch {
    return raw
  }
}

/**
 * 视图的 `webPreferences`。四格全是**关掉能力**:
 *
 *   · `sandbox: true` —— 渲染进程进 OS 沙箱;
 *   · `contextIsolation: true` —— 页面脚本与任何注入上下文隔离;
 *   · `nodeIntegration: false` —— 页面里没有 `require`;
 *   · **无 preload** —— 一个都不注入。B3 的元素拾取走 `executeJavaScript`
 *     的一次性注入(用完即走),不是常驻 preload:常驻的那一份是每一个页面
 *     永远带着的一把钥匙。
 */
export interface BrowserViewPreferences {
  readonly session: BrowserSessionLike
  readonly sandbox: true
  readonly contextIsolation: true
  readonly nodeIntegration: false
}

export class BrowserSessionPolicy {
  private readonly fromPartition: BrowserSessionFactory
  private readonly options: BrowserSessionPolicyOptions
  private readonly sessions = new Map<string, BrowserSessionLike>()
  /** 每格分区一份「代理回放落地了没有」。`ready(profile)` 就是它的读口。 */
  private readonly readiness = new Map<string, Promise<void>>()

  constructor(fromPartition: BrowserSessionFactory, options: BrowserSessionPolicyOptions = {}) {
    this.fromPartition = fromPartition
    this.options = options
  }

  /**
   * 取(必要时初始化)一格 profile 的 session。
   *
   * **UA 必须在这个分区上建出任何 `WebContentsView` 之前设好** —— `setUserAgent`
   * 对已经建好的 WebContents 不生效(Electron d.ts 上写着)。所以取 session 这一
   * 步就是设策略那一步,调用方拿到的永远是已经配好的那一个。
   */
  sessionFor(profile: string = DEFAULT_BROWSER_PROFILE): BrowserSessionLike {
    const partition = browserPartitionFor(profile)
    const existing = this.sessions.get(partition)
    if (existing) return existing

    const created = this.fromPartition(partition)
    // UA 那条判据只有 `user-agent.ts` 一份实现 —— 这里接上它,不重写一遍正则。
    created.setUserAgent(userAgentPolicy.apply(created.getUserAgent()))
    created.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const ask = this.options.ask
      if (!ask || decideWebPermission(permission) !== 'ask') {
        callback(false)
        return
      }
      /*
       * 问出去的那一发**必须有一个答案落回 `callback`**:不调它,页面那边就永远
       * 悬着(`getCurrentPosition` 的两个回调一个都不来)。所以连 `ask` 自己炸了
       * 都要兜一句拒 —— 一次拒是一个说得出口的结局,一次永远不回不是。
       */
      void ask({ webContents, permission, origin: originOfPermissionRequest(details) })
        .then(allow => { callback(allow) })
        .catch(() => { callback(false) })
    })
    created.setPermissionCheckHandler(() => false)
    /*
     * **代理在这一拍登记**,而不是在装配点事后补一遍:分区是懒建的(一格 tab
     * 第一次被看见那一刻才建),而「最后一次 apply」可能早就过去了。登记 = 当场
     * 回放,回放的 promise 记成这一格的 `ready` —— 第一发 `loadURL` 等它。
     *
     * **回放砸了也要让 `ready` 落地**(`then(…, …)` 两边都收):一次套不上代理的
     * 后果是「这一格直连」,而让它永远等下去的后果是「这一格永远白屏」—— 后者更坏,
     * 而且它把一个网络问题变成一次看不出原因的挂起。
     */
    const replay = this.options.proxy?.register(created)
    if (replay) this.readiness.set(partition, replay.then(() => {}, () => {}))
    this.sessions.set(partition, created)
    this.options.onSession?.(created, partition)
    return created
  }

  /**
   * 这一格身份的代理回放落地了没有。**第一发 `loadURL` 之前必须等它**(判词在
   * `BrowserProxyPort` 上)。
   *
   * 没登记过 = 立刻答应。这不是一条侥幸:建视图那一步走的是
   * `webPreferencesFor` → `sessionFor`,所以任何一格真的会去加载的 tab,它的分区
   * 在这一问之前**一定**已经建出来并登记过了。
   */
  ready(profile: string = DEFAULT_BROWSER_PROFILE): Promise<void> {
    return this.readiness.get(browserPartitionFor(profile)) ?? Promise.resolve()
  }

  /**
   * 把一格 profile 的分区整个清掉(删身份的第二步)。
   *
   * **顺序是硬的**:调用方必须先把这一格身份的 tab 全关掉,再调这一句 ——
   * 一片还活着的 `WebContentsView` 会在清完之后**当场把它正看着的那一页的
   * cookie 重新写回去**(页面还在跑,一次 `fetch` 就够),于是「清掉了」
   * 变成「清掉了一半」。判据与它的反证都在 `profiles.ts` 的 reconciler 上。
   *
   * 没建过这个分区的 session 也照样建出来清一次:账本上有过这一格身份,
   * 盘上就可能有它的数据(上一次启动建过),不建就清不着。
   *
   * 清完**不从表里摘**:`session.fromPartition` 对同一个分区名交回的是**同一个**
   * `Session` 对象,摘掉之后下一次 `sessionFor` 会把 UA / 权限 / `onSession`
   * (装配点在那里挂 `will-download`)**再挂一遍** —— 一次下载两条监听、
   * 两个序号。清的是盘上的数据,不是这只表里的登记。
   */
  async clear(profile: string): Promise<void> {
    const partition = browserPartitionFor(profile)
    const existing = this.sessions.get(partition)
    await (existing ?? this.fromPartition(partition)).clearStorageData()
  }

  webPreferencesFor(profile: string = DEFAULT_BROWSER_PROFILE): BrowserViewPreferences {
    return {
      session: this.sessionFor(profile),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    }
  }
}

/**
 * `will-navigate` 的白名单:**只放 http(s) 与 `about:blank`**。
 *
 * 别的 scheme 一律拦下 —— `file://` 能读这台机器上的任何文件,`mailto:` /
 * 自定义 scheme 会把请求交给别的应用(旧壳那条 `shell.openExternal` 正是
 * 「误拖一个文件就被系统打开」那条判例的产地)。拦下 = 什么都不发生,不是
 * 「交给系统浏览器」:一个网页把用户悄悄踢出 app,是它自己就不该做到的事。
 */
export function isAllowedNavigation(url: string): boolean {
  if (url === 'about:blank') return true
  return /^https?:\/\//i.test(url)
}

/**
 * `setWindowOpenHandler` 的判决。
 *
 * `target=_blank` / `window.open` / ⌘-click 要的是**一格新 tab** 或**一扇弹窗**,不是系统浏览器
 * ——一次搜索结果的点击逃出 app,内嵌浏览器就算坏了。所以 http(s) 交给 service,其余 `deny`
 * 并且**不外开**(理由同 `isAllowedNavigation`)。
 *
 * ## `keepOpener`:前台开的接住 Chromium 自己建的那份 webContents(12-30)
 *
 * 从前一律 `deny` 再由我们 `loadURL` 一格新的 —— 新那一格与开它的页面没有任何关系,
 * `window.opener` 是 `null`,第三方登录弹窗(谷歌、Apple、GitHub……)交不回结果。前台那两种
 * 开法(`new-window` / `foreground-tab`)因此答 `allow`,Chromium 建好的子窗口原样收下,
 * opener、表单 POST 体、身份(session)都由 Chromium 带过去。
 *
 * ## `popup`:带尺寸开的是一扇浮动小窗(12-31)
 *
 * `window.open(url, name, 'width=…')` 的 disposition 是 `new-window`,登录弹窗都这样开。
 * 它做成浮在主窗口上方的小窗口(`popup-window.ts`),开它的页面留在原地、一直可见;
 * 不带尺寸的新窗口(`foreground-tab`)照旧收进一格 tab。`name` 是窗口名,同名合并用。
 *
 * **后台开(⌘-click)照旧 deny + 惰性 tab**:那一格按设计不建视图(2026-09-12 的报障:
 * 后台十几格 YouTube 在烧进程),⌘-click 的链接也从来不要 opener。
 *
 * `about:blank` 只在 `keepOpener` 那一支放行:`window.open('')` 再由开它的页面改 `location`,
 * 是不少登录库的开法 —— 没有 opener 的空白页毫无用处,所以后台那支照拒。
 */
export type WindowOpenDecision =
  | {
    readonly kind: 'tab'
    readonly url: string
    readonly background: boolean
    readonly keepOpener: boolean
    readonly popup: boolean
    readonly name?: string
  }
  | { readonly kind: 'deny'; readonly url: string }

function windowNameOf(frameName: string | undefined): { name?: string } {
  if (!frameName || frameName.startsWith('_')) return {}
  return { name: frameName }
}

export function decideWindowOpen(url: string, disposition?: string, frameName?: string): WindowOpenDecision {
  const background = disposition === 'background-tab'
  const popup = disposition === 'new-window'
  if (/^https?:\/\//i.test(url)) {
    return { kind: 'tab', url, background, keepOpener: !background, popup, ...windowNameOf(frameName) }
  }
  if ((url === 'about:blank' || url === '') && !background) {
    return { kind: 'tab', url: 'about:blank', background: false, keepOpener: true, popup, ...windowNameOf(frameName) }
  }
  return { kind: 'deny', url }
}
