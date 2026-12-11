import { parseUnits, type HeadingUnit, type Unit } from '../editing/units'

export interface TodoViewPrefs {
  readonly showDone: boolean
  readonly doneOpen: ReadonlySet<string>
  readonly folded: ReadonlySet<string>
}

export type TodoFoldSpec =
  | { readonly kind: 'done'; readonly key: string; readonly section: string; readonly at: number; readonly count: number; readonly open: boolean }
  | { readonly kind: 'section'; readonly key: string; readonly section: string; readonly at: number; readonly remaining: number }

export interface TodoView {
  readonly hidden: ReadonlySet<number>
  readonly folds: readonly TodoFoldSpec[]
  readonly headings: ReadonlyMap<number, { readonly section: string; readonly folded: boolean }>
}

export interface TodoSection {
  readonly key: string
  readonly heading: HeadingUnit | null
  readonly units: readonly Unit[]
  readonly ownEnd: number
  readonly foldEnd: number
}


export function sectionsOf(lines: readonly string[]): TodoSection[] {
  const units = parseUnits(lines)
  const drafts: Array<{ key: string; heading: HeadingUnit | null; units: Unit[] }> = [{ key: '', heading: null, units: [] }]
  for (const unit of units) {
    if (unit.type === 'heading' && unit.level >= 2) {
      drafts.push({ key: lines[unit.start].replace(/^#{1,6}\s+/, '').trim(), heading: unit, units: [] })
      continue
    }
    drafts[drafts.length - 1].units.push(unit)
  }
  return drafts.map((draft, index) => {
    const ownEnd = drafts[index + 1]?.heading?.start ?? lines.length
    const level = draft.heading?.level ?? 0
    const closer = draft.heading ? drafts.slice(index + 1).find(next => (next.heading?.level ?? 0) <= level) : undefined
    return { ...draft, ownEnd, foldEnd: draft.heading ? (closer?.heading?.start ?? lines.length) : ownEnd }
  })
}

export function todoViewOf(lines: readonly string[], prefs: TodoViewPrefs): TodoView {
  const hidden = new Set<number>()
  const folds: TodoFoldSpec[] = []
  const sections = sectionsOf(lines)
  const units = parseUnits(lines)
  const covered: Array<[number, number]> = []
  const isCovered = (line: number) => covered.some(([from, to]) => line > from && line < to)

  for (const section of sections) {
    const heading = section.heading
    if (!heading || !prefs.folded.has(section.key) || isCovered(heading.start)) continue
    covered.push([heading.start, section.foldEnd])
    const inside = units.filter(u => u.start > heading.start && u.start < section.foldEnd)
    for (const unit of inside) hidden.add(unit.start)
    const remaining = inside.filter(u => u.type === 'task' && !u.done).length
    folds.push({ kind: 'section', key: `section:${section.key}`, section: section.key, at: heading.end + 1, remaining })
  }

  if (!prefs.showDone) {
    for (const section of sections) {
      if (section.heading ? isCovered(section.heading.start) || prefs.folded.has(section.key) : false) continue
      const done = section.units.filter(u => u.type === 'task' && u.done)
      if (done.length === 0) continue
      const open = prefs.doneOpen.has(section.key)
      if (!open) for (const unit of done) hidden.add(unit.start)
      folds.push({ kind: 'done', key: `done:${section.key}`, section: section.key, at: section.ownEnd, count: done.length, open })
    }
  }

  const headings = new Map<number, { section: string; folded: boolean }>()
  for (const section of sections) {
    if (section.heading && !isCovered(section.heading.start)) {
      headings.set(section.heading.start, { section: section.key, folded: prefs.folded.has(section.key) })
    }
  }

  folds.sort((a, b) => a.at - b.at)
  return { hidden, folds, headings }
}

export function unhideSteps(lines: readonly string[], line: number, prefs: TodoViewPrefs): { unfold: string[]; openDone: string | null } {
  const sections = sectionsOf(lines)
  const unfold = sections
    .filter(section => section.heading && prefs.folded.has(section.key) && line > section.heading.start && line < section.foldEnd)
    .map(section => section.key)
  const own = [...sections].reverse().find(section => (section.heading?.start ?? -1) < line)
  const unit = parseUnits(lines).find(u => u.start === line)
  const openDone = !prefs.showDone && unit?.type === 'task' && unit.done && own && !prefs.doneOpen.has(own.key) ? own.key : null
  return { unfold, openDone }
}
