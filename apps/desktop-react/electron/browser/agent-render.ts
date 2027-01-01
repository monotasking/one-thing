/**
 * Agent 浏览器第三期:替 web_fetch 抓一页要跑脚本才出内容的网页(新后端 `browser` 扩展的 `fetch` 请求)。
 *
 * **它不是标签页**:不进标签栏、不进任何一扇窗、用户看不见,也不用用户的登录状态 —— 开在一个匿名的内存分区里
 * (不带 `persist:`,关了 app 就没了),打开、等脚本跑完、取整页 HTML、关掉,一次一用。用户的标签与登录一格都不碰。
 * 正文怎么取、转不转 Markdown 是后端的事(与本机抓取同一套),这里只交 HTML。
 *
 * 防内网:后端先判过网址是公网;这里在请求这一层再拦一次(页面自己跳转、页里的子请求都算),按主机名拦本机、内网名字和
 * 内网地址的字面量;主页面被拦就答 `blocked`。最终落脚的网址后端再按 DNS 判一次。
 *
 * 零 electron import:看不见的那块页面由 `RenderSurfaceFactory` 注入(真实现在 `index.ts`),所以等待与判词在 vitest 里量得到。
 */

/** 一块看不见的页面(真实现是一扇不显示的离屏窗口)。 */
export interface RenderSurface {
  /** 开始加载;加载结束(成功或失败)时落地,失败答错误说明。 */
  load(url: string): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>
  url(): string
  title(): string
  evaluate(code: string): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }>
  /** 请求那一层拦下了内网地址。 */
  blocked(): boolean
  destroy(): void
}

export type RenderSurfaceFactory = () => RenderSurface

export interface AgentFetched {
  readonly url: string
  readonly title: string
  readonly html: string
}

export type AgentFetchOutcome =
  | { readonly kind: 'page'; readonly page: AgentFetched }
  | { readonly kind: 'problem'; readonly problem: 'bad-url' | 'blocked' | 'load-failed' | 'timeout' }

/** 一页最多等多久(后端那一侧最多等 30 秒,这里要先交回)。 */
export const RENDER_WAIT_MS = 20_000
/** 加载完之后看正文还在不在变:每隔这么久量一次字数。 */
export const RENDER_SETTLE_POLL_MS = 500
/** 加载完之后最多再等这么久让脚本把内容画出来。 */
export const RENDER_SETTLE_MAX_MS = 6_000
/** 同时最多开几块看不见的页面;多出来的排队。 */
export const RENDER_CONCURRENCY = 2
/** 交回的 HTML 最多这么多字(正文转 Markdown 之后远比这少)。 */
export const RENDER_HTML_LIMIT_CHARS = 4_000_000

const TEXT_SIZE_SCRIPT = '(() => (document.body && document.body.innerText || "").length)()'
const HTML_SCRIPT = '(() => document.documentElement ? document.documentElement.outerHTML : "")()'

export interface AgentRendererDeps {
  readonly surface: RenderSurfaceFactory
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
}

const realSleep = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })

export class AgentRenderer {
  readonly #deps: AgentRendererDeps
  readonly #sleep: (ms: number) => Promise<void>
  readonly #now: () => number
  #running = 0
  readonly #waiting: (() => void)[] = []

  constructor(deps: AgentRendererDeps) {
    this.#deps = deps
    this.#sleep = deps.sleep ?? realSleep
    this.#now = deps.now ?? Date.now
  }

  async fetchPage(address: string): Promise<AgentFetchOutcome> {
    const url = URL.parse(address)
    if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '') return { kind: 'problem', problem: 'bad-url' }
    if (namesInternalHost(url.hostname)) return { kind: 'problem', problem: 'blocked' }
    await this.#slot()
    try {
      return await this.#render(url.href)
    } finally {
      this.#running -= 1
      this.#waiting.shift()?.()
    }
  }

  async #slot(): Promise<void> {
    if (this.#running < RENDER_CONCURRENCY) {
      this.#running += 1
      return
    }
    await new Promise<void>(resolve => { this.#waiting.push(resolve) })
    this.#running += 1
  }

  async #render(url: string): Promise<AgentFetchOutcome> {
    const deadline = this.#now() + RENDER_WAIT_MS
    const surface = this.#deps.surface()
    try {
      const loaded = await Promise.race([
        surface.load(url),
        this.#sleep(RENDER_WAIT_MS).then(() => 'timeout' as const),
      ])
      if (surface.blocked()) return { kind: 'problem', problem: 'blocked' }
      if (loaded === 'timeout') return { kind: 'problem', problem: 'timeout' }
      if (!loaded.ok) return { kind: 'problem', problem: 'load-failed' }
      await this.#settle(surface, Math.min(deadline, this.#now() + RENDER_SETTLE_MAX_MS))
      if (surface.blocked()) return { kind: 'problem', problem: 'blocked' }
      const html = await surface.evaluate(HTML_SCRIPT)
      if (!html.ok || typeof html.value !== 'string' || html.value === '') return { kind: 'problem', problem: 'load-failed' }
      return { kind: 'page', page: { url: surface.url() || url, title: surface.title(), html: html.value.slice(0, RENDER_HTML_LIMIT_CHARS) } }
    } finally {
      surface.destroy()
    }
  }

  /** 等脚本把内容画出来:正文字数连续两次不变(而且不是零)就算好了,到点也停。 */
  async #settle(surface: RenderSurface, until: number): Promise<void> {
    let last = -1
    let steady = 0
    while (this.#now() < until) {
      await this.#sleep(RENDER_SETTLE_POLL_MS)
      const size = await surface.evaluate(TEXT_SIZE_SCRIPT)
      const chars = size.ok && typeof size.value === 'number' ? size.value : 0
      steady = chars > 0 && chars === last ? steady + 1 : 0
      if (steady >= 2) return
      last = chars
    }
  }
}

const INTERNAL_NAME = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/i

/**
 * 主机名是不是本机 / 内网(按字面判:名字、IPv4 / IPv6 字面量)。DNS 解析出内网地址的那一种由后端按最终网址再判。
 * 判据照新后端 `capability-local-address.ts` 抄的一份(旧世界不引新世界的包)。
 */
export function namesInternalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (host === '') return true
  if (/^[\d.]+$/.test(host) || host.includes(':')) return isInternalAddress(host)
  return !host.includes('.') || INTERNAL_NAME.test(host)
}

/** 一个 IP 地址是不是本机 / 内网 / 保留段(认不出的一律当内网)。 */
export function isInternalAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, '')
  const v4 = ipv4Of(ip)
  if (v4 !== null) return internalV4(v4)
  if (!ip.includes(':')) return true
  const mapped = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1]
  if (mapped !== undefined) return isInternalAddress(mapped)
  const head = Number.parseInt(ip.split(':')[0] || '0', 16)
  // 只有 2000::/3 是公网单播;其余(::1、fc00::/7、fe80::/10、组播……)都不是。2001:db8::/32 是文档段。
  if (Number.isNaN(head) || head < 0x2000 || head > 0x3fff) return true
  return ip.startsWith('2001:db8:') || ip.startsWith('2001:0db8:')
}

function ipv4Of(ip: string): number[] | null {
  const parts = ip.split('.')
  if (parts.length !== 4 || !parts.every(part => /^\d{1,3}$/.test(part))) return null
  const octets = parts.map(Number)
  return octets.every(octet => octet <= 255) ? octets : null
}

function internalV4([a = 0, b = 0, c = 0]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && c === 100) return true
  if (a === 203 && b === 0 && c === 113) return true
  return false
}
