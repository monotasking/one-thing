const MAX_ENTRIES = 256

const sizes = new Map<string, { w: number; h: number }>()

export function rememberSize(src: string, w: number, h: number): void {
  if (!src || !(w > 0) || !(h > 0)) return
  if (sizes.size >= MAX_ENTRIES && !sizes.has(src)) sizes.clear()
  sizes.set(src, { w, h })
}

export function knownSize(src: string): { w: number; h: number } | undefined {
  return sizes.get(src)
}

export function resetAssetDimensionsForTest(): void {
  sizes.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => resetAssetDimensionsForTest())
}
