import type { ContractClient } from '@onething/client-next/client-next-client'
import { skillsContract, type SkillCard, type SkillsContract } from '@onething/contract/skills'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import { createMutation, createQuery, type Mutation, type Query } from '../kernel'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'
import { settingsChangedFor } from './settings-write'

const SECTION = 'skills'

export interface SkillSwitch {
  readonly name: string
  readonly description: string
  readonly own: boolean
  readonly enabled: boolean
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

export function skillSwitchesOf(cards: readonly SkillCard[]): SkillSwitch[] {
  return cards
    .filter((card) => card.scope !== 'project' && !card.shadowed)
    .map((card) => ({ name: card.name, description: card.description, own: card.scope === 'onething', enabled: !card.disabled }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export class NextSkillsBackend {
  readonly switches: Query<readonly SkillSwitch[]>
  readonly setEnabled: Mutation<SkillSwitchInput, void>
  readonly #deps: NextSkillsDeps
  #offs: Array<() => void> | undefined

  constructor(deps: NextSkillsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.switches = createQuery<readonly SkillSwitch[]>('skills.next.switches', async () => {
      this.#listen()
      return skillSwitchesOf((await (await deps.skills()).queries.list({})).skills)
    })
    this.setEnabled = createMutation('skills.next.setEnabled', {
      key: (input) => input.names.join('\n'),
      optimistic: ({ names, enabled }) => {
        const changed = new Set(names)
        return this.switches.patch((prev) => prev?.map((skill) => (changed.has(skill.name) ? { ...skill, enabled } : skill)))
      },
      run: async ({ names, enabled }) => {
        await (await deps.skills()).commands.setEnabled({ names: [...names], enabled })
      },
      onError: (error) => {
        notify({ level: 'error', source: 'settings.skills', title: t('skills.saveFailed'), body: error.message, detail: error.message })
      },
      settle: () => this.switches.invalidate(),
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
  }
}
