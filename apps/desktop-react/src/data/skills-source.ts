import { create } from 'zustand'
import type { SkillDefinition, SkillSource } from '@shared/ipc/skills'
import { argHintOf } from './commands-source'
import type { CommandEntry } from './commands-source'
import { skillsPort } from './skills-port'
import { truncate } from '../composer/transitions'
import { t } from '../i18n'


export const SKILL_DESC_MAX = 48

export function toSkillCommand(skill: SkillDefinition, argLabel = t('composer.skillArg')): CommandEntry {
  const name = `/skill:${skill.name}`
  const usage = `${name} [${argLabel}]`
  return {
    id: `skill:${skill.id}`,
    name,
    desc: truncate(skill.description, SKILL_DESC_MAX),
    usage,
    kind: 'skill',
    insertText: `${name} `,
    allowArgs: true,
    argHint: argHintOf(usage),
  }
}


export type SkillsStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface SkillEntry {
  name: string
  directoryPath: string | null
  source: SkillSource
}

export interface SkillsSourceState {
  status: SkillsStatus
  cwd: string | null
  commands: CommandEntry[]
  byId: ReadonlyMap<string, SkillEntry>
  ensureSkills(cwd: string | null): Promise<void>
  reset(): void
}

const EMPTY = {
  status: 'idle' as SkillsStatus,
  cwd: null as string | null,
  commands: [] as CommandEntry[],
  byId: new Map<string, SkillEntry>() as ReadonlyMap<string, SkillEntry>,
}

export const useSkillsSource = create<SkillsSourceState>()((set, get) => {
  let inflight: { cwd: string | null; run: Promise<void> } | undefined

  return {
    ...EMPTY,

    ensureSkills: async (cwd) => {
      const now = get()
      if (now.status === 'ready' && now.cwd === cwd) return
      if (inflight && inflight.cwd === cwd) return inflight.run
      const run = (async () => {
        set({ status: 'loading' })
        try {
          const port = await skillsPort()
          const response = await port.getAll(cwd)
          if (!response.success) {
            set({ status: 'error' })
            return
          }
          const skills = response.skills ?? []
          set({
            status: 'ready',
            cwd,
            commands: skills.filter((skill) => skill.enabled).map((skill) => toSkillCommand(skill)),
            byId: new Map(
              skills.map((skill) => [
                skill.id,
                {
                  name: skill.name,
                  directoryPath: skill.directoryPath || null,
                  source: skill.source,
                } satisfies SkillEntry,
              ]),
            ),
          })
        } catch {
          set({ status: 'error' })
        } finally {
          inflight = undefined
        }
      })()
      inflight = { cwd, run }
      return run
    },

    reset: () => {
      inflight = undefined
      set({ ...EMPTY })
    },
  }
})

