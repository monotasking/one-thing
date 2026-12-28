import type { ContractClient } from '@onething/client-next/client-next-client'
import { skillsContract, type SkillAuto, type SkillScope, type SkillsContract, type SkillsListing } from '@onething/contract/skills'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { createMutation, createQuery, type Mutation, type Query } from '../kernel'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'
import { settingsChangedFor } from './settings-write'

const SECTION = 'skills'

export type SkillGroup = Exclude<SkillScope, 'project'>

export interface SkillSwitch {
  readonly name: string
  readonly description: string
  readonly group: SkillGroup
  readonly enabled: boolean
  readonly tool: SkillToolRow | null
  readonly problems: readonly string[]
}

export interface SkillToolRow {
  readonly auto: SkillAuto
  readonly secrets: readonly { readonly name: string; readonly filled: boolean }[]
}

export interface SkillsView {
  readonly skills: readonly SkillSwitch[]
  readonly unreadable: readonly { readonly location: string; readonly message: string }[]
}

export interface SkillSecretInput {
  readonly skill: string
  readonly name: string
  readonly value: string | null
}

export interface SkillAutoInput {
  readonly skill: string
  readonly auto: boolean
}

export interface SkillSwitchInput {
  readonly names: readonly string[]
  readonly enabled: boolean
}

export interface NextSkillsDeps {
  readonly skills: () => Promise<ContractClient<SkillsContract>>
  readonly stream: () => Pick<NextStream, 'onSignal' | 'onReady'>
}

const DEFAULT_DEPS: NextSkillsDeps = { skills: () => nextApi(skillsContract), stream: nextStream }

export function skillsViewOf({ skills, problems }: SkillsListing): SkillsView {
  const own = problems.filter((problem) => problem.scope === 'onething')
  return {
    skills: skillSwitchesOf(skills, own),
    unreadable: own.filter((problem) => problem.level === 'error').map(({ location, message }) => ({ location, message })),
  }
}

function skillSwitchesOf(cards: SkillsListing['skills'], problems: SkillsListing['problems']): SkillSwitch[] {
  return cards
    .flatMap((card) => (card.scope === 'project' || card.shadowed ? [] : [{ name: card.name, description: card.description, group: card.scope, enabled: !card.disabled, tool: card.tool, problems: problems.filter((problem) => problem.location === card.location).map((problem) => problem.message) }]))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function skillSecretKey(skill: string, name: string): string {
  return `${skill}\n${name}`
}

function notifyNotSaved(error: Error): void {
  notify({ level: 'error', source: 'settings.skills', title: t('skills.saveFailed'), body: error.message, detail: error.message })
}

export class NextSkillsBackend {
  readonly switches: Query<SkillsView>
  readonly writeSecret: Mutation<SkillSecretInput, SkillsView>
  readonly setAuto: Mutation<SkillAutoInput, SkillsView>
  readonly setEnabled: Mutation<SkillSwitchInput, void>
  readonly #deps: NextSkillsDeps
  #offs: Array<() => void> | undefined

  constructor(deps: NextSkillsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.switches = createQuery<SkillsView>('skills.next.switches', async () => {
      this.#listen()
      return skillsViewOf(await (await deps.skills()).queries.list({}))
    })
    this.setEnabled = createMutation('skills.next.setEnabled', {
      key: (input) => input.names.join('\n'),
      optimistic: ({ names, enabled }) => {
        const changed = new Set(names)
        return this.switches.patch((prev) => prev && { ...prev, skills: prev.skills.map((skill) => (changed.has(skill.name) ? { ...skill, enabled } : skill)) })
      },
      run: async ({ names, enabled }) => {
        await (await deps.skills()).commands.setEnabled({ names: [...names], enabled })
      },
      onError: notifyNotSaved,
      settle: () => this.switches.invalidate(),
    })
    this.writeSecret = createMutation('skills.next.writeSecret', {
      key: ({ skill, name }) => skillSecretKey(skill, name),
      run: async ({ skill, name, value }) => {
        const { commands } = await deps.skills()
        return skillsViewOf(await (value === null ? commands.clearSecret({ skill, name }) : commands.setSecret({ skill, name, value })))
      },
      onError: notifyNotSaved,
      settle: (view) => { this.switches.patch(() => view) },
    })
    this.setAuto = createMutation('skills.next.setAuto', {
      key: ({ skill }) => skill,
      run: async (input) => skillsViewOf(await (await deps.skills()).commands.setAuto(input)),
      onError: notifyNotSaved,
      settle: (view) => { this.switches.patch(() => view) },
    })
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('settings.changed', (payload) => {
        if (settingsChangedFor(payload, SECTION)) this.switches.invalidate()
      }),
      stream.onReady(({ first }) => {
        if (!first) this.switches.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.switches.reset()
    this.setEnabled.reset()
    this.writeSecret.reset()
    this.setAuto.reset()
  }
}
