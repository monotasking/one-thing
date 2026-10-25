import { describe, expect, it } from 'vitest'
import { OpenAIChatProvider, type ModelInfo } from '@onething/backend-next/provider'
import { ProviderRegistry } from '../provider-call-registry.js'

class NamedProvider extends OpenAIChatProvider {
  constructor(readonly id: string) {
    super({ baseUrl: 'https://named.invalid/v1', apiKey: 'k', maxRetries: 0 })
  }

  models(): readonly ModelInfo[] {
    return []
  }
}

const presentation = { name: 'x', family: 'x', settings: null }

function register(registry: ProviderRegistry, spaceId: string, id: string): () => void {
  return registry.register(spaceId, new NamedProvider(id), id, presentation)
}

const idsOf = (registry: ProviderRegistry, spaceId: string) => registry.list(spaceId).map((provider) => provider.id)

describe('ProviderRegistry.list', () => {
  it('按第一次登记的先后排', () => {
    const registry = new ProviderRegistry()
    register(registry, 'default', 'deepseek')
    register(registry, 'default', 'kimi')
    register(registry, 'default', 'openai')
    expect(idsOf(registry, 'default')).toEqual(['deepseek', 'kimi', 'openai'])
  })

  it('换钥匙重新登记的那一家留在原位,不挪到末尾', () => {
    const registry = new ProviderRegistry()
    const unregister = register(registry, 'default', 'deepseek')
    register(registry, 'default', 'kimi')
    register(registry, 'default', 'openai')
    unregister()
    register(registry, 'default', 'deepseek')
    expect(idsOf(registry, 'default')).toEqual(['deepseek', 'kimi', 'openai'])
  })

  it('各个空间用同一套先后', () => {
    const registry = new ProviderRegistry()
    register(registry, 'default', 'deepseek')
    register(registry, 'default', 'kimi')
    register(registry, 'work', 'kimi')
    register(registry, 'work', 'deepseek')
    expect(idsOf(registry, 'work')).toEqual(['deepseek', 'kimi'])
  })
})
