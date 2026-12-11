import type { BlockModel } from '../model/blocks'
import { parseUnifiedDiff } from '../blocks/kinds/diff/parse'


const FIGURE_LANGS = new Set(['mermaid', 'plantuml', 'puml', 'graphviz', 'dot', 'd2', 'vega', 'vega-lite'])

export function isFigureLang(lang: string | null): boolean {
  return lang !== null && FIGURE_LANGS.has(lang)
}

export function routeFence(lang: string | null, source: string, closed: boolean): BlockModel {
  if (closed && isFigureLang(lang) && lang !== null) {
    return { kind: 'figure', figKind: lang, source }
  }
  if (closed && lang === 'diff') {
    const parsed = parseUnifiedDiff(source)
    if (parsed) return { kind: 'diff', ...parsed }
  }
  return { kind: 'code', lang, source, closed }
}
