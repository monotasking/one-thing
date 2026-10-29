import { chooseBackend } from './backends'
import { createMutation, createQuery, type Mutation } from './kernel'
import { NextThemeSettings } from './next/theme-settings-next'
import type { ThemeSettingsBackend } from './theme-settings-backend'
import { legacyThemeSettings } from './theme-settings-backend-legacy'
import type { ThemeMode, ThemeSettingsView } from './theme-settings-model'
import { notify } from '../services/notify'
import { t } from '../i18n'

export type { ThemeSettingsView, ThemeMode }

const legacyBackend = (): ThemeSettingsBackend => legacyThemeSettings
const nextBackend = (): ThemeSettingsBackend => new NextThemeSettings()

const override: { backend: ThemeSettingsBackend | undefined } = { backend: undefined }

export function configureThemeSettingsBackendForTest(backend: ThemeSettingsBackend | undefined): void {
  override.backend = backend
}

function backend(): ThemeSettingsBackend {
  return override.backend ?? chooseBackend({ legacy: legacyBackend, next: nextBackend })
}

export const themeSettingsQuery = createQuery<ThemeSettingsView>('themeSettings', () => backend().read())

function failed(error: Error): void {
  notify({
    level: 'error',
    source: 'settings.theme',
    title: t('settings.themeSaveFailed'),
    body: error.message,
    detail: error.message,
  })
}

function themeWrite<T extends string>(
  name: string,
  write: (backend: ThemeSettingsBackend, value: T) => Promise<void>,
  project: (view: ThemeSettingsView, value: T) => ThemeSettingsView,
): Mutation<T, void> {
  return createMutation<T, void>(name, {
    optimistic: (value) => themeSettingsQuery.patch((prev) => (prev ? project(prev, value) : prev)),
    run: (value) => write(backend(), value),
    onError: failed,
    settle: () => themeSettingsQuery.invalidate(),
  })
}

export const setThemeModeMutation: Mutation<ThemeMode, void> = themeWrite<ThemeMode>(
  'themeSettings.setMode',
  (target, mode) => target.setMode(mode),
  (view, mode) => ({ ...view, mode }),
)

export const setLightThemeMutation: Mutation<string, void> = themeWrite<string>(
  'themeSettings.setLightTheme',
  (target, themeId) => target.setLightTheme(themeId),
  (view, lightThemeId) => ({ ...view, lightThemeId }),
)

export const setDarkThemeMutation: Mutation<string, void> = themeWrite<string>(
  'themeSettings.setDarkTheme',
  (target, themeId) => target.setDarkTheme(themeId),
  (view, darkThemeId) => ({ ...view, darkThemeId }),
)

export const setAccentMutation: Mutation<string, void> = themeWrite<string>(
  'themeSettings.setAccent',
  (target, accent) => target.setAccent(accent),
  (view, value) => (view.accent ? { ...view, accent: { ...view.accent, value } } : view),
)

const listening: { off: (() => void) | undefined; starting: Promise<void> | undefined } = { off: undefined, starting: undefined }

export function startThemeSettingsSource(): Promise<void> {
  listening.starting ??= backend()
    .listen(() => void themeSettingsQuery.invalidate())
    .then((off) => {
      listening.off?.()
      listening.off = off
    })
    .catch(() => undefined)
  return listening.starting
}

export function resetThemeSettingsSourceForTest(): void {
  listening.off?.()
  listening.off = undefined
  listening.starting = undefined
  themeSettingsQuery.reset()
  setThemeModeMutation.reset()
  setLightThemeMutation.reset()
  setDarkThemeMutation.reset()
  setAccentMutation.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetThemeSettingsSourceForTest()
  })
}
