import { describe, expect, it } from 'vitest'
import { CapabilityRegistry, CapabilityUnavailableError, createCapabilityRegistry } from '../capability-registry.js'
import type { CapabilityPorts, CapabilityProvider } from '../capability-types.js'
import { WEB_SEARCH_CAPABILITY } from '../capability-web-search.js'

function ports(keys: Record<string, string> = {}): CapabilityPorts {
  return {
    async credential(spaceId, credential) {
      if (credential.kind === 'provider') return keys[`p:${spaceId}:${credential.providerId}`]
      if (credential.kind === 'setting') return keys[`cfg:${spaceId}:${credential.key}`]
      return keys[`s:${spaceId}:${credential.name}`]
    },
    fetch: () => (() => Promise.reject(new Error('fetch is not used'))) as unknown as typeof fetch,
    publicFetch: (() => Promise.reject(new Error('unused'))) as typeof fetch,
    async requirePublic() {},
  }
}

function provider(providerId: string, priority: number, options: {
  available?: (spaceId: string, ports: CapabilityPorts) => boolean
  credential?: CapabilityProvider['credential']
} = {}): CapabilityProvider<{ providerId: string; spaceId: string }> {
  return {
    capabilityId: 'web_search',
    providerId,
    priority,
    credential: options.credential ?? null,
    ...(options.available ? { isAvailable: options.available } : {}),
    create(spaceId) { return { providerId, spaceId } },
  }
}

describe('capability registry', () => {
  it('auto 按 priority 挑第一家常驻可用的', async () => {
    const registry = createCapabilityRegistry({ manifests: [WEB_SEARCH_CAPABILITY], providers: [provider('low', 10), provider('high', 20)] })
    const resolved = await registry.resolve({ capabilityId: 'web_search', spaceId: 's1', ports: ports() })
    expect(resolved.provider.providerId).toBe('high')
    expect(resolved.impl).toEqual({ providerId: 'high', spaceId: 's1' })
  })

  it('auto 跳过不可用的，不静默降级到缺凭证的家', async () => {
    const registry = createCapabilityRegistry({
      manifests: [WEB_SEARCH_CAPABILITY],
      providers: [provider('high', 20, { available: () => false }), provider('low', 10, { available: () => true })],
    })
    expect((await registry.resolve({ capabilityId: 'web_search', spaceId: 's1', ports: ports() })).provider.providerId).toBe('low')
  })

  it('默认可用性看凭证：没有凭证的家被跳过', async () => {
    const registry = createCapabilityRegistry({
      manifests: [WEB_SEARCH_CAPABILITY],
      providers: [provider('with-key', 20, { credential: { kind: 'provider', providerId: 'with-key' } }), provider('no-key', 10)],
    })
    expect((await registry.resolve({ capabilityId: 'web_search', spaceId: 's1', ports: ports() })).provider.providerId).toBe('no-key')
    expect((await registry.resolve({ capabilityId: 'web_search', spaceId: 's1', ports: ports({ 'p:s1:with-key': 'KEY' }) })).provider.providerId).toBe('with-key')
  })

  it('pin 的那家可用就选它，不受 priority 影响', async () => {
    const registry = createCapabilityRegistry({ manifests: [WEB_SEARCH_CAPABILITY], providers: [provider('low', 10), provider('high', 20)] })
    const resolved = await registry.resolve({ capabilityId: 'web_search', spaceId: 's1', ports: ports(), selection: { provider: 'low' } })
    expect(resolved.provider.providerId).toBe('low')
  })

  it('pin 了但不可用 -> credential-missing，不回落', async () => {
    const registry = createCapabilityRegistry({
      manifests: [WEB_SEARCH_CAPABILITY],
      providers: [provider('pinned', 20, { credential: { kind: 'secret', name: 'pinned' } }), provider('other', 10)],
    })
    await expect(registry.resolve({ capabilityId: 'web_search', spaceId: 's1', ports: ports(), selection: { provider: 'pinned' } }))
      .rejects.toMatchObject({ code: 'credential-missing' })
  })

  it('未知能力 / 未知 provider / 没有可用 provider 各有自己的 code', async () => {
    const registry = createCapabilityRegistry({ manifests: [WEB_SEARCH_CAPABILITY] })
    const cases = [
      { input: { capabilityId: 'nope', spaceId: 's1', ports: ports() }, code: 'unknown-capability' },
      { input: { capabilityId: 'web_search', spaceId: 's1', ports: ports(), selection: { provider: 'nope' } }, code: 'unknown-provider' },
      { input: { capabilityId: 'web_search', spaceId: 's1', ports: ports() }, code: 'no-provider' },
    ] as const
    for (const item of cases) {
      await expect(registry.resolve(item.input)).rejects.toMatchObject({ code: item.code })
    }
  })

  it('resolveAll:auto 按优先级给出全部可用的,指定时只给那一家', async () => {
    const registry = createCapabilityRegistry()
    registry.registerManifest(WEB_SEARCH_CAPABILITY)
    registry.registerProvider(provider('low', 1))
    registry.registerProvider(provider('locked', 50, { available: () => false }))
    registry.registerProvider(provider('high', 100))
    const input = { capabilityId: 'web_search', spaceId: 's1', ports: ports() }
    const ids = async (selection?: { provider: string }): Promise<string[]> => (await registry.resolveAll({ ...input, ...(selection ? { selection } : {}) })).map(({ provider: { providerId } }) => providerId)
    expect(await ids()).toEqual(['high', 'low'])
    expect(await ids({ provider: 'low' })).toEqual(['low'])
    await expect(ids({ provider: 'locked' })).rejects.toMatchObject({ code: 'credential-missing' })
  })

  it('重复登记能力 / provider 直接报错', () => {
    const registry = new CapabilityRegistry()
    registry.registerManifest(WEB_SEARCH_CAPABILITY)
    expect(() => registry.registerManifest(WEB_SEARCH_CAPABILITY)).toThrowError(/already registered/)
    registry.registerProvider(provider('a', 10))
    expect(() => registry.registerProvider(provider('a', 20))).toThrowError(/already registered/)
    expect(CapabilityUnavailableError).toBeTypeOf('function')
  })
})
