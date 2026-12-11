import { useEffect, useRef } from 'react'

export function SvgCanvas({ svg, className }: { svg: string; className?: string }) {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = host.current
    if (!el) return
    el.replaceChildren()
    const node = parseSvg(svg)
    if (node) el.appendChild(node)
    return () => el.replaceChildren()
  }, [svg])

  return <div ref={host} className={className} />
}

function parseSvg(svg: string): Node | undefined {
  if (typeof DOMParser === 'undefined') return undefined
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.nodeName === 'parsererror' || root.getElementsByTagName('parsererror').length > 0) {
    return undefined
  }
  return document.importNode(root, true)
}
