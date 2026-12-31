/**
 * **网页开的登录弹窗 = 一扇浮在主窗口上方的小窗口**(12-31,用户拍定「做成浮动小窗」)。
 *
 * ## 为什么不再做成一格 tab
 *
 * #42 把前台弹窗收进一格 tab,opener 不断了、登录能交回结果,但 12-31 真机:谷歌登完,
 * 一格空白的跳转页留着,要手动切回 x.com 再关掉。两件事叠在一起:
 *
 * 1. **同名弹窗被拆成两扇**:谷歌先用一个窗口名开 `gsi/select`,再用**同一个名字**开账号页,
 *    本意是在同一扇里跳过去;登录页带 COOP,Chromium 把弹窗与开它的页面切开,第二次按名字
 *    找不到第一扇,于是又开一扇。第一扇留下、开它的页面也关不掉它(切开之后它拿到的引用
 *    读出来就是「已关」)。云端 Electron 45 实验复现,脚本在任务笔记 `experiments/`。
 * 2. **做成 tab 就把开它的页面藏起来了**:弹窗那格一激活,x.com 那格就看不见,登完人得自己切回去。
 *
 * Chrome 的做法是弹窗是单独一扇小窗,开它的页面一直在原地、一直可见。这里照做:带尺寸开的
 * 弹窗(`disposition === 'new-window'`)答 Electron `allow` + `overrideBrowserWindowOptions`,
 * Electron 自己建一扇 `BrowserWindow` 装下 Chromium 的子窗口 webContents —— opener、POST 体、
 * 身份(session)全由 Chromium 带过去;页面 `window.close()` 时 Electron 自己把这扇关掉。
 *
 * ## 同名合并
 *
 * 真浏览器里同名的第二次打开 = 在同一扇里换地址。所以「同一个开它的人 + 同一个窗口名」再来
 * 一扇时,旧的那扇关掉,新的那扇放在旧那扇的位置上。没名字的、`_blank` 的各开各的。
 *
 * ## 安全
 *
 * 小窗口没有地址栏,所以**标题永远以网址的域名打头**(`accounts.google.com — 页面标题`),
 * 页面改不了这一段:钓鱼页冒充登录框时,人至少看得见它真在哪个站。导航照 tab 的白名单走
 * (只放 http(s) 与 `about:blank`)。
 *
 * ## 零 electron import
 *
 * 窗口是 Electron 建的,这里只收**结构化的那一片**,于是 vitest 里测得动(同目录别的文件
 * 同一条纪律)。
 */

import { decideWindowOpen, isAllowedNavigation } from './session-policy.js'

export interface PopupRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 弹窗 webContents 上用到的那一片。 */
export interface PopupContentsLike {
  on(event: string, listener: (...args: never[]) => void): unknown
  getURL(): string
  getTitle(): string
  setWindowOpenHandler(handler: (details: PopupOpenDetails) => PopupOpenResponse): void
}

/** Electron 建好的那扇 `BrowserWindow` 上用到的那一片。 */
export interface PopupWindowLike {
  readonly id: number
  readonly webContents: PopupContentsLike
  isDestroyed(): boolean
  close(): void
  focus(): void
  setTitle(title: string): void
  getBounds(): PopupRect
  setBounds(bounds: Partial<PopupRect>): void
  on(event: 'closed', listener: () => void): unknown
}

export interface PopupParentLike {
  isDestroyed(): boolean
  getBounds(): PopupRect
}

export interface PopupOpenDetails {
  readonly url: string
  readonly disposition?: string
  readonly frameName?: string
  readonly features?: string
}

export type PopupOpenResponse =
  | { readonly action: 'deny' }
  | { readonly action: 'allow'; readonly outlivesOpener: true; readonly overrideBrowserWindowOptions: PopupWindowOptions }

/** 交给 Electron 的那几格(它与 `window.open` 的 features 合并时,这几格说了算)。 */
export interface PopupWindowOptions {
  readonly parent: unknown
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly show: true
  readonly autoHideMenuBar: true
  readonly minimizable: false
  readonly fullscreenable: false
  readonly title: string
}

export interface PopupAdoptInfo {
  /** 开它的那一格 tab(嵌套弹窗也记最初那一格:弹窗里点出来的普通链接开在它旁边)。 */
  readonly openerTabId: string
  /** 同名合并的「开它的人」:tab 开的是 tab id,弹窗里再开的是那扇弹窗。 */
  readonly openerKey: string
  readonly frameName?: string
  readonly profile: string
}

