import type { ContractClient } from '@onething/client-next/client-next-client'
import { extensionsContract, type ExtensionsContract } from '@onething/contract/extensions'
import { settingsContract, type SettingsContract, type SettingsSection } from '@onething/contract/settings'
import { t } from '../../i18n'
import { notify } from '../../services/notify'
import {
  ENABLED_SETTING_KEY,
  settingKey,
  type ExtensionCondition,
  type ExtensionRowFacts,
  type ExtensionsBackend,
  type SettingsSectionFacts,
  type SettingsWriteTarget,
} from '../extensions-backend'
import { createMutation, createQueryFamily, type Mutation, type Query, type QueryFamily } from '../kernel'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **设置页「扩展」的新后端那一套**(S4-c;接缝 `../extensions-backend.ts`,只有这一套)。
 *
 *  · **列表** = `extensions.list` × `settings.list`(当前空间):清单自述 `provider` 的扩展不进表(归模型服务那一页);
 *    每行的 `condition` 由状态与熔断账折出来(`conditionOf`);`settings` 看有没有同 id 的设置节;`enabled` 看那一节的值里
 *    有没有一格布尔 `enabled`(`ENABLED_SETTING_KEY`)—— 有的扩展行上才画开关;
 *  · **详情** = `settings.get` 那一节(值 + JSON Schema),一个空间一格;
 *  · **写**:开关写那一节的 `enabled`,表单一格写那一个键(`settings.patch` 只改给的顶层键);按空间分的节写当前空间那一份,
 *    全局节不带空间;都乐观上屏,失败回滚(开关另发一条通知,表单把原话画在那一格下面);重新启用调 `extensions.enable`;
 *  · **推送**:`extension.health` → 列表对账;`settings.changed` → 列表与那一节对账;流重新接上那一拍 → 全部对账。
 *    第一次取数时才订(import 不做事),`close()` 退订。
 */

type ExtensionRow = Awaited<ReturnType<ContractClient<ExtensionsContract>['queries']['list']>>[number]

/** 这一侧用到的全局流的那两口(测试换一条假的)。 */
export type NextExtensionsFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextExtensionsDeps {
  readonly extensions: () => Promise<ContractClient<ExtensionsContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly stream: () => NextExtensionsFeed
}

const DEFAULT_DEPS: NextExtensionsDeps = {
  extensions: () => nextApi(extensionsContract),
  settings: () => nextApi(settingsContract),
  stream: nextStream,
}

/** 状态与熔断账 → 一句「正不正常」(见 `ExtensionCondition`)。 */
export function conditionOf(row: ExtensionRow): ExtensionCondition {
  if (row.status === 'unmet') return { kind: 'unavailable', reason: row.reason }
  if (row.health.state === 'disabled') return { kind: 'stopped', reason: row.health.reason ?? row.reason }
  if (row.status !== 'active') return { kind: 'notRunning', reason: row.reason }
  if (row.health.state === 'degraded') {
    const until = row.health.surfaces.reduce<number | null>((latest, surface) => (surface.openUntil !== null && (latest === null || surface.openUntil > latest) ? surface.openUntil : latest), null)
    return { kind: 'paused', until, reason: row.health.reason }
  }
  return { kind: 'ok' }
}

/** 两张后端的表 → 功能类扩展的列表(按后端名册的顺序)。 */
export function extensionRowsOf(rows: readonly ExtensionRow[], sections: readonly SettingsSection[]): ExtensionRowFacts[] {
  const byId = new Map(sections.map((section) => [section.id, section]))
  return rows
    .filter((row) => !row.provider)
    .map((row) => {
      const section = byId.get(row.id)
      const enabled = section?.value[ENABLED_SETTING_KEY]
      return {
        id: row.id,
        name: row.name,
        tier: row.tier,
        condition: conditionOf(row),
        settings: section ? { scope: section.scope } : null,
        enabled: typeof enabled === 'boolean' ? enabled : null,
      }
    })
}

/** 一节设置在 query 族里的键(空间 × 节 id)。 */
export function sectionKey(spaceId: string, id: string): string {
  return `${spaceId}\u0000${id}`
}

function idOfSectionKey(key: string): string {
  return key.slice(key.indexOf('\u0000') + 1)
}

