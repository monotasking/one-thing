import { z } from 'zod'
import type { SkillCatalog } from './skills-scan.js'

export const SKILLS_SEEN_RECORD = 'ext/skills/seen'

const seenSkillSchema = z.object({ path: z.string(), hash: z.string() })
const seenRecordSchema = z.object({ type: z.literal(SKILLS_SEEN_RECORD), data: z.object({ skills: z.record(z.string(), seenSkillSchema) }) })

export type SeenSkills = Readonly<Record<string, z.infer<typeof seenSkillSchema>>>

export type SkillChangeKind = 'added' | 'modified' | 'removed'

export interface SkillChange {
  readonly kind: SkillChangeKind
  readonly name: string
  readonly path: string
}

const CHANGE_ORDER: readonly SkillChangeKind[] = ['added', 'modified', 'removed']

export function seenOf(catalog: SkillCatalog): SeenSkills {
  return Object.fromEntries([...catalog.own, ...catalog.user, ...catalog.builtin, ...catalog.project].map((skill) => [skill.name, { path: skill.location, hash: skill.hash }]))
}

export function lastSeenOf(records: unknown): SeenSkills | null {
  if (!Array.isArray(records)) return null
  for (let index = records.length - 1; index >= 0; index--) {
    const parsed = seenRecordSchema.safeParse(records[index])
    if (parsed.success) return parsed.data.data.skills
  }
  return null
}

export function skillChanges(before: SeenSkills, after: SeenSkills): SkillChange[] {
  const changes: SkillChange[] = []
  for (const [name, now] of Object.entries(after)) {
    const was = before[name]
    if (was === undefined) changes.push({ kind: 'added', name, path: now.path })
    else if (was.path !== now.path || was.hash !== now.hash) changes.push({ kind: 'modified', name, path: now.path })
  }
  for (const [name, was] of Object.entries(before)) {
    if (after[name] === undefined) changes.push({ kind: 'removed', name, path: was.path })
  }
  return changes.sort((a, b) => CHANGE_ORDER.indexOf(a.kind) - CHANGE_ORDER.indexOf(b.kind) || a.name.localeCompare(b.name))
}

export function changeNotice(changes: readonly SkillChange[], problemsAt: (location: string) => readonly string[]): string {
  return changes.flatMap((change) => [`${change.kind} ${change.name} ${change.path}`, ...problemsAt(change.path)]).join('\n')
}