export interface PopupLog {
  info(msg: string, fields?: Record<string, unknown>): void
}

export interface PopupWindowsDeps {
  /** 主窗口:弹窗挂在它下面(跟着它动、永远在它上方),位置按它居中。 */
  readonly parent: PopupParentLike & object
  readonly log?: PopupLog
  /** 弹窗里点出来的普通新 tab 链接(⌘-click、`target=_blank` 不带尺寸)交回 service 开 tab。 */
  readonly openTab?: (openerTabId: string, url: string, background: boolean, profile: string) => void
  /** 同一个开它的人开得太快就拒(与 tab 那条配额同一个判据,由 service 给)。 */
  readonly admit?: (openerKey: string, url: string) => boolean
}

/** 网页没给尺寸时的缺省大小,与常见登录弹窗相当。 */
export const POPUP_DEFAULT_SIZE = { width: 500, height: 640 } as const
const POPUP_MIN = { width: 260, height: 200 } as const

/** 窗口名里「没有名字」的两种写法。 */
function namedOrUndefined(frameName: string | undefined): string | undefined {
  if (!frameName || frameName === '_blank' || frameName === '_self' || frameName === '_top' || frameName === '_parent') return undefined
  return frameName
}

/** 只读 `width` / `height` 两格,别的(left / top / toolbar…)不认:位置由我们按主窗口居中。 */
export function popupSizeFromFeatures(features: string | undefined): { width: number; height: number } {
  const size: { width: number; height: number } = { ...POPUP_DEFAULT_SIZE }
  for (const part of (features ?? '').split(',')) {
    const [rawKey, rawValue] = part.split('=')
    const key = rawKey?.trim().toLowerCase()
    const value = Number.parseInt((rawValue ?? '').trim(), 10)
    if (!Number.isFinite(value) || value <= 0) continue
    if (key === 'width' || key === 'innerwidth') size.width = value
    if (key === 'height' || key === 'innerheight') size.height = value
  }
  return size
}

/** 弹窗标题:域名打头,页面改不了这一段(见文件头「安全」)。 */
export function popupTitle(url: string, pageTitle: string): string {
  const host = URL.canParse(url) ? new URL(url).host : ''
  const page = pageTitle.trim()
  if (!host) return page || 'Popup'
  return page && page !== host && page !== url ? `${host} — ${page}` : host
}

function mergeKey(openerKey: string, frameName: string): string {
  return `${openerKey}\u0000${frameName}`
}

export class PopupWindows {
  private readonly deps: PopupWindowsDeps
  /** 开着的每一扇:id → 它的登记信息。 */
  private readonly open = new Map<number, { readonly window: PopupWindowLike; readonly info: PopupAdoptInfo; readonly key?: string }>()
  /** 同名合并表:开它的人 + 窗口名 → 那扇窗的 id。 */
  private readonly byName = new Map<string, number>()
  private disposed = false

  constructor(deps: PopupWindowsDeps) {
    this.deps = deps
  }

  get count(): number { return this.open.size }

  /**
   * `setWindowOpenHandler` 那一拍要答给 Electron 的窗口参数:尺寸照网页要的(夹在主窗口里),
   * 位置在主窗口正中。
   */
  windowOptions(features: string | undefined): PopupWindowOptions {
    const wanted = popupSizeFromFeatures(features)
    const parent = this.deps.parent.isDestroyed() ? undefined : this.deps.parent.getBounds()
    const maxWidth = parent ? Math.max(POPUP_MIN.width, parent.width - 40) : wanted.width
    const maxHeight = parent ? Math.max(POPUP_MIN.height, parent.height - 40) : wanted.height
    const width = Math.min(Math.max(wanted.width, POPUP_MIN.width), maxWidth)
    const height = Math.min(Math.max(wanted.height, POPUP_MIN.height), maxHeight)
    const x = parent ? Math.round(parent.x + (parent.width - width) / 2) : 0
    const y = parent ? Math.round(parent.y + (parent.height - height) / 2) : 0
    return {
      parent: this.deps.parent,
      x, y, width, height,
      show: true,
      autoHideMenuBar: true,
      minimizable: false,
      fullscreenable: false,
      title: '',
    }
  }

