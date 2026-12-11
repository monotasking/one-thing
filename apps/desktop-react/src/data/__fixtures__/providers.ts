import type { ProviderInfo } from '@shared/ipc/providers'
import { BUILTIN_PROVIDER_MANIFESTS, providerInfoOfManifest } from '@onething/backend/provider'


export function servedProviderInfo(id: string): ProviderInfo {
  const manifest = BUILTIN_PROVIDER_MANIFESTS.find((entry) => entry.id === id)
  if (!manifest) throw new Error(`no builtin provider manifest: ${id}`)
  return providerInfoOfManifest(manifest) as ProviderInfo
}

export function servedProviderFacts(id: string): Pick<ProviderInfo, 'dials' | 'hasQuota' | 'family'> {
  const manifest = BUILTIN_PROVIDER_MANIFESTS.find((entry) => entry.id === id)
  if (!manifest) return {}
  const { dials, hasQuota, family } = servedProviderInfo(id)
  return {
    ...(dials ? { dials } : {}),
    ...(hasQuota ? { hasQuota } : {}),
    ...(family ? { family } : {}),
  }
}

export function servedProviderRoster(): ProviderInfo[] {
  return BUILTIN_PROVIDER_MANIFESTS.map((manifest) => providerInfoOfManifest(manifest) as ProviderInfo)
}
