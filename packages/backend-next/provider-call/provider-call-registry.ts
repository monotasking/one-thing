import type { ModelInfo, Provider } from '@onething/backend-next/provider'

export class UnknownProviderError extends Error {
  constructor(readonly spaceId: string, readonly providerId: string) {
    super(`空间 ${spaceId} 里没有登记的服务商:${providerId}`)
    this.name = 'UnknownProviderError'
  }
}

export interface ProviderPresentation {
  readonly name: string
  readonly family: string
  readonly settings: string | null
}

interface RegisteredProvider {
  readonly provider: Provider
  readonly origin: string
  readonly presentation: ProviderPresentation
}

export class ProviderRegistry {
  private readonly spaces = new Map<string, Map<string, RegisteredProvider>>()
  private readonly firstSeen = new Map<string, number>()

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
    return registered.provider
  }

  has(spaceId: string, providerId: string): boolean {
    return this.spaces.get(spaceId)?.has(providerId) ?? false
  }

  originOf(spaceId: string, providerId: string): string | null {
    return this.spaces.get(spaceId)?.get(providerId)?.origin ?? null
  }

  presentationOf(spaceId: string, providerId: string): ProviderPresentation | null {
    return this.spaces.get(spaceId)?.get(providerId)?.presentation ?? null
  }

  list(spaceId: string): readonly Provider[] {
    const rank = (id: string) => this.firstSeen.get(id) ?? Number.MAX_SAFE_INTEGER
    return [...(this.spaces.get(spaceId)?.values() ?? [])]
      .map((registered) => registered.provider)
      .sort((a, b) => rank(a.id) - rank(b.id))
  }

  info(spaceId: string, providerId: string, modelId: string): ModelInfo | null {
    return this.spaces.get(spaceId)?.get(providerId)?.provider.model(modelId) ?? null
  }
}
