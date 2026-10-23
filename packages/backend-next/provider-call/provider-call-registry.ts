import type { ModelInfo, Provider } from '@onething/backend-next/provider'

export class UnknownProviderError extends Error {
  constructor(readonly spaceId: string, readonly providerId: string) {
    super(`空间 ${spaceId} 里没有登记的服务商:${providerId}`)
    this.name = 'UnknownProviderError'
  }
}

interface RegisteredProvider {
  readonly provider: Provider
  readonly origin: string
}

export class ProviderRegistry {
  private readonly spaces = new Map<string, Map<string, RegisteredProvider>>()

  register(spaceId: string, provider: Provider, origin: string): () => void {
    const providers = this.spaces.get(spaceId) ?? new Map<string, RegisteredProvider>()
    if (providers.has(provider.id)) throw new Error(`空间 ${spaceId} 里服务商 id 重复:${provider.id}`)
    providers.set(provider.id, { provider, origin })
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

  list(spaceId: string): readonly Provider[] {
    return [...(this.spaces.get(spaceId)?.values() ?? [])].map((registered) => registered.provider)
  }

  info(spaceId: string, providerId: string, modelId: string): ModelInfo | null {
    return this.spaces.get(spaceId)?.get(providerId)?.provider.model(modelId) ?? null
  }
}
