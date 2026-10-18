import type { ModelInfo, Provider } from '@onething/backend-next/provider'

export class UnknownProviderError extends Error {
  constructor(readonly providerId: string) {
    super(`没有登记的服务商:${providerId}`)
    this.name = 'UnknownProviderError'
  }
}

interface RegisteredProvider {
  readonly provider: Provider
  readonly origin: string
}

export class ProviderRegistry {
  private readonly providers = new Map<string, RegisteredProvider>()

  register(provider: Provider, origin: string): () => void {
    if (this.providers.has(provider.id)) throw new Error(`服务商 id 重复:${provider.id}`)
    this.providers.set(provider.id, { provider, origin })
    return () => {
      if (this.providers.get(provider.id)?.provider === provider) this.providers.delete(provider.id)
    }
  }

  get(providerId: string): Provider {
    const registered = this.providers.get(providerId)
    if (!registered) throw new UnknownProviderError(providerId)
    return registered.provider
  }

  has(providerId: string): boolean {
    return this.providers.has(providerId)
  }

  originOf(providerId: string): string | null {
    return this.providers.get(providerId)?.origin ?? null
  }

  list(): readonly Provider[] {
    return [...this.providers.values()].map((registered) => registered.provider)
  }

  info(providerId: string, modelId: string): ModelInfo | null {
    return this.providers.get(providerId)?.provider.model(modelId) ?? null
  }
}
