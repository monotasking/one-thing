import type { FigureKindDef, FigureRendered } from './registry'


type MermaidApi = {
  initialize: (config: Record<string, unknown>) => void
  render: (id: string, source: string) => Promise<{ svg: string }>
}

let ready: Promise<MermaidApi> | undefined

async function loadMermaid(): Promise<MermaidApi> {
  ready ??= import('mermaid')
    .then((module) => {
      const mermaid = (module.default ?? module) as unknown as MermaidApi
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'neutral',
      })
      return mermaid
    })
    .catch((thrown: unknown) => {
      ready = undefined
      throw thrown
    })
  return ready
}

let seq = 0

async function render(source: string): Promise<FigureRendered> {
  const mermaid = await loadMermaid()
  seq += 1
  const id = `onething-figure-${seq}`
  try {
    const { svg } = await mermaid.render(id, source)
    return { svg }
  } finally {
    dropMermaidScratch(id)
  }
}

function dropMermaidScratch(id: string): void {
  if (typeof document === 'undefined') return
  document.getElementById(`d${id}`)?.remove()
  document.getElementById(id)?.remove()
}

function label(source: string): string | undefined {
  for (const raw of source.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('%%')) continue
    const head = /^([A-Za-z][\w-]*)/.exec(line)?.[1]
    if (!head) return undefined
    return DIAGRAM_TYPES[head.toLowerCase()]
  }
  return undefined
}

const DIAGRAM_TYPES: Record<string, string> = {
  graph: 'flowchart',
  flowchart: 'flowchart',
  'flowchart-elk': 'flowchart',
  sequencediagram: 'sequence',
  classdiagram: 'class',
  'classdiagram-v2': 'class',
  statediagram: 'state',
  'statediagram-v2': 'state',
  erdiagram: 'er',
  journey: 'journey',
  gantt: 'gantt',
  pie: 'pie',
  quadrantchart: 'quadrant',
  requirementdiagram: 'requirement',
  gitgraph: 'gitgraph',
  mindmap: 'mindmap',
  timeline: 'timeline',
  zenuml: 'zenuml',
  sankey: 'sankey',
  'sankey-beta': 'sankey',
  xychart: 'xychart',
  'xychart-beta': 'xychart',
  block: 'block',
  'block-beta': 'block',
  packet: 'packet',
  'packet-beta': 'packet',
  architecture: 'architecture',
  'architecture-beta': 'architecture',
  kanban: 'kanban',
  radar: 'radar',
  treemap: 'treemap',
  c4context: 'c4',
}

export const mermaidFigureKind: FigureKindDef = {
  kind: 'mermaid',
  loader: loadMermaid,
  render,
  label,
}

export function resetMermaidForTest(): void {
  ready = undefined
  seq = 0
}
