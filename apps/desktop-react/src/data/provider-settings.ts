import type { StoreApi } from 'zustand/vanilla'
import type { AuthFlowState } from '../providers/auth'
import { chooseBackend } from './backends'
import type { AsyncSource, QueryFamily } from './kernel'
import { NextProviderSettings } from './next/provider-settings-next'


export type ProviderBilling = 'metered' | 'plan' | 'unpriced'

export interface ServiceProvider {
  readonly id: string
  readonly name: string
  readonly family: string
  readonly kind: 'apiKey' | 'subscription'
  readonly balance: boolean
  readonly billing: ProviderBilling
  readonly settings: string | null
  readonly enabled: boolean
  readonly configured: boolean | null
  readonly listed: boolean | null
  readonly baseUrl: { readonly value: string | null; readonly fallback: string } | null
  readonly custom: { readonly baseUrl: string; readonly thinkingWire: EndpointThinkingWire } | null
  readonly modelList: ServiceModelSource | null
  readonly shown: ServiceShownModels | null
}

export interface ServiceShownModels {
  readonly models: readonly string[]
  readonly defaultModel: string | null
}

export interface ServiceModelSource {
  readonly source: 'vendor' | 'catalog'
  readonly fetchedAt: number | null
  readonly refreshing: boolean
  readonly problem: 'no-credentials' | 'rejected' | 'unreachable' | 'failed' | 'empty' | 'unsupported' | null
  readonly httpStatus: number | null
}

export const ENDPOINT_THINKING_WIRES = ['none', 'reasoning_effort', 'enable_thinking', 'thinking_type', 'chat_template_kwargs'] as const

export type EndpointThinkingWire = (typeof ENDPOINT_THINKING_WIRES)[number]

export interface ServiceEndpointForm {
  readonly name: string
  readonly baseUrl: string
  readonly apiKey: string
  readonly thinkingWire: EndpointThinkingWire
}

export type ServiceThinkingLevel = 'off' | 'on' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface ServiceTokenPrice {
  readonly input: number
  readonly output: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
}

export interface ServicePrice extends ServiceTokenPrice {
  readonly longContext?: readonly (ServiceTokenPrice & { readonly aboveInputTokens: number })[]
}

export interface ServiceModel {
  readonly providerId: string
  readonly id: string
  readonly contextWindow: number | null
  readonly maxOutput: number | null
  readonly price: ServicePrice | null
  readonly reads: { readonly image: boolean; readonly document: boolean }
  readonly tools: boolean
  readonly draws: boolean
  readonly thinking: {
    readonly levels: readonly ServiceThinkingLevel[]
    readonly fallback: ServiceThinkingLevel
    readonly configured: ServiceThinkingLevel | null
  }
}

export interface ServiceCatalog {
  readonly providers: readonly ServiceProvider[]
  readonly models: readonly ServiceModel[]
  readonly customEndpoints: boolean
  readonly toggles: boolean
}

export interface ServiceFailure {
  readonly fault: 'invalid' | 'forbidden' | 'quota' | 'rate-limited'
  readonly at: number
}

export interface ServiceKey {
  readonly kind: 'apiKey'
  readonly id: string
  readonly providerId: string
  readonly label: string | null
  readonly last4: string
  readonly disabled: boolean
  readonly inUse?: boolean
  readonly failure?: ServiceFailure
}

export interface ServiceAccount {
  readonly kind: 'subscription'
  readonly id: string
  readonly providerId: string
  readonly account: string
  readonly needsLogin: boolean
  readonly disabled: boolean
  readonly inUse?: boolean
  readonly failure?: ServiceFailure
}

export type ServiceCredential = ServiceKey | ServiceAccount

export interface ServiceTier {
  readonly section: string
  readonly key: string
  readonly title: string
  readonly note: string
  readonly options: readonly { readonly value: string; readonly label: string }[]
  readonly value: string
}

export interface ServiceLimit {
  readonly window: 'fiveHour' | 'week' | 'month'
  readonly percent: number
  readonly resetsAt: number | null
}

