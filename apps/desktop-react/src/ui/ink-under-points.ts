import type { TagBox, TagPoint } from './tooltip-tag'

const contains = (box: TagBox, point: TagPoint) =>
  point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom

const EMPTY_PSEUDO_CONTENT = new Set(['', 'none', 'normal', '""'])

const hasPseudoText = (element: Element) =>
  !EMPTY_PSEUDO_CONTENT.has(getComputedStyle(element, '::before').content)

const isTextField = (element: Element) =>
  element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement

function inkBoxesOf(element: Element): TagBox[] {
  if (isTextField(element) || hasPseudoText(element)) {
    return [element.getBoundingClientRect()]
  }
  const ownIcon = element.closest('svg')
  if (ownIcon) return [ownIcon.getBoundingClientRect()]
  const icons = [...element.querySelectorAll(':scope > svg')].map((icon) => icon.getBoundingClientRect())
  const range = document.createRange()
  const lines = [...element.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())
    .flatMap((node) => {
      range.selectNodeContents(node)
      return [...range.getClientRects()]
    })
  return [...icons, ...lines]
}

export function inkUnderPoints(points: TagPoint[]): TagBox[] {
  if (typeof document.elementFromPoint !== 'function') return []
  const inkByElement = new Map<Element, TagBox[]>()
  const found = new Set<TagBox>()
  for (const point of points) {
    const element = document.elementFromPoint(point.x, point.y)
    if (!element) continue
    const boxes = inkByElement.get(element) ?? inkBoxesOf(element)
    inkByElement.set(element, boxes)
    for (const box of boxes) if (contains(box, point)) found.add(box)
  }
  return [...found]
}
