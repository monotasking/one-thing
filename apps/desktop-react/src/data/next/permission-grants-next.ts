import type { ContractClient } from '@onething/client-next/client-next-client'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import { t } from '../../i18n'
import { backendHas } from '../../platform/backend-capabilities'
import { notify } from '../../services/notify'
import { createMutation, createQuery, type Mutation, type Query } from '../kernel'
import {
  commandRuleKey,
  type AutoConnectorFacts,
  type AutoConnectorsSlot,
  type CommandRuleGroup,
  type PermissionGrantsBackend,
  type PermissionRulesFacts,
  type PermissionRulesSlot,
} from '../permission-grants-backend'
import { MCP_SETTINGS_SECTION, serversOf } from './mcp-connectors-next'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'
import { settingsChangedFor, updateSettingsSection } from './settings-write'


export type NextGrantsFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextGrantsDeps {
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly stream: () => NextGrantsFeed
  readonly has: (contract: string) => boolean
}

const DEFAULT_DEPS: NextGrantsDeps = {
  settings: () => nextApi(settingsContract),
  stream: nextStream,
  has: (contract) => backendHas(contract),
}

export const PERMISSION_SETTINGS_SECTION = 'permissions'

export function permissionRulesOf(value: Readonly<Record<string, unknown>>): PermissionRulesFacts {
  const raw = value.commandRules
  const groups: CommandRuleGroup[] = []
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    for (const [workdir, list] of Object.entries(raw as Record<string, unknown>)) {
      const classes = Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string' && one.length > 0) : []
      if (classes.length > 0) groups.push({ workdir, classes })
    }
  }
  groups.sort((a, b) => (a.workdir < b.workdir ? -1 : a.workdir > b.workdir ? 1 : 0))
  return { commandRules: groups, defaultYolo: value.defaultYolo === true }
}

export function withoutCommandRule(value: Readonly<Record<string, unknown>>, workdir: string, cls: string): Record<string, unknown> | null {
  const raw = value.commandRules
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const rules = raw as Record<string, unknown>
  const list = rules[workdir]
  if (!Array.isArray(list) || !list.includes(cls)) return null
  const rest = list.filter((one) => one !== cls)
  const next: Record<string, unknown> = { ...rules }
  if (rest.length === 0) delete next[workdir]
  else next[workdir] = rest
  return { commandRules: next }
}

export function autoConnectorsOf(value: Readonly<Record<string, unknown>>): AutoConnectorFacts[] {
  return serversOf(value)
    .filter((server) => server.approval === 'auto')
    .map((server) => ({ id: server.id, name: server.name ?? server.id }))
}

function withoutGroupClass(facts: PermissionRulesFacts, workdir: string, cls: string): PermissionRulesFacts {
  return {
    ...facts,
    commandRules: facts.commandRules
      .map((group) => (group.workdir === workdir ? { ...group, classes: group.classes.filter((one) => one !== cls) } : group))
      .filter((group) => group.classes.length > 0),
  }
}

function warn(titleKey: 'permissions.ruleRemoveFailed' | 'permissions.saveFailed', error: Error): void {
  notify({ level: 'error', source: 'settings.permissions', title: t(titleKey), body: error.message, detail: error.message })
}

export class NextPermissionGrants implements PermissionGrantsBackend {
  readonly #deps: NextGrantsDeps
  readonly rules: PermissionRulesSlot
  readonly autoConnectors?: AutoConnectorsSlot
  #offs: Array<() => void> | undefined

  constructor(deps: NextGrantsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    const rulesQuery: Query<PermissionRulesFacts> = createQuery<PermissionRulesFacts>('permissions.next.rules', async () => {
      this.#listen()
      const section = await (await deps.settings()).queries.get({ id: PERMISSION_SETTINGS_SECTION })
      return permissionRulesOf(section.value)
    })
    const removeRule: Mutation<{ readonly workdir: string; readonly cls: string }, void> = createMutation('permissions.next.removeRule', {
      key: (input) => commandRuleKey(input.workdir, input.cls),
      optimistic: (input) => rulesQuery.patch((prev) => prev && withoutGroupClass(prev, input.workdir, input.cls)),
      run: async (input) => {
        await updateSettingsSection(await deps.settings(), PERMISSION_SETTINGS_SECTION, (value) => withoutCommandRule(value, input.workdir, input.cls))
      },
      onError: (error) => warn('permissions.ruleRemoveFailed', error),
      settle: () => rulesQuery.invalidate(),
    })
    const setDefaultYolo: Mutation<boolean, void> = createMutation('permissions.next.defaultYolo', {
      key: () => 'defaultYolo',
      optimistic: (on) => rulesQuery.patch((prev) => prev && { ...prev, defaultYolo: on }),
      run: async (on) => {
        await (await deps.settings()).commands.patch({ id: PERMISSION_SETTINGS_SECTION, patch: { defaultYolo: on } })
      },
      onError: (error) => warn('permissions.saveFailed', error),
      settle: () => rulesQuery.invalidate(),
    })
    this.rules = { query: rulesQuery, removeRule, setDefaultYolo }

    if (deps.has('mcp')) {
      const autoQuery: Query<readonly AutoConnectorFacts[]> = createQuery<readonly AutoConnectorFacts[]>('permissions.next.autoConnectors', async () => {
        this.#listen()
        const section = await (await deps.settings()).queries.get({ id: MCP_SETTINGS_SECTION })
        return autoConnectorsOf(section.value)
      })
      const askAgain: Mutation<string, void> = createMutation('permissions.next.askAgain', {
        key: (id) => id,
        optimistic: (id) => autoQuery.patch((prev) => prev?.filter((one) => one.id !== id)),
        run: async (id) => {
          await updateSettingsSection(await deps.settings(), MCP_SETTINGS_SECTION, (value) => {
            const servers = serversOf(value)
            if (!servers.some((server) => server.id === id && server.approval === 'auto')) return null
            return { servers: servers.map((server) => (server.id === id ? { ...server, approval: 'ask' } : server)) }
          })
        },
        onError: (error) => warn('permissions.saveFailed', error),
        settle: () => autoQuery.invalidate(),
      })
      this.autoConnectors = { query: autoQuery, askAgain }
    }
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('settings.changed', (payload) => {
        if (settingsChangedFor(payload, PERMISSION_SETTINGS_SECTION)) this.rules.query.invalidate()
        if (settingsChangedFor(payload, MCP_SETTINGS_SECTION)) this.autoConnectors?.query.invalidate()
      }),
      stream.onReady(({ first }) => {
        if (first) return
        this.rules.query.invalidate()
        this.autoConnectors?.query.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.rules.query.reset()
    this.autoConnectors?.query.reset()
  }
}