export type ServiceBalance =
  | {
      readonly state: 'ok'
      readonly items: readonly { readonly currency: string; readonly total: string }[]
      readonly available: boolean
      readonly limits: readonly ServiceLimit[]
      readonly topUpUrl: string | null
    }
  | { readonly state: 'failed'; readonly failure: 'unauthorized' | 'http' | 'network' | 'timeout' | 'malformed' | 'other'; readonly httpStatus: number | null; readonly message: string }

export interface ProviderSettingsLive {
  readonly flows: Readonly<Record<string, AuthFlowState>>
  readonly balances: Readonly<Record<string, ServiceBalance>>
  readonly checking: Readonly<Record<string, true>>
  readonly poolErrors: Readonly<Record<string, string>>
}

export interface ProviderSettingsBackend {
  readonly catalog: QueryFamily<ServiceCatalog>
  readonly credentials: QueryFamily<readonly ServiceCredential[]>
  readonly tiers: QueryFamily<readonly ServiceTier[]>
  readonly live: StoreApi<ProviderSettingsLive>
  readonly keyWrites: AsyncSource
  readonly thinkingWrites: AsyncSource
  readonly tierWrites: AsyncSource
  readonly providerWrites: AsyncSource
  providerKey(kind: 'list' | 'address' | 'endpoint', providerId: string): string
  familyKey(familyId: string): string
  tierKey(spaceId: string, section: string): string
  poolKey(providerId: string): string
  rowKey(credentialId: string): string
  modelKey(providerId: string, modelId: string): string
  start(): void
  addKey(spaceId: string, providerId: string, secret: string, label: string): Promise<boolean>
  removeCredential(spaceId: string, providerId: string, credentialId: string): Promise<void>
  updateKey(spaceId: string, providerId: string, credentialId: string, patch: { readonly secret?: string; readonly label?: string }): Promise<boolean>
  revealKey(spaceId: string, providerId: string, credentialId: string): Promise<string | null>
  moveKey(spaceId: string, providerId: string, credentialId: string, to: number): Promise<void>
  checkBalance(spaceId: string, credentialId: string): Promise<void>
  signIn(spaceId: string, providerId: string, credentialId?: string): Promise<void>
  setSignInText(providerId: string, text: string): void
  submitSignInText(providerId: string): Promise<void>
  cancelSignIn(providerId: string): Promise<void>
  openSignInPage(providerId: string): Promise<void>
  logout(spaceId: string, providerId: string, credentialId: string): Promise<void>
  setThinking(spaceId: string, providerId: string, modelId: string, level: ServiceThinkingLevel | null): Promise<void>
  setTier(spaceId: string, tier: ServiceTier, value: string): Promise<void>
  refreshModels(spaceId: string, providerId: string): Promise<void>
  recheckModels(spaceId: string, providerId: string): Promise<void>
  setBaseUrl(spaceId: string, providerId: string, baseUrl: string): Promise<'saved' | 'invalid' | 'failed'>
  setFamilyEnabled(spaceId: string, familyId: string, providerIds: readonly string[], enabled: boolean): Promise<void>
  removeFamily(spaceId: string, familyId: string, providerIds: readonly string[]): Promise<void>
  addEndpoint(spaceId: string, form: ServiceEndpointForm): Promise<string | null>
  updateEndpoint(spaceId: string, providerId: string, form: Pick<ServiceEndpointForm, 'name' | 'baseUrl'> & Partial<Pick<ServiceEndpointForm, 'thinkingWire'>>): Promise<boolean>
  removeEndpoint(spaceId: string, providerId: string): Promise<void>
  setModelShown(spaceId: string, providerId: string, modelId: string, shown: boolean): Promise<void>
  setDefaultModel(spaceId: string, providerId: string, modelId: string): Promise<void>
  dispose(): void
}

const built: { current?: ProviderSettingsBackend } = {}

const nextProviderSettings = (): ProviderSettingsBackend => {
  built.current = new NextProviderSettings()
  return built.current
}

export function providerSettingsBackend(): ProviderSettingsBackend | undefined {
  return chooseBackend<ProviderSettingsBackend>({ next: nextProviderSettings })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => built.current?.dispose())
}
