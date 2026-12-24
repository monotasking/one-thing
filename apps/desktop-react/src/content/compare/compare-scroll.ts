import type { Band } from './compare-layout'

export interface CompareBox {
  readonly view: number
  readonly content: number
  readonly row: number
}

const EYE_LEVEL = 0.33
const LANDING = 0.3
const SEARCH_STEPS = 30

export function eyeLine(scroll: number, { view, content }: CompareBox): number {
  const most = content - view
  if (most <= 0) return 0
  if (most < view) return (scroll * view) / most
  return Math.max(Math.min(scroll, view * EYE_LEVEL), view - (most - scroll))
}

export function sidesAt(bands: readonly Band[], position: number, row: number): readonly [left: number, right: number] {
  for (const band of bands) {
    const top = band.top * row
    const height = band.height * row
    if (position > top + height) continue
    const passed = height > 0 ? (position - top) / height : 0
    return [(band.leftAt + passed * band.leftCount) * row, (band.rightAt + passed * band.rightCount) * row]
  }
  const last = bands.at(-1)
  return last ? [(last.leftAt + last.leftCount) * row, (last.rightAt + last.rightCount) * row] : [0, 0]
}

export function shiftsAt(bands: readonly Band[], scroll: number, box: CompareBox): readonly [left: number, right: number] {
  const eye = eyeLine(scroll, box)
  const [left, right] = sidesAt(bands, scroll + eye, box.row)
  return [Math.round(eye - left), Math.round(eye - right)]
}

export function scrollToBand(band: Band, box: CompareBox, split: boolean): number {
  const top = band.top * box.row
  if (!split) return Math.max(0, top - box.view * LANDING)
  let low = 0
  let high = Math.max(0, box.content - box.view)
  for (let step = 0; step < SEARCH_STEPS; step += 1) {
    const middle = (low + high) / 2
    if (middle + eyeLine(middle, box) < top) low = middle
    else high = middle
  }
  return high
}

export function contentHeight(rows: number, row: number, view: number, split: boolean): number {
  return Math.max(rows * row + (split ? 0 : view * LANDING), view)
}

export function joinPath(leftTop: number, leftBottom: number, rightTop: number, rightBottom: number, width: number): string {
  const opened = (top: number, bottom: number) => (top === bottom ? [top - 1, bottom + 1] : [top, bottom])
  const [a, z] = opened(leftTop, leftBottom)
  const [c, d] = opened(rightTop, rightBottom)
  const half = width / 2
  return `M-1 ${a}C${half} ${a} ${half} ${c} ${width + 1} ${c}L${width + 1} ${d}C${half} ${d} ${half} ${z} -1 ${z}Z`
}
