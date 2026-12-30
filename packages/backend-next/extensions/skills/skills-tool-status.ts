import path from 'node:path'
import type { ExtensionTexts } from '@onething/backend-next/extension'
import { commandFieldOf } from './skills-command-name.js'
import { SKILL_COMMAND_TEXT, type SkillCommands } from './skills-commands.js'
import type { SkillCatalog } from './skills-scan.js'

export type ToolStatuses = ReadonlyMap<string, string>

export interface ToolStatusSource {
  readonly catalog: SkillCatalog
  readonly commands: Pick<SkillCommands, 'has' | 'problems'>
  readonly texts: Pick<ExtensionTexts, 'section'>
}

export function toolProblemsAt(location: string, { catalog, commands, texts }: ToolStatusSource): readonly string[] {
  return [...catalog.problems, ...commands.problems()]
    .filter((problem) => problem.scope === 'onething' && problem.location === location)
    .map((problem) => texts.section(SKILL_COMMAND_TEXT, 'tool-problem', { file: location, problem: problem.message }))
}

export function toolStatusesOf(source: ToolStatusSource): ToolStatuses {
  const { catalog, commands, texts } = source
  const statuses = new Map<string, string>()
  for (const skill of catalog.ownScanned) {
    const refused = commands.problems().some((problem) => problem.location === skill.location)
    const section = commands.has(skill) ? 'tool-ready' : commandFieldOf(skill) === null ? 'tool-plain' : refused ? null : 'tool-off'
    const lines = [...(section === null ? [] : [texts.section(SKILL_COMMAND_TEXT, section, { name: skill.name })]), ...toolProblemsAt(skill.location, source)]
    statuses.set(skill.location, lines.join('\n'))
  }
  for (const { scope, location } of catalog.problems) {
    if (scope === 'onething' && !statuses.has(location)) statuses.set(location, toolProblemsAt(location, source).join('\n'))
  }
  return statuses
}

export class ToolStatusNews {
  private readonly told = new Map<string, ToolStatuses>()
  private readonly marks: readonly string[]

  constructor(ownDirs: readonly string[]) {
    this.marks = ownDirs.map((dir) => path.join(path.basename(path.dirname(dir)), path.basename(dir)))
  }

  concerns(args: unknown): boolean {
    const said = JSON.stringify(args) ?? ''
    return this.marks.some((mark) => said.includes(mark))
  }

  begin(sessionId: string, now: ToolStatuses): void {
    this.told.set(sessionId, now)
  }

  end(sessionId: string): void {
    this.told.delete(sessionId)
  }

  since(sessionId: string, now: ToolStatuses): string {
    const before = this.told.get(sessionId)
    if (before === undefined) return ''
    this.told.set(sessionId, now)
    return [...now].filter(([location, status]) => before.get(location) !== status).map(([, status]) => status).join('\n')
  }
}
