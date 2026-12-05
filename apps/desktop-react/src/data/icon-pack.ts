/**
 * 图标包在壳里的形状 —— 只放类型与几条纯判据,不 import React、不碰后端。
 *
 * 线上的形状在契约 `@onething/contract/icons`;这里不能直接引它(旧壳只许
 * `data/next/**` 引新世界),所以两边各一份字段,由
 * `data/next/icons-contract.test.ts` 把槽位名逐字对上。值本身没有第二套:
 * 后端来的 `slots` 原样进这里,渲染层只认 `kind` 与 `src`。
 */

export interface IconAsset {
  readonly kind: 'mask' | 'image'
  /** 只许 `data:image/(svg+xml|png|webp);base64,...`;后端已校验,壳这里再挡一次。 */
  readonly src: string
}

export interface IconPack {
  readonly id: string
  readonly name: string
  readonly slots: Readonly<Record<string, IconAsset>>
}

export const EMPTY_ICON_PACK: IconPack = { id: 'builtin', name: 'Onething', slots: {} }

const DATA_URL = /^data:image\/(?:svg\+xml|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/

/** 一份包值不值得信任。坏的整条丢掉(退回内置),不把一段来路不明的字符串写进 CSS。 */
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
