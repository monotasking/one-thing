import { createMutation, createQuery, type Mutation } from './kernel'
import { browserSettingsPort } from './browser-settings-port'
import { notify } from '../services/notify'
import { t } from '../i18n'
import {
  DEFAULT_BROWSER_CDP_PORT,
  DEFAULT_BROWSER_PROFILE_ID,
  type AppSettings,
  type BrowserProfile,
  type BrowserSettings,
} from '@shared/ipc/settings'
import type { MCPServerConfig } from '@shared/ipc/mcp'


export const CHROME_DEVTOOLS_MCP_ID = 'chrome-devtools'

export interface BrowserSettingsView {
  enabled: boolean
  port: number
  mcpInstalled: boolean
  profiles: BrowserProfile[]
  defaultProfile: string
  searchEngine: string
}

export function toBrowserSettingsView(
  settings: Pick<AppSettings, 'browser' | 'mcp'>,
): BrowserSettingsView {
  const cdp = settings.browser?.cdp
  const profiles = (settings.browser?.profiles ?? []).filter((row) => Boolean(row?.id))
  const rows = profiles.length > 0 ? profiles : [{ id: DEFAULT_BROWSER_PROFILE_ID, name: '' }]
  const wanted = settings.browser?.defaultProfile
  return {
    enabled: cdp?.enabled === true,
    port: typeof cdp?.port === 'number' && cdp.port > 0 ? cdp.port : DEFAULT_BROWSER_CDP_PORT,
    mcpInstalled: hasChromeDevtoolsMcp(settings.mcp?.servers),
    profiles: rows,
    defaultProfile: rows.some((row) => row.id === wanted) ? wanted! : rows[0]!.id,
    searchEngine: settings.browser?.searchEngine || 'google',
  }
}

export function hasChromeDevtoolsMcp(servers: readonly MCPServerConfig[] | undefined): boolean {
  return (servers ?? []).some((server) => server.id === CHROME_DEVTOOLS_MCP_ID)
}

export function chromeDevtoolsMcpConfig(port: number): MCPServerConfig {
  return {
    id: CHROME_DEVTOOLS_MCP_ID,
    name: CHROME_DEVTOOLS_MCP_ID,
    transport: 'stdio',
    enabled: true,
    command: 'npx',
    args: ['-y', 'chrome-devtools-mcp@latest', '--browserUrl', `http://127.0.0.1:${port}`],
  }
}

export function chromeDevtoolsMcpSnippet(port: number): string {
  const config = chromeDevtoolsMcpConfig(port)
  return `${JSON.stringify(
    {
      mcpServers: {
        [CHROME_DEVTOOLS_MCP_ID]: { command: config.command, args: config.args },
      },
    },
    null,
    2,
  )}\n`
}

export const browserSettingsQuery = createQuery<BrowserSettingsView>('browserSettings', async () => {
  const port = await browserSettingsPort()
  const response = await port.readSettings()
  if (!response.success || !response.settings) {
    throw new Error(response.error || 'settings.getSettings 未成功')
  }
  return toBrowserSettingsView(response.settings)
})

async function readSettingsForWrite(): Promise<AppSettings> {
  const port = await browserSettingsPort()
  const response = await port.readSettings()
  if (!response.success || !response.settings) {
    throw new Error(response.error || 'settings.getSettings 未成功')
  }
  return response.settings
}

async function saveSettings(next: AppSettings): Promise<void> {
  const port = await browserSettingsPort()
  const response = await port.saveSettings(next)
  if (!response.success) throw new Error(response.error || 'settings.saveSettings 未成功')
}

function patchBrowserSettings(
  current: AppSettings,
  patch: Partial<BrowserSettings>,
): BrowserSettings {
  const view = toBrowserSettingsView(current)
  return {
    cdp: { enabled: view.enabled, port: view.port },
    profiles: view.profiles,
    defaultProfile: view.defaultProfile,
    searchEngine: view.searchEngine,
    ...patch,
  }
}

export const setBrowserCdpEnabledMutation: Mutation<boolean, void> = createMutation<boolean, void>(
  'browserSettings.setCdpEnabled',
  {
    optimistic: (enabled) =>
      browserSettingsQuery.patch((prev) => (prev ? { ...prev, enabled } : prev)),
    run: async (enabled) => {
      const current = await readSettingsForWrite()
      await saveSettings({
        ...current,
        browser: patchBrowserSettings(current, {
          cdp: { enabled, port: current.browser?.cdp?.port ?? DEFAULT_BROWSER_CDP_PORT },
        }),
      })
    },
    onError: (error) => {
      notify({
        level: 'error',
        source: 'settings.browser',
        title: t('browser.cdpSaveFailed'),
        body: error.message,
        detail: error.message,
      })
    },
    settle: () => browserSettingsQuery.invalidate(),
  },
)

