type HostPlatformBridge = { platform?: string }

export function useHostTrafficLights(): boolean {
  if (typeof window === 'undefined') return false
  const host = (window as unknown as { onethingHost?: HostPlatformBridge }).onethingHost
  return host?.platform === 'darwin'
}
