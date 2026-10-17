export interface ToolSet {
  readonly id: string
  readonly members: readonly string[]
}

export interface ToolSelection {
  readonly tools: readonly string[]
  readonly unknown: readonly string[]
}

export function resolveSelection(selection: readonly string[], tools: ReadonlySet<string>, sets: ReadonlyMap<string, ToolSet>): ToolSelection {
  const picked = new Set<string>()
  const unknown = new Set<string>()
  const expanded = new Set<string>()
  const visit = (name: string): void => {
    const set = sets.get(name)
    if (set !== undefined) {
      if (expanded.has(name)) return
      expanded.add(name)
      for (const member of set.members) visit(member)
      return
    }
    if (tools.has(name)) picked.add(name)
    else unknown.add(name)
  }
  for (const name of selection) visit(name)
  return { tools: [...picked].sort(), unknown: [...unknown].sort() }
}
