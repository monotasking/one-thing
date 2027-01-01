/**
 * 能力的形状 —— 一个能力是什么、它可以被谁实现、按空间怎么选。
 *
 * 这一层不认识任何具体能力，也不认识任何 provider：能力自述交一个 `CapabilityManifest`，
 * 每家实现交一个 `CapabilityProvider`，注册表只按 id 字符串读写。
 *
 * 纯模块：不碰 node / settings / credentials。凭证与 fetch 都从 `CapabilityPorts` 进来。
 */

export type CapabilitySurface = 'tool' | 'ui' | 'pipeline'
export type CapabilityUsageUnit = 'request' | 'page' | 'char' | 'second'

export interface CapabilityManifest {
  readonly id: string
  readonly surface: CapabilitySurface
  readonly usageUnit: CapabilityUsageUnit
}

export type CapabilityCredential =
  | { readonly kind: 'provider'; readonly providerId: string }
  | { readonly kind: 'secret'; readonly name: string }
  /** 这个能力自己的钥匙放在本空间的设置里（`braveApiKey` 这类）。 */
  | { readonly kind: 'setting'; readonly key: string }

/** 一页在浏览器里跑完脚本之后的样子(整页 HTML 与跳转之后的网址)。 */
export interface ScriptedPage {
  readonly url: string
  readonly title: string
  readonly html: string
}

export interface CapabilityPorts {
  credential(spaceId: string, credential: CapabilityCredential): Promise<string | undefined>
  fetch(policy: string): typeof fetch
  readonly publicFetch: typeof fetch
  requirePublic(url: string): Promise<void>
  /**
   * 能跑页面脚本的浏览器(桌面的内置浏览器)此刻在不在。不在 = 靠它的那几家不可用。
   * 可选:只测纯抓取的替身可以不给。
   */
  hasScriptedPages?(): boolean
  /** 在一块看不见、不带登录状态的页面里打开网址,跑完脚本交回整页;失败抛 `PageFetchError`。 */
  scriptedPage?(url: string, signal: AbortSignal): Promise<ScriptedPage>
}

export interface CapabilityProvider<TImpl = unknown> {
  readonly capabilityId: string
  readonly providerId: string
  readonly priority: number
  readonly credential: CapabilityCredential | null
  isAvailable?(spaceId: string, ports: CapabilityPorts): boolean | Promise<boolean>
  create(spaceId: string, ports: CapabilityPorts): TImpl
}

export type CapabilitySelection = {
  readonly provider: string | 'auto'
}

export interface ResolveCapabilityInput {
  readonly capabilityId: string
  readonly spaceId: string
  readonly ports: CapabilityPorts
  readonly selection?: CapabilitySelection
}

export interface ResolvedCapability<TImpl = unknown> {
  readonly capability: CapabilityManifest
  readonly provider: CapabilityProvider<TImpl>
  readonly impl: TImpl
}

export type CapabilityResolveErrorCode =
  | 'unknown-capability'
  | 'unknown-provider'
  | 'credential-missing'
  | 'no-provider'
