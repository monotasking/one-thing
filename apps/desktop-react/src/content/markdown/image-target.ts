import type { ImageRef } from '../model/blocks'

const IMAGE_TARGET = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i

export function isImageTarget(value: string): boolean {
  const cut = value.trim().split(/[?#]/)[0] ?? ''
  return cut !== '' && IMAGE_TARGET.test(cut)
}

export function imageRefOfHref(href: string): ImageRef | undefined {
  const trimmed = href.trim()
  if (!trimmed || trimmed.startsWith('#')) return undefined
  return isImageTarget(trimmed) ? { kind: 'url', url: trimmed } : undefined
}