export class NextExtensionsBackend implements ExtensionsBackend {
  readonly #deps: NextExtensionsDeps
  readonly #rows: QueryFamily<readonly ExtensionRowFacts[]>
  readonly #sections: QueryFamily<SettingsSectionFacts>
  readonly setEnabled: ExtensionsBackend['setEnabled']
  readonly patchSetting: ExtensionsBackend['patchSetting']
  readonly reenable: Mutation<string, void>
  /** 订着的推送的退订;还没订 = undefined。 */
  #offs: Array<() => void> | undefined

  constructor(deps: NextExtensionsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.#rows = createQueryFamily<readonly ExtensionRowFacts[]>('extensions.next.rows', async (ctx) => {
      this.#listen()
      const [extensions, settings] = await Promise.all([deps.extensions(), deps.settings()])
      const [rows, sections] = await Promise.all([extensions.queries.list({}), settings.queries.list({ spaceId: ctx.key })])
      return extensionRowsOf(rows, sections)
    })
    this.#sections = createQueryFamily<SettingsSectionFacts>('extensions.next.section', async (ctx) => {
      this.#listen()
      const spaceId = ctx.key.slice(0, ctx.key.indexOf('\u0000'))
      const section = await (await deps.settings()).queries.get({ id: idOfSectionKey(ctx.key), spaceId })
      return { id: section.id, scope: section.scope, value: section.value, schema: section.schema }
    })

    const write = async (target: SettingsWriteTarget, patch: Record<string, unknown>): Promise<void> => {
      await (await deps.settings()).commands.patch({ id: target.id, patch, ...(target.spaceId ? { spaceId: target.spaceId } : {}) })
    }
    const patchSection = (viewSpaceId: string, id: string, key: string, value: unknown): (() => void) =>
      this.#sections.get(sectionKey(viewSpaceId, id)).patch((prev) => prev && { ...prev, value: { ...prev.value, [key]: value } })

    this.setEnabled = createMutation('extensions.next.setEnabled', {
      key: (input) => input.id,
      optimistic: (input) => {
        const undoRow = this.#rows.get(input.viewSpaceId).patch((prev) => prev?.map((row) => (row.id === input.id ? { ...row, enabled: input.enabled } : row)))
        const undoSection = patchSection(input.viewSpaceId, input.id, ENABLED_SETTING_KEY, input.enabled)
        return () => {
          undoSection()
          undoRow()
        }
      },
      run: (input) => write(input, { [ENABLED_SETTING_KEY]: input.enabled }),
      onError: (error) => {
        notify({ level: 'error', source: 'settings.extensions', title: t('extensions.saveFailed'), body: error.message, detail: error.message })
      },
      settle: (_result, input) => {
        this.#rows.invalidate()
        this.#invalidateSection(input.id)
      },
    })

    this.patchSetting = createMutation('extensions.next.patchSetting', {
      key: (input) => settingKey(input.id, input.key),
      optimistic: (input) => patchSection(input.viewSpaceId, input.id, input.key, input.value),
      run: (input) => write(input, { [input.key]: input.value }),
      settle: (_result, input) => {
        this.#invalidateSection(input.id)
        this.#rows.invalidate()
      },
    })

    this.reenable = createMutation('extensions.next.reenable', {
      key: (id) => id,
      run: async (id) => {
        await (await deps.extensions()).commands.enable({ id })
      },
      onError: (error) => {
        notify({ level: 'error', source: 'settings.extensions', title: t('extensions.reenableFailed'), body: error.message, detail: error.message })
      },
      settle: () => this.#rows.invalidate(),
    })
  }

  rows(spaceId: string): Query<readonly ExtensionRowFacts[]> {
    return this.#rows.get(spaceId)
  }

  section(id: string, spaceId: string): Query<SettingsSectionFacts> {
    return this.#sections.get(sectionKey(spaceId, id))
  }

  #invalidateSection(id: string): void {
    for (const key of this.#sections.keys()) if (idOfSectionKey(key) === id) this.#sections.invalidate(key)
  }

  /** 第一次取数时订上推送(幂等)。 */
  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('extension.health', () => this.#rows.invalidate()),
      stream.onSignal('settings.changed', (payload) => {
        const id = (payload as { id?: unknown } | null)?.id
        this.#rows.invalidate()
        if (typeof id === 'string') this.#invalidateSection(id)
      }),
      stream.onReady(({ first }) => {
        if (first) return
        this.#rows.invalidate()
        this.#sections.invalidate()
      }),
    ]
  }

  /** 退订推送、缓存归零(测试与 HMR)。 */
  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.#rows.reset()
    this.#sections.reset()
  }
}
