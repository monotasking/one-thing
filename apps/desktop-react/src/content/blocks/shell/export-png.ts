
export interface RasterSvg {
  markup: string
  width: number
  height: number
}

const SVG_NS = 'http://www.w3.org/2000/svg'

export function prepareSvgForRaster(svg: string, scale = 2): RasterSvg | undefined {
  if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined') return undefined

  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.nodeName === 'parsererror' || root.getElementsByTagName('parsererror').length > 0) {
    return undefined
  }
  if (root.localName !== 'svg') return undefined

  const box = readSize(root)
  if (!box) return undefined

  root.setAttribute('width', String(box.width))
  root.setAttribute('height', String(box.height))
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', SVG_NS)

  return {
    markup: new XMLSerializer().serializeToString(root),
    width: Math.max(1, Math.round(box.width * scale)),
    height: Math.max(1, Math.round(box.height * scale)),
  }
}

function readSize(root: Element): { width: number; height: number } | undefined {
  const w = cssPixels(root.getAttribute('width'))
  const h = cssPixels(root.getAttribute('height'))
  if (w && h) return { width: w, height: h }

  const viewBox = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
  if (viewBox?.length === 4 && viewBox.every((n) => Number.isFinite(n))) {
    const [, , vw, vh] = viewBox
    if (vw > 0 && vh > 0) return { width: vw, height: vh }
  }
  return undefined
}

function cssPixels(value: string | null): number | undefined {
  if (!value) return undefined
  const match = /^\s*([\d.]+)(px)?\s*$/.exec(value)
  const n = match ? Number(match[1]) : NaN
  return Number.isFinite(n) && n > 0 ? n : undefined
}

export async function exportSvgAsPng(svg: string, filename: string, scale = 2): Promise<void> {
  const prepared = prepareSvgForRaster(svg, scale)
  if (!prepared || typeof document === 'undefined' || typeof Image === 'undefined') return

  try {
    const blob = await rasterize(prepared)
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename.endsWith('.png') ? filename : `${filename}.png`
    anchor.click()
    URL.revokeObjectURL(url)
  } catch {
  }
}

function rasterize({ markup, width, height }: RasterSvg): Promise<Blob | null> {
  return new Promise((resolve) => {
    const source = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }))
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(source)
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return resolve(null)
      ctx.drawImage(image, 0, 0, width, height)
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    }
    image.onerror = () => {
      URL.revokeObjectURL(source)
      resolve(null)
    }
    image.src = source
  })
}
