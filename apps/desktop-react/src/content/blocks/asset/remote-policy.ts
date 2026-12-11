export const REMOTE_ASSET_POLICY: 'gate' | 'load' = 'load'

const allowedHosts = new Set<string>()

export function allowHost(host: string): void {
  if (host) allowedHosts.add(host)
}

export function isHostAllowed(host: string): boolean {
  return REMOTE_ASSET_POLICY === 'load' || allowedHosts.has(host)
}

export function resetRemotePolicyForTest(): void {
  allowedHosts.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => resetRemotePolicyForTest())
}
