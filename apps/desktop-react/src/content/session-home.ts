import type { RegionId } from '../workbench/regions'

export type SessionHome = (sessionId: string) => RegionId | null

const slot: { home?: SessionHome } = {}

export function registerSessionHome(home: SessionHome): () => void {
  slot.home = home
  return () => {
    if (slot.home === home) slot.home = undefined
  }
}

export function sessionHomeOf(sessionId: string): RegionId | null {
  return sessionId === '' ? null : slot.home?.(sessionId) ?? null
}
