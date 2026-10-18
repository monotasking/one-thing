import type { Workflow, WorkflowNode } from '@onething/contract/job-records'

const FANOUT_MIN_RUNS = 2

const PLACEHOLDER = /\{\{\s*(?:input\.([A-Za-z0-9_-]+)|nodes\.([A-Za-z0-9_-]+)\.output)\s*\}\}/g

export interface TemplateValues {
  readonly input: unknown
  readonly outputs: Readonly<Record<string, unknown>>
}

export function validateWorkflow(workflow: Workflow): string[] {
  const problems: string[] = []
  if (!hasNode(workflow, workflow.start)) problems.push(`start 指向的节点 ${workflow.start} 不存在`)
  for (const [nodeId, node] of Object.entries(workflow.nodes)) {
    if (node.next !== null && !hasNode(workflow, node.next)) problems.push(`节点 ${nodeId} 的 next 指向不存在的节点 ${node.next}`)
    if (node.kind === 'fanout' && node.runs.length < FANOUT_MIN_RUNS) problems.push(`节点 ${nodeId} 是 fanout,runs 至少要 ${FANOUT_MIN_RUNS} 条(现在 ${node.runs.length} 条)`)
    for (const ref of nodeRefsOf(node)) {
      if (!hasNode(workflow, ref)) problems.push(`节点 ${nodeId} 的占位符 {{nodes.${ref}.output}} 指向不存在的节点`)
    }
  }
  for (const cycle of cyclesOf(workflow)) problems.push(`有环:${cycle.join(' → ')}`)
  return problems
}

export function renderTemplate(text: string, values: TemplateValues): string {
  return text.replace(PLACEHOLDER, (_match, field: string | undefined, nodeId: string | undefined) => {
    if (field !== undefined) return textOf(isRecord(values.input) && Object.hasOwn(values.input, field) ? values.input[field] : undefined)
    return textOf(nodeId !== undefined && Object.hasOwn(values.outputs, nodeId) ? values.outputs[nodeId] : undefined)
  })
}

export function hasNode(workflow: Workflow, nodeId: string): boolean {
  return Object.hasOwn(workflow.nodes, nodeId)
}

function nodeRefsOf(node: WorkflowNode): string[] {
  return templatesOf(node).flatMap((text) => [...text.matchAll(PLACEHOLDER)].flatMap((match) => (match[2] === undefined ? [] : [match[2]])))
}

function templatesOf(node: WorkflowNode): string[] {
  if (node.kind === 'run') return [node.message]
  if (node.kind === 'call') return [node.prompt]
  if (node.kind === 'fanout') return node.runs.map((run) => run.message)
  return []
}

function cyclesOf(workflow: Workflow): string[][] {
  const seen = new Set<string>()
  const cycles: string[][] = []
  for (const start of Object.keys(workflow.nodes)) {
    const path: string[] = []
    let current: string | null = start
    while (current !== null && hasNode(workflow, current) && !path.includes(current)) {
      path.push(current)
      current = workflow.nodes[current].next
    }
    if (current === null || !path.includes(current)) continue
    const cycle = path.slice(path.indexOf(current))
    const key = [...cycle].sort().join('\n')
    if (seen.has(key)) continue
    seen.add(key)
    cycles.push([...cycle, current])
  }
  return cycles
}

function textOf(value: unknown): string {
  if (value === undefined || value === null) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
