import type { ContractClient } from '@onething/client-next/client-next-client'
import { computerContract, type ComputerContract, type ComputerStatus } from '@onething/contract/computer'
import { settingsContract, type SettingsContract } from '@onething/contract/settings'
import type { ComputerAppChoice, ComputerPermissionsView, ComputerSettingsBackend, ComputerSettingsView } from '../computer-settings-backend'
import { createMutation, createQuery, type Mutation, type Query } from '../kernel'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'
import { settingsChangedFor } from './settings-write'


export type NextComputerSettingsFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextComputerSettingsDeps {
  readonly computer: () => Promise<ContractClient<ComputerContract>>
  readonly settings: () => Promise<ContractClient<SettingsContract>>
  readonly stream: () => NextComputerSettingsFeed
}

const DEFAULT_DEPS: NextComputerSettingsDeps = { computer: () => nextApi(computerContract), settings: () => nextApi(settingsContract), stream: nextStream }

/** 扩展 computer 自己那一节设置的 id。 */
export const COMPUTER_SETTINGS_SECTION = 'computer'

/** 状态 + 那一节设置 → 设置页的样子。「以后不再问」两张表合成一张:操作的授权也算查看的授权。 */
export function computerSettingsViewOf(status: ComputerStatus, value: Readonly<Record<string, unknown>>): ComputerSettingsView {
  const act = new Set(status.alwaysAct)
  const apps = [...status.alwaysAct, ...status.alwaysView.filter((app) => !act.has(app))]
  return {
    enabled: status.enabled,
    driver: status.driver,
    activeDriver: status.activeDriver,
    drivers: status.drivers.map(({ id, name, available, reason }) => ({ id, name, available, reason })),
    allowSystemSettings: value.allowSystemSettings === true,
    miniWindow: value.miniWindow !== false,
    liveView: value.liveView !== false,
    screenCursor: value.screenCursor === true,
    neverApps: Array.isArray(value.neverApps) ? value.neverApps.filter((one): one is string => typeof one === 'string') : [],
    granted: apps.map((app) => ({ app, act: act.has(app) })),
    conflicts: status.conflicts,
  }
}

/**
 * 「电脑操控」设置页的数据:首读 computer.status 与 computer 那一节设置;改开关、驱动、系统设置放行写那一节设置
 * (扩展收到改动会换驱动、重查可用性、再发一次 computer.status);撤销走 computer.revoke。
 * 权限另一只查询:它会拉起驱动,只在页面要看时才问,换驱动后作废重问;「请求授权」走 computer.requestPermissions,答完重问。
 */
export class NextComputerSettings implements ComputerSettingsBackend {
  readonly #deps: NextComputerSettingsDeps
  readonly #status: Query<ComputerSettingsView>
  readonly #permissions: Query<ComputerPermissionsView | null>
  readonly #apps: Query<readonly ComputerAppChoice[] | null>
  readonly setEnabled: Mutation<boolean, void>
  readonly setDriver: Mutation<string, void>
  readonly setAllowSystemSettings: Mutation<boolean, void>
  readonly setMiniWindow: Mutation<boolean, void>
  readonly setLiveView: Mutation<boolean, void>
  readonly setScreenCursor: Mutation<boolean, void>
  readonly revoke: Mutation<string, void>
  readonly setNeverApps: Mutation<readonly string[], void>
  readonly requestPermissions: Mutation<void, void>
  #offs: Array<() => void> | undefined

