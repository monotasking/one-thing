import type { ModelInfo, Provider } from '@onething/backend-next/provider'

export class UnknownProviderError extends Error {
  constructor(readonly providerId: string) {
    super(`没有登记的服务商:${providerId}`)
    this.name = 'UnknownProviderError'
  }
}

export class ProviderRegistry {
  private readonly providers = new Map<string, Provider>()

  register(provider: Provider): () => void {
    if (this.providers.has(provider.id)) throw new Error(`服务商 id 重复:${provider.id}`)
    this.providers.set(provider.id, provider)
    return () => { this.providers.delete(provider.id) }
  }

  get(providerId: string): Provider {
    const provider = this.providers.get(providerId)
    if (!provider) throw new UnknownProviderError(providerId)
    return provider
  }

  has(providerId: string): boolean {
    return this.providers.has(providerId)
  }

  list(): readonly Provider[] {
    return [...this.providers.values()]
  }

  info(providerId: string, modelId: string): ModelInfo | null {
    return this.providers.get(providerId)?.model(modelId) ?? null
  }
}
