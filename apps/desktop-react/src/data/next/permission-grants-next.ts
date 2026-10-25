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

/**
 * **设置页「已授权」的新后端那一套**(S4-c;接缝 `../permission-grants-backend.ts`)。新后端没有「授权账页」这件东西 ——
 * 替你放过的事都记在设置里(交接 U47 A-6),所以这一页读写的是两节设置:
 *
 *  · **`permissions` 一节**(核心的):`commandRules` 是「工作目录的真实路径 → 命令类[]」,权限卡上点「这几类以后不问
 *    (本项目)」时后端自己往里记;`defaultYolo` 是新建的会话一开始是不是直接动手。删一条 = 现读 → 去掉那一类(那个目录
 *    一类都不剩就连目录一起去掉)→ 整格写回;开关 = 只写 `defaultYolo` 那一个键;
 *  · **`mcp` 一节**(扩展 mcp 的):`approval: 'auto'` 的那几台就是「不问就用的连接器」,改回先问 = 现读 → 那一台写回
 *    `ask` → 整列写回(与连接器页同一个写法,`mcp-connectors-next.ts` 的 `serversOf`)。后端没挂 `mcp` 契约(连接器扩展
 *    没装上)时这一格**不交**,这一节不画。
 *
 * 三处写都**乐观**:点下去当场从屏上摘掉 / 翻过去,失败回滚并发一条通知(后端原话);`settings.changed` 里这两节一变、
 * 流重新接上那一拍,两只 query 各自后台对一次账(律①②)。推送在第一次取数时才订(import 不做事),`close()` 退订。
 */

/** 这一侧用到的全局流的那两口(测试换一条假的)。 */
export type NextGrantsFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextGrantsDeps {
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly stream: () => NextGrantsFeed
  /** 后端挂没挂这份契约(连接器那一节画不画)。 */
  readonly has: (contract: string) => boolean
}

const DEFAULT_DEPS: NextGrantsDeps = {
  settings: () => nextApi(settingsContract),
  stream: nextStream,
  has: (contract) => backendHas(contract),
}

export const PERMISSION_SETTINGS_SECTION = 'permissions'

/** 设置值 → 「已授权」那两节要的形。形不对的格当没有(后端按 schema 校过,这里只是不让一格怪值拖垮整页)。 */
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

/** 去掉一个目录下的一类命令;那一类本来就不在答 null(不用写)。 */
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

/** 设置 `mcp` 一节 → 不问就用的那几台(按设置里的顺序)。 */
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
  /** 订着的推送的退订;还没订 = undefined。 */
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

  /** 第一次取数时订上推送(幂等)。 */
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

  /** 退订推送、缓存归零(测试与 HMR)。 */
  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.rules.query.reset()
    this.autoConnectors?.query.reset()
  }
}