  constructor(deps: NextComputerSettingsDeps = DEFAULT_DEPS) {
    this.#deps = deps
    this.#status = createQuery<ComputerSettingsView>('computer.next.settings', async () => {
      this.#listen()
      const [{ status }, section] = await Promise.all([(await deps.computer()).queries.status({}), (await deps.settings()).queries.get({ id: COMPUTER_SETTINGS_SECTION })])
      return computerSettingsViewOf(status, section.value)
    })
    this.#permissions = createQuery<ComputerPermissionsView | null>('computer.next.permissions', async () => {
      this.#listen()
      return (await (await deps.computer()).queries.permissions({})).permissions
    })
    this.#apps = createQuery<readonly ComputerAppChoice[] | null>('computer.next.apps', async () => (await (await deps.computer()).queries.apps({})).apps)
    const patch = async (value: Record<string, unknown>) => {
      await (await deps.settings()).commands.patch({ id: COMPUTER_SETTINGS_SECTION, patch: value })
    }
    this.setEnabled = createMutation('computer.next.setEnabled', {
      optimistic: (enabled) => this.#status.patch((prev) => prev && { ...prev, enabled }),
      run: (enabled) => patch({ enabled }),
      settle: () => this.#status.invalidate(),
    })
    this.setDriver = createMutation('computer.next.setDriver', {
      optimistic: (driver) => this.#status.patch((prev) => prev && { ...prev, driver }),
      run: (driver) => patch({ driver }),
      settle: () => {
        this.#status.invalidate()
        this.#permissions.invalidate()
        this.#apps.invalidate()
      },
    })
    this.setAllowSystemSettings = createMutation('computer.next.setAllowSystemSettings', {
      optimistic: (allowSystemSettings) => this.#status.patch((prev) => prev && { ...prev, allowSystemSettings }),
      run: (allowSystemSettings) => patch({ allowSystemSettings }),
      settle: () => this.#status.invalidate(),
    })
    this.setMiniWindow = createMutation('computer.next.setMiniWindow', {
      optimistic: (miniWindow) => this.#status.patch((prev) => prev && { ...prev, miniWindow }),
      run: (miniWindow) => patch({ miniWindow }),
      settle: () => this.#status.invalidate(),
    })
    this.setLiveView = createMutation('computer.next.setLiveView', {
      optimistic: (liveView) => this.#status.patch((prev) => prev && { ...prev, liveView }),
      run: (liveView) => patch({ liveView }),
      settle: () => this.#status.invalidate(),
    })
    this.setScreenCursor = createMutation('computer.next.setScreenCursor', {
      optimistic: (screenCursor) => this.#status.patch((prev) => prev && { ...prev, screenCursor }),
      run: (screenCursor) => patch({ screenCursor }),
      settle: () => this.#status.invalidate(),
    })
    this.revoke = createMutation('computer.next.revoke', {
      key: (app) => app,
      optimistic: (app) => this.#status.patch((prev) => prev && { ...prev, granted: prev.granted.filter((one) => one.app !== app) }),
      run: async (app) => {
        await (await deps.computer()).commands.revoke({ app })
      },
      settle: () => this.#status.invalidate(),
    })
    this.setNeverApps = createMutation('computer.next.setNeverApps', {
      optimistic: (neverApps) => this.#status.patch((prev) => prev && { ...prev, neverApps }),
      run: (neverApps) => patch({ neverApps: [...neverApps] }),
      settle: () => this.#status.invalidate(),
    })
    this.requestPermissions = createMutation('computer.next.requestPermissions', {
      run: async () => {
        await (await deps.computer()).commands.requestPermissions({})
      },
      settle: () => this.#permissions.invalidate(),
    })
  }

  status(): Query<ComputerSettingsView> {
    return this.#status
  }

  permissions(): Query<ComputerPermissionsView | null> {
    return this.#permissions
  }

  apps(): Query<readonly ComputerAppChoice[] | null> {
    return this.#apps
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('computer.status', () => { this.#status.invalidate() }),
      stream.onSignal('settings.changed', (payload) => { if (settingsChangedFor(payload, COMPUTER_SETTINGS_SECTION)) this.#status.invalidate() }),
      stream.onReady(({ first }) => {
        if (first) return
        this.#status.invalidate()
        this.#permissions.invalidate()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
    this.#status.reset()
    this.#permissions.reset()
    this.#apps.reset()
    for (const mutation of [this.setEnabled, this.setDriver, this.setAllowSystemSettings, this.setMiniWindow, this.setLiveView, this.setScreenCursor, this.revoke, this.setNeverApps, this.requestPermissions]) mutation.reset()
  }
}
