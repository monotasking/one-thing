const SUBPIXEL = 0.5

const plain = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim()

function closestHolderOf(text: string, element: Element): Element {
  const inner = [...element.children].find((child) => plain(child.textContent).includes(text))
  return inner ? closestHolderOf(text, inner) : element
}

function linesOf(element: Element): DOMRect[] {
  const range = document.createRange()
  range.selectNodeContents(element)
  return [...range.getClientRects()]
}

const cuts = (overflow: string) => overflow === 'hidden' || overflow === 'clip'
const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll'

function cutsAnyOf(lines: DOMRect[], element: Element, style: CSSStyleDeclaration): boolean {
  const box = element.getBoundingClientRect()
  const left = box.left + (parseFloat(style.paddingLeft) || 0)
  const right = box.right - (parseFloat(style.paddingRight) || 0)
  const cutsAcross = cuts(style.overflowX)
  const cutsDown = cuts(style.overflowY)
  return lines.some((line) => {
    const middle = (line.top + line.bottom) / 2
    return (
      (cutsAcross && (line.left < left - SUBPIXEL || line.right > right + SUBPIXEL)) ||
      (cutsDown && (middle < box.top || middle > box.bottom))
    )
  })
}

export function readsInFull(content: string, anchor: Element): boolean {
  const text = plain(content)
  if (!text || !plain(anchor.textContent).includes(text)) return false
  const holder = closestHolderOf(text, anchor)
  const lines = linesOf(holder)
  if (lines.length === 0) return false
  for (let element: Element | null = holder; element; element = element.parentElement) {
    const style = getComputedStyle(element)
    if (style.display === 'inline') continue
    if (cutsAnyOf(lines, element, style)) return false
    if (scrolls(style.overflowX) || scrolls(style.overflowY)) return true
  }
  return true
}
