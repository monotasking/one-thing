import type { ModelInfo, Provider } from '@onething/backend-next/provider'

export class UnknownProviderError extends Error {
  constructor(readonly spaceId: string, readonly providerId: string) {
    super(`服务商「${providerId}」现在用不了:接它的扩展停用了或没起来。请换一个模型再发`)
    this.name = 'UnknownProviderError'
  }
}

export interface ProviderPresentation {
  readonly name: string
  readonly family: string
  readonly settings: string | null
  readonly baseUrlOverridable: boolean
}

interface RegisteredProvider {
  readonly provider: Provider
  readonly origin: string
  readonly presentation: ProviderPresentation
}

export class ProviderRegistry {
  private readonly spaces = new Map<string, Map<string, RegisteredProvider>>()
  private readonly firstSeen = new Map<string, number>()

  constructor(private readonly options: { readonly enabled?: (spaceId: string, providerId: string) => boolean | null } = {}) {}

  register(spaceId: string, provider: Provider, origin: string, presentation: ProviderPresentation): () => void {
    const providers = this.spaces.get(spaceId) ?? new Map<string, RegisteredProvider>()
    if (providers.has(provider.id)) throw new Error(`空间 ${spaceId} 里服务商 id 重复:${provider.id}`)
    if (!this.firstSeen.has(provider.id)) this.firstSeen.set(provider.id, this.firstSeen.size)
    providers.set(provider.id, { provider, origin, presentation })
    this.spaces.set(spaceId, providers)
    return () => {
      if (providers.get(provider.id)?.provider !== provider) return
      providers.delete(provider.id)
      if (providers.size === 0 && this.spaces.get(spaceId) === providers) this.spaces.delete(spaceId)
    }
  }

  get(spaceId: string, providerId: string): Provider {
    const registered = this.spaces.get(spaceId)?.get(providerId)
    if (registered === undefined) throw new UnknownProviderError(spaceId, providerId)
    if (this.refused(spaceId, providerId)) throw Object.assign(new Error(`「${registered.presentation.name}」在这个工作区停用了:到设置 · 模型服务里打开它,或者给这个会话换一个模型`), { name: 'ProviderDisabledError' })
    return registered.provider
  }

  lookup(spaceId: string, providerId: string): Provider | null {
    return this.spaces.get(spaceId)?.get(providerId)?.provider ?? null
  }

  has(spaceId: string, providerId: string): boolean {
    return this.spaces.get(spaceId)?.has(providerId) ?? false
  }

  enabled(spaceId: string, providerId: string): boolean {
    const chosen = this.options.enabled === undefined ? true : this.options.enabled(spaceId, providerId)
    return chosen ?? this.lookup(spaceId, providerId)?.configuration() === 'configured'
  }

  refused(spaceId: string, providerId: string): boolean {
    return this.options.enabled?.(spaceId, providerId) === false
  }

  originOf(spaceId: string, providerId: string): string | null {
    return this.spaces.get(spaceId)?.get(providerId)?.origin ?? null
  }

  presentationOf(spaceId: string, providerId: string): ProviderPresentation | null {
    return this.spaces.get(spaceId)?.get(providerId)?.presentation ?? null
  }

  list(spaceId: string, options: { readonly includeDisabled?: boolean } = {}): readonly Provider[] {
    const rank = (id: string) => this.firstSeen.get(id) ?? Number.MAX_SAFE_INTEGER
    return [...(this.spaces.get(spaceId)?.values() ?? [])]
      .map((registered) => registered.provider)
      .filter((provider) => options.includeDisabled === true || this.enabled(spaceId, provider.id))
      .sort((a, b) => rank(a.id) - rank(b.id))
  }

  info(spaceId: string, providerId: string, modelId: string): ModelInfo | null {
    return this.spaces.get(spaceId)?.get(providerId)?.provider.model(modelId) ?? null
  }
}