  /**
   * Electron 建好了那扇窗(`did-create-window`):登记、接线、做同名合并。
   */
  adopt(window: PopupWindowLike, info: PopupAdoptInfo): void {
    if (this.disposed) {
      try { window.close() } catch { /* 已经没了 */ }
      return
    }
    const name = namedOrUndefined(info.frameName)
    const key = name ? mergeKey(info.openerKey, name) : undefined
    const previousId = key ? this.byName.get(key) : undefined
    const previous = previousId !== undefined ? this.open.get(previousId) : undefined

    this.open.set(window.id, { window, info, ...(key ? { key } : {}) })
    if (key) this.byName.set(key, window.id)
    this.wire(window, info)

    const url = window.webContents.getURL()
    this.deps.log?.info('browser popup window opened', {
      popup: window.id,
      openerTabId: info.openerTabId,
      host: URL.canParse(url) ? new URL(url).host : '',
      named: name !== undefined,
      replaces: previous ? previous.window.id : undefined,
    })

    if (previous && !previous.window.isDestroyed()) {
      // 新的那扇站到旧那扇的位置上,再关旧的 —— 人看到的是「同一扇换了一页」。
      try { window.setBounds(previous.window.getBounds()) } catch { /* 拿不到就留在居中处 */ }
      this.deps.log?.info('browser popup window merged', { closed: previous.window.id, kept: window.id })
      try { previous.window.close() } catch { /* 已经没了 */ }
    }
  }

  /** 关掉全部(宿主拆除时)。幂等。 */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const { window } of [...this.open.values()]) {
      try { if (!window.isDestroyed()) window.close() } catch { /* 已经没了 */ }
    }
    this.open.clear()
    this.byName.clear()
  }

  private wire(window: PopupWindowLike, info: PopupAdoptInfo): void {
    const wc = window.webContents
    const retitle = (): void => {
      if (window.isDestroyed()) return
      try { window.setTitle(popupTitle(wc.getURL(), wc.getTitle())) } catch { /* 窗已经没了 */ }
    }
    retitle()
    // 页面自己的标题只能跟在域名后面(见文件头「安全」)。
    wc.on('page-title-updated', ((event: { preventDefault(): void }) => {
      event.preventDefault()
      retitle()
    }) as never)
    wc.on('did-navigate', (() => { retitle() }) as never)
    wc.on('did-navigate-in-page', (() => { retitle() }) as never)
    wc.on('will-navigate', ((event: { preventDefault(): void }, url: string) => {
      if (!isAllowedNavigation(url)) event.preventDefault()
    }) as never)
    // ⌘W / Ctrl+W 关这一扇:应用菜单的加速键不在这扇窗上生效(它们只画不注册)。
    wc.on('before-input-event', ((event: { preventDefault(): void }, input: { type?: string; key?: string; meta?: boolean; control?: boolean; alt?: boolean; shift?: boolean }) => {
      if (input.type !== 'keyDown' || input.alt || input.shift) return
      if ((input.key === 'w' || input.key === 'W') && (input.meta || input.control)) {
        event.preventDefault()
        window.close()
      }
    }) as never)
    // 弹窗里再开弹窗(登录页常这样跳):同一条规矩,开它的人记成这扇弹窗。
    wc.setWindowOpenHandler(details => this.decideNested(window, info, details))
    wc.on('did-create-window', ((child: PopupWindowLike, details: { frameName?: string }) => {
      this.adopt(child, {
        openerTabId: info.openerTabId,
        openerKey: `popup:${window.id}`,
        ...(details?.frameName ? { frameName: details.frameName } : {}),
        profile: info.profile,
      })
    }) as never)
    window.on('closed', () => { this.forget(window.id) })
  }

  private decideNested(window: PopupWindowLike, info: PopupAdoptInfo, details: PopupOpenDetails): PopupOpenResponse {
    const decision = decideWindowOpen(details.url, details.disposition, details.frameName)
    if (decision.kind !== 'tab') return { action: 'deny' }
    const openerKey = `popup:${window.id}`
    if (this.deps.admit && !this.deps.admit(openerKey, decision.url)) return { action: 'deny' }
    if (decision.popup) {
      return { action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: this.windowOptions(details.features) }
    }
    // 不带尺寸的新窗口 / ⌘-click:照旧开 tab(没有 opener,与从前同一条路)。
    if (decision.url !== 'about:blank') this.deps.openTab?.(info.openerTabId, decision.url, decision.background, info.profile)
    return { action: 'deny' }
  }

  private forget(id: number): void {
    const entry = this.open.get(id)
    if (!entry) return
    this.open.delete(id)
    if (entry.key && this.byName.get(entry.key) === id) this.byName.delete(entry.key)
    this.deps.log?.info('browser popup window closed', { popup: id, openerTabId: entry.info.openerTabId })
  }
}
