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

export interface CapabilityPorts {
  credential(spaceId: string, credential: CapabilityCredential): Promise<string | undefined>
  fetch(policy: string): typeof fetch
  readonly publicFetch: typeof fetch
  requirePublic(url: string): Promise<void>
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
