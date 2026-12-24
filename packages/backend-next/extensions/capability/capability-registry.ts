/**
 * 能力注册表 —— 能力自述 + provider 自述 + 按空间解析。
 *
 * 两条纪律（见 `docs/design/capability-providers-2026-11.md` §3 / §4）：
 *  1. 通用代码只认 `capabilityId` / `providerId` 字符串，不出现任何一家的名字；
 *  2. 缺凭证不静默回落：pin 的那家不可用就报 `credential-missing`，`auto` 找不到也报
 *     `no-provider`。调用方把它变成这次工具调用的错误，而不是偷偷换一家。
 */
import type {
  CapabilityManifest,
  CapabilityPorts,
  CapabilityProvider,
  CapabilityResolveErrorCode,
  ResolveCapabilityInput,
  ResolvedCapability,
} from './capability-types.js'

export class CapabilityUnavailableError extends Error {
  constructor(
    readonly code: CapabilityResolveErrorCode,
    message: string,
    readonly detail: { capabilityId: string; spaceId: string; providerId?: string },
  ) {
    super(message)
    this.name = 'CapabilityUnavailableError'
  }
}

function byPriority(a: CapabilityProvider<unknown>, b: CapabilityProvider<unknown>): number {
  if (a.priority !== b.priority) return b.priority - a.priority
  return a.providerId < b.providerId ? -1 : a.providerId > b.providerId ? 1 : 0
}

export class CapabilityRegistry {
  private readonly manifests = new Map<string, CapabilityManifest>()
  private readonly providers = new Map<string, CapabilityProvider<unknown>[]>()

  registerManifest(manifest: CapabilityManifest): void {
    if (this.manifests.has(manifest.id)) throw new Error(`capability already registered: ${manifest.id}`)
    this.manifests.set(manifest.id, manifest)
  }

  registerProvider(provider: CapabilityProvider<unknown>): void {
    const list = this.providers.get(provider.capabilityId) ?? []
    if (list.some(existing => existing.providerId === provider.providerId)) {
      throw new Error(`capability provider already registered: ${provider.capabilityId}/${provider.providerId}`)
    }
    this.providers.set(provider.capabilityId, [...list, provider])
  }

  manifest(capabilityId: string): CapabilityManifest | undefined {
    return this.manifests.get(capabilityId)
  }

  listManifests(): readonly CapabilityManifest[] {
    return [...this.manifests.values()]
  }

  listProviders(capabilityId: string): readonly CapabilityProvider<unknown>[] {
    return [...(this.providers.get(capabilityId) ?? [])].sort(byPriority)
  }

  async resolve<TImpl = unknown>(input: ResolveCapabilityInput): Promise<ResolvedCapability<TImpl>> {
    const [first] = await this.resolveAll<TImpl>(input)
    return first
  }

  async resolveAll<TImpl = unknown>(input: ResolveCapabilityInput): Promise<readonly [ResolvedCapability<TImpl>, ...ResolvedCapability<TImpl>[]]> {
    const { capabilityId, spaceId, ports, selection } = input
    const capability = this.manifests.get(capabilityId)
    if (!capability) {
      throw new CapabilityUnavailableError('unknown-capability', `unknown capability: ${capabilityId}`, { capabilityId, spaceId })
    }
    const resolved = (provider: CapabilityProvider<unknown>): ResolvedCapability<TImpl> => ({
      capability, provider: provider as CapabilityProvider<TImpl>, impl: provider.create(spaceId, ports) as TImpl,
    })

    const wanted = selection?.provider ?? 'auto'
    if (wanted !== 'auto') {
      const pinned = this.providers.get(capabilityId)?.find(candidate => candidate.providerId === wanted)
      if (!pinned) {
        throw new CapabilityUnavailableError('unknown-provider', `capability ${capabilityId} has no provider ${wanted}`, { capabilityId, spaceId, providerId: wanted })
      }
      if (!await isAvailable(pinned, spaceId, ports)) {
        throw new CapabilityUnavailableError('credential-missing', `capability ${capabilityId} provider ${wanted} is not available in space ${spaceId}`, { capabilityId, spaceId, providerId: wanted })
      }
      return [resolved(pinned)]
    }

    const available: ResolvedCapability<TImpl>[] = []
    for (const candidate of this.listProviders(capabilityId)) {
      if (await isAvailable(candidate, spaceId, ports)) available.push(resolved(candidate))
    }
    const [first, ...rest] = available
    if (first === undefined) {
      throw new CapabilityUnavailableError('no-provider', `capability ${capabilityId} has no available provider in space ${spaceId}`, { capabilityId, spaceId })
    }
    return [first, ...rest]
  }
}

async function isAvailable(
  provider: CapabilityProvider<unknown>,
  spaceId: string,
  ports: CapabilityPorts,
): Promise<boolean> {
  if (provider.isAvailable) return await provider.isAvailable(spaceId, ports)
  if (!provider.credential) return true
  return Boolean(await ports.credential(spaceId, provider.credential))
}

export function createCapabilityRegistry(input: {
  manifests?: readonly CapabilityManifest[]
  providers?: readonly CapabilityProvider<unknown>[]
} = {}): CapabilityRegistry {
  const registry = new CapabilityRegistry()
  for (const manifest of input.manifests ?? []) registry.registerManifest(manifest)
  for (const provider of input.providers ?? []) registry.registerProvider(provider)
  return registry
}