export const installChromeDevtoolsMcpMutation: Mutation<void, void> = createMutation<void, void>(
  'browserSettings.installChromeDevtoolsMcp',
  {
    run: async () => {
      const current = await readSettingsForWrite()
      const servers = current.mcp?.servers ?? []
      if (hasChromeDevtoolsMcp(servers)) return
      const port = current.browser?.cdp?.port ?? DEFAULT_BROWSER_CDP_PORT
      await saveSettings({
        ...current,
        mcp: {
          enabled: current.mcp?.enabled ?? true,
          ...current.mcp,
          servers: [...servers, chromeDevtoolsMcpConfig(port)],
        },
      })
    },
    onError: (error) => {
      notify({
        level: 'error',
        source: 'settings.browser',
        title: t('browser.mcpInstallFailed'),
        body: error.message,
        detail: error.message,
      })
    },
    settle: () => browserSettingsQuery.invalidate(),
  },
)


export interface BrowserProfileTableView {
  profiles: BrowserProfile[]
  defaultProfile: string
}

export function nextBrowserProfileId(existing: readonly BrowserProfile[]): string {
  const taken = new Set(existing.map((row) => row.id))
  for (let i = 0; i < 1000; i += 1) {
    const id = `p${Math.random().toString(36).slice(2, 8)}`
    if (!taken.has(id)) return id
  }
  return `p${Date.now().toString(36)}`
}

export function addBrowserProfile(table: BrowserProfileTableView, name: string): BrowserProfileTableView {
  const id = nextBrowserProfileId(table.profiles)
  return { ...table, profiles: [...table.profiles, { id, name: name.slice(0, 64) }] }
}

export function renameBrowserProfile(
  table: BrowserProfileTableView,
  id: string,
  name: string,
): BrowserProfileTableView {
  return {
    ...table,
    profiles: table.profiles.map((row) => (row.id === id ? { ...row, name: name.slice(0, 64) } : row)),
  }
}

export function removeBrowserProfile(table: BrowserProfileTableView, id: string): BrowserProfileTableView {
  if (table.profiles.length <= 1) return table
  const profiles = table.profiles.filter((row) => row.id !== id)
  if (profiles.length === table.profiles.length) return table
  return {
    profiles,
    defaultProfile: profiles.some((row) => row.id === table.defaultProfile)
      ? table.defaultProfile
      : profiles[0]!.id,
  }
}

export function setDefaultBrowserProfile(
  table: BrowserProfileTableView,
  id: string,
): BrowserProfileTableView {
  return table.profiles.some((row) => row.id === id) ? { ...table, defaultProfile: id } : table
}

export const saveBrowserProfilesMutation: Mutation<BrowserProfileTableView, void> = createMutation<
  BrowserProfileTableView,
  void
>('browserSettings.saveProfiles', {
  optimistic: (table) =>
    browserSettingsQuery.patch((prev) =>
      prev ? { ...prev, profiles: table.profiles, defaultProfile: table.defaultProfile } : prev,
    ),
  run: async (table) => {
    const current = await readSettingsForWrite()
    await saveSettings({
      ...current,
      browser: patchBrowserSettings(current, {
        profiles: table.profiles,
        defaultProfile: table.defaultProfile,
      }),
    })
  },
  onError: (error) => {
    notify({
      level: 'error',
      source: 'settings.browser',
      title: t('browser.profileSaveFailed'),
      body: error.message,
      detail: error.message,
    })
  },
  settle: () => browserSettingsQuery.invalidate(),
})

export const setBrowserSearchEngineMutation: Mutation<string, void> = createMutation<string, void>(
  'browserSettings.setSearchEngine',
  {
    optimistic: (searchEngine) =>
      browserSettingsQuery.patch((prev) => (prev ? { ...prev, searchEngine } : prev)),
    run: async (searchEngine) => {
      const current = await readSettingsForWrite()
      await saveSettings({ ...current, browser: patchBrowserSettings(current, { searchEngine }) })
    },
    onError: (error) => {
      notify({
        level: 'error',
        source: 'settings.browser',
        title: t('browser.searchEngineSaveFailed'),
        body: error.message,
        detail: error.message,
      })
    },
    settle: () => browserSettingsQuery.invalidate(),
  },
)

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    browserSettingsQuery.reset()
    setBrowserCdpEnabledMutation.reset()
    installChromeDevtoolsMcpMutation.reset()
    saveBrowserProfilesMutation.reset()
    setBrowserSearchEngineMutation.reset()
  })
}
