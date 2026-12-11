import type { Analysis } from './inline-tokens'


export interface PaintClasses {
  readonly code: string
  readonly link: string
  readonly mark: string
  readonly url: string
  readonly current: string
}

export interface Painted {
  readonly html: string
  readonly vis: readonly number[]
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, ch => ESCAPES[ch])
}

export function paint(analysis: Analysis, revealed: ReadonlySet<number>, current: number | null, classes: PaintClasses): Painted {
  const vis: number[] = []
  let html = ''
  let openCode: number | null = null
  const inCurrent = (groups: readonly number[]) => current !== null && groups.includes(current)
  for (const token of analysis.tokens) {
    const own = token.groups.length ? token.groups[token.groups.length - 1] : null
    const visible = token.kind === 'text' || (own !== null && revealed.has(own))
    if (!visible) continue
    const codeGroup = token.flags.code ? own : null
    if (codeGroup !== openCode) {
      if (openCode !== null) html += '</span>'
      if (codeGroup !== null) html += `<span class="${classes.code}${inCurrent(token.groups) ? ` ${classes.current}` : ''}">`
      openCode = codeGroup
    }
    for (let i = token.from; i < token.to; i++) vis.push(i)
    const text = escapeHtml(analysis.source.slice(token.from, token.to))
    if (token.kind !== 'text') {
      html += `<span class="${token.kind === 'url' ? classes.url : classes.mark}">${text}</span>`
      continue
    }
    let inner = text
    if (token.flags.link) inner = `<span class="${classes.link}">${inner}</span>`
    if (token.flags.delete) inner = `<s>${inner}</s>`
    if (token.flags.emphasis) inner = `<em>${inner}</em>`
    if (token.flags.strong) inner = `<strong>${inner}</strong>`
    if (!token.flags.code && inCurrent(token.groups)) inner = `<span class="${classes.current}">${inner}</span>`
    html += inner
  }
  if (openCode !== null) html += '</span>'
  return { html, vis }
}
