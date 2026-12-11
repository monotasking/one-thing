
export interface NativeViewClaim {
  occluded: boolean
  snapshot: string | null
}

export type ViewHolder = symbol

interface ClaimEntry extends NativeViewClaim {
  holders: ViewHolder[]
  settle: number
}

const entries = new Map<string, ClaimEntry>()

export function viewClaimOf(viewId: string): Readonly<NativeViewClaim> | undefined {
  return entries.get(viewId)
}

export function adoptViewClaim(viewId: string, holder: ViewHolder): NativeViewClaim {
  let entry = entries.get(viewId)
  if (!entry) {
    entry = { occluded: false, snapshot: null, holders: [], settle: 0 }
    entries.set(viewId, entry)
  }
  if (entry.settle) {
    cancelAnimationFrame(entry.settle)
    entry.settle = 0
  }
  entry.holders = [...entry.holders.filter((h) => h !== holder), holder]
  return entry
}

export function isCurrentViewHolder(viewId: string, holder: ViewHolder): boolean {
  const entry = entries.get(viewId)
  return entry !== undefined && entry.holders[entry.holders.length - 1] === holder
}

export function releaseViewClaim(
  viewId: string,
  holder: ViewHolder,
  onGone: (claim: Readonly<NativeViewClaim>) => void,
): void {
  const entry = entries.get(viewId)
  if (!entry || !entry.holders.includes(holder)) return
  entry.holders = entry.holders.filter((h) => h !== holder)
  if (entry.holders.length > 0 || entry.settle) return
  entry.settle = requestAnimationFrame(() => {
    entry.settle = 0
    if (entry.holders.length > 0 || entries.get(viewId) !== entry) return
    entries.delete(viewId)
    onGone(entry)
  })
}

export function recordViewSnapshot(viewId: string, snapshot: string | null): void {
  const entry = entries.get(viewId)
  if (entry) entry.snapshot = snapshot
}

export function resetViewClaims(): void {
  for (const entry of entries.values()) if (entry.settle) cancelAnimationFrame(entry.settle)
  entries.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetViewClaims)
}
