import { disposeRegistrations, registerNavigator } from './registry'
import type { ViewerJumpCandidate } from './registry'
import type { ViewerFile } from '../../data/viewer-source'


registerNavigator({
  id: 'line',
  sigil: '',
  labelKey: 'viewer.jumpLine',
  list: (query, ctx) => {
    const raw = query.startsWith(':') ? query.slice(1) : query
    const digits = raw.trim()
    if (!/^\d+$/.test(digits)) return []
    const asked = Number.parseInt(digits, 10)
    if (asked <= 0) return []
    const line = Math.min(asked, Math.max(1, ctx.lineCount))
    return [
      {
        id: `line:${line}`,
        label: `${line}`,
        line,
        hint: line === asked ? undefined : `${ctx.lineCount}`,
      },
    ]
  },
})

const SEARCH_HIT_CAP = 200

export const SEARCH_SIGIL = '/'

registerNavigator({
  id: 'search',
  sigil: SEARCH_SIGIL,
  labelKey: 'viewer.jumpSearch',
  cycle: true,
  list: (query, ctx) => {
    const needle = query.slice(1).toLowerCase()
    if (!needle) return []
    const source = searchableSourceOf(ctx.file)
    if (source === null) return []
    const lines = source.split('\n')
    const hits: ViewerJumpCandidate[] = []
    for (let row = 0; row < lines.length; row += 1) {
      const at = lines[row].toLowerCase().indexOf(needle)
      if (at < 0) continue
      hits.push({
        id: `hit:${row + 1}`,
        label: lines[row].trim().slice(0, 80) || ' ',
        line: row + 1,
        hint: `${row + 1}`,
      })
      if (hits.length >= SEARCH_HIT_CAP) break
    }
    return hits
  },
})

export function searchableSourceOf(file: ViewerFile): string | null {
  switch (file.kind) {
    case 'code':
    case 'markdown':
      return file.content
    case 'image':
      return file.svgSource ?? null
    default:
      return null
  }
}


registerNavigator({ id: 'symbol', sigil: '#', labelKey: 'viewer.jumpSymbol' })
registerNavigator({ id: 'diff', sigil: '@', labelKey: 'viewer.jumpDiff' })

if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeRegistrations({ navigators: ['line', 'search', 'symbol', 'diff'] }))
}
