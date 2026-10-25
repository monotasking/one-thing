import { describe, expect, it } from 'vitest'
import { OpenAIChatProvider, type ModelInfo } from '@onething/backend-next/provider'
import { ProviderRegistry } from '../provider-call-registry.js'

class NamedProvider extends OpenAIChatProvider {
  constructor(readonly id: string) {
    super({ baseUrl: 'https://named.invalid/v1', apiKey: 'k', maxRetries: 0 })
  }

  catalog(): readonly ModelInfo[] {
    return []
  }
}

const presentation = { name: 'x', family: 'x', settings: null, baseUrlOverridable: false }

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

describe('ProviderRegistry 按空间停用', () => {
  const disabledIn = (space: string, provider: string) => ({ enabled: (spaceId: string, providerId: string) => !(spaceId === space && providerId === provider) })

  it('停用的那一家:list 缺省不列、includeDisabled 才列;get 拒(ProviderDisabledError,一句人话带名字);lookup 与 info 照旧答;别的空间不受影响', () => {
    const registry = new ProviderRegistry(disabledIn('work', 'deepseek'))
    registry.register('work', new NamedProvider('deepseek'), 'deepseek', { ...presentation, name: 'DeepSeek' })
    registry.register('work', new NamedProvider('kimi'), 'kimi', presentation)
    registry.register('default', new NamedProvider('deepseek'), 'deepseek', presentation)
    expect(idsOf(registry, 'work')).toEqual(['kimi'])
    expect(registry.list('work', { includeDisabled: true }).map((provider) => provider.id)).toEqual(['deepseek', 'kimi'])
    expect(() => registry.get('work', 'deepseek')).toThrow(expect.objectContaining({ name: 'ProviderDisabledError', message: expect.stringContaining('「DeepSeek」在这个工作区停用了') }))
    expect(registry.lookup('work', 'deepseek')?.id).toBe('deepseek')
    expect(registry.enabled('work', 'deepseek')).toBe(false)
    expect(registry.get('default', 'deepseek').id).toBe('deepseek')
    expect(idsOf(registry, 'default')).toEqual(['deepseek'])
  })
})
