import { createHash } from 'node:crypto'
import path from 'node:path'
import type { SkillCard, SkillProblem, SkillScope, SkillTool, SkillsListing } from '@onething/contract/skills'
import type { FileAccess } from '@onething/backend-next/extension'
import { parseSkill, type ParsedSkill } from './skills-parse.js'

export const SKILL_FILE = 'SKILL.md'
export const SKILL_FILE_MAX_BYTES = 1024 * 1024
export const SKILL_HASH_CHARS = 16

const SKILL_DIRS = ['.agents/skills', '.claude/skills'] as const

export interface Skill extends ParsedSkill {
  readonly scope: SkillScope
  readonly location: string
  readonly realLocation: string
  readonly hash: string
}

export interface ScopeScan {
  readonly skills: readonly Skill[]
  readonly problems: readonly SkillProblem[]
  readonly watched: readonly string[]
}

export type WatchKind = 'directory' | 'file'

export type ScanWatch = (target: string, kind: WatchKind) => void

export interface SkillCatalog {
  readonly own: readonly Skill[]
  readonly user: readonly Skill[]
  readonly builtin: readonly Skill[]
  readonly project: readonly Skill[]
  readonly switchable: readonly Skill[]
  readonly ownScanned: readonly Skill[]
  readonly shadowed: ReadonlySet<Skill>
  readonly problems: readonly SkillProblem[]
}

export const EMPTY_SCAN: ScopeScan = { skills: [], problems: [], watched: [] }

export function skillRootsUnder(base: string): string[] {
  return SKILL_DIRS.map((dir) => path.join(base, dir))
}

export async function scanScope(files: FileAccess, scope: SkillScope, roots: readonly string[], watch: ScanWatch): Promise<ScopeScan> {
  const skills: Skill[] = []
  const problems: SkillProblem[] = []
  const watched: string[] = []
  const reals = new Set<string>()
  for (const root of roots) {
    watched.push(root)
    watch(root, 'directory')
    const entries = (await files.list(root)) ?? []
    for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.kind !== 'directory' && entry.kind !== 'symlink') continue
      const location = path.join(root, entry.name, SKILL_FILE)
      watched.push(location)
      watch(location, 'file')
      const bytes = await files.readBytes(location, SKILL_FILE_MAX_BYTES).catch(() => 'too-large' as const)
      if (bytes === 'too-large') {
        problems.push({ location, scope, level: 'error', message: `SKILL.md 超过 ${SKILL_FILE_MAX_BYTES} 字节` })
        continue
      }
      if (bytes === null) continue
      const realLocation = (await files.realpath(location)) ?? location
      if (reals.has(realLocation)) continue
      reals.add(realLocation)
      const parsed = parseSkill(bytes.toString('utf8'), entry.name, location)
      problems.push(...parsed.problems.map((problem) => ({ ...problem, scope })))
      if (parsed.skill === null) continue
      const name = parsed.skill.name
      const earlier = skills.find((skill) => skill.name === name)
      if (earlier !== undefined) {
        problems.push({ location, scope, level: 'warning', message: `和 ${earlier.location} 同名,用先扫到的那只` })
        continue
      }
      skills.push({ ...parsed.skill, scope, location, realLocation, hash: createHash('sha256').update(bytes).digest('hex').slice(0, SKILL_HASH_CHARS) })
    }
  }
  return { skills, problems, watched }
}

export function catalogOf(own: ScopeScan, user: ScopeScan, builtin: ScopeScan, project: ScopeScan | null): SkillCatalog {
  const projectSkills = project?.skills ?? []
  const ownLayer = coveredBy(projectSkills, own.skills)
  const userLayer = coveredBy([...projectSkills, ...ownLayer.shown], user.skills)
  const builtinLayer = coveredBy([...projectSkills, ...ownLayer.shown, ...userLayer.shown], builtin.skills)
  return {
    own: ownLayer.shown,
    user: userLayer.shown,
    builtin: builtinLayer.shown,
    project: projectSkills,
    switchable: [...own.skills, ...user.skills, ...builtin.skills],
    ownScanned: own.skills,
    shadowed: new Set([...ownLayer.covered, ...userLayer.covered, ...builtinLayer.covered]),
    problems: [...own.problems, ...user.problems, ...builtin.problems, ...(project?.problems ?? []), ...ownLayer.problems, ...userLayer.problems],
  }
}

interface CoveredLayer {
  readonly shown: readonly Skill[]
  readonly covered: readonly Skill[]
  readonly problems: readonly SkillProblem[]
}

function coveredBy(above: readonly Skill[], skills: readonly Skill[]): CoveredLayer {
  const byName = new Map(above.map((skill) => [skill.name, skill]))
  const reals = new Set(above.map((skill) => skill.realLocation))
  const hidden = (skill: Skill): boolean => byName.has(skill.name) || reals.has(skill.realLocation)
  const covered = skills.filter(hidden)
  return {
    shown: skills.filter((skill) => !hidden(skill)),
    covered,
    problems: covered
      .filter((skill) => !reals.has(skill.realLocation))
      .map((skill) => ({ location: skill.location, scope: skill.scope, level: 'warning', message: `被同名的 ${byName.get(skill.name)?.location ?? ''} 盖掉` })),
  }
}

export function listingOf(catalog: SkillCatalog, disabled: ReadonlySet<string>, commands: { has(skill: Skill): boolean; problems(): readonly SkillProblem[] }, tools: ReadonlyMap<Skill, SkillTool>): SkillsListing {
  const card = (skill: Skill, shadowed: boolean): SkillCard => ({
    name: skill.name, description: skill.description, location: skill.location, scope: skill.scope, shadowed,
    disabled: skill.scope !== 'project' && disabled.has(skill.name),
    license: skill.license, compatibility: skill.compatibility, metadata: { ...skill.metadata }, allowedTools: skill.allowedTools,
    command: commands.has(skill) ? skill.name : null,
    tool: tools.get(skill) ?? null,
  })
  return {
    skills: [...catalog.switchable.map((skill) => card(skill, catalog.shadowed.has(skill))), ...catalog.project.map((skill) => card(skill, false))],
    problems: [...catalog.problems, ...commands.problems()],
  }
}
