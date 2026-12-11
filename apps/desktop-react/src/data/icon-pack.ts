
export interface IconAsset {
  readonly kind: 'mask' | 'image'
  readonly src: string
}

export interface IconPack {
  readonly id: string
  readonly name: string
  readonly slots: Readonly<Record<string, IconAsset>>
}

export const EMPTY_ICON_PACK: IconPack = { id: 'builtin', name: 'Onething', slots: {} }

const DATA_URL = /^data:image\/(?:svg\+xml|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/

export function isIconAsset(value: unknown): value is IconAsset {
  if (typeof value !== 'object' || value === null) return false
  const asset = value as { kind?: unknown; src?: unknown }
  if (asset.kind !== 'mask' && asset.kind !== 'image') return false
  if (typeof asset.src !== 'string' || !DATA_URL.test(asset.src)) return false
  return asset.kind !== 'mask' || asset.src.startsWith('data:image/svg+xml;base64,')
}

export function sanitizeIconSlots(slots: Readonly<Record<string, unknown>>): Record<string, IconAsset> {
  const clean: Record<string, IconAsset> = {}
  for (const [slot, value] of Object.entries(slots)) {
    if (isIconAsset(value)) clean[slot] = value
  }
  return clean
}
