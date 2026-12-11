import { isList, parseUnits } from '../editing/units'

export interface PlanSummary {
  readonly total: number
  readonly done: number
  readonly next: string | null
  readonly doneTexts: readonly string[]
}

export function plainTaskText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|~~)(.+?)\1/g, '$2')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/(^|[^\p{L}\p{N}_])(__?)(?=\S)(.+?)\2(?![\p{L}\p{N}_])/gu, '$1$3')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!~])/g, '$1')
    .trim()
}

export function summarizePlan(content: string): PlanSummary {
  let total = 0
  let done = 0
  let next: string | null = null
  const doneTexts: string[] = []
  for (const unit of parseUnits(content.split('\n'))) {
    if (!isList(unit) || unit.type !== 'task') continue
    total += 1
    const text = plainTaskText(unit.content)
    if (unit.done) {
      done += 1
      doneTexts.push(text)
    } else if (next === null) {
      next = text
    }
  }
  return { total, done, next, doneTexts }
}

export function newlyDone(before: readonly string[] | null, after: readonly string[]): string | null {
  if (before === null) return null
  const left = new Map<string, number>()
  for (const text of before) left.set(text, (left.get(text) ?? 0) + 1)
  for (const text of after) {
    const count = left.get(text) ?? 0
    if (count > 0) left.set(text, count - 1)
    else return text
  }
  return null
}
