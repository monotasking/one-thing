import type { ContractClient } from '@onething/client-next/client-next-client'
import { themeAccentSchema, themeContract, type ThemeContract, type ThemeSummary } from '@onething/contract/theme'
import type { ThemeSettingsBackend } from '../theme-settings-backend'
import type { ThemeMode, ThemeRow, ThemeSettingsView } from '../theme-settings-model'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

export type NextThemeSettingsFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextThemeSettingsDeps {
  readonly theme: () => Promise<ContractClient<ThemeContract>>
  readonly stream: () => NextThemeSettingsFeed
}

const DEFAULT_DEPS: NextThemeSettingsDeps = { theme: () => nextApi(themeContract), stream: nextStream }

function previewColorsOf(preview: ThemeSummary['preview']): ThemeRow['previewColors'] {
  return { bg: preview.background, sidebar: preview.sidebar, accent: preview.accent, text: preview.text }
}

export function themeMetaOf(summary: ThemeSummary): ThemeRow {
  return {
    id: summary.id,
    name: summary.name,
    type: 'full',
    source: 'builtin',
    colorScheme: summary.colorScheme,
    previewColors: previewColorsOf(summary.preview),
    ...(summary.lightPreview ? { lightPreviewColors: previewColorsOf(summary.lightPreview) } : {}),
  }
}

export class NextThemeSettings implements ThemeSettingsBackend {
  readonly #deps: NextThemeSettingsDeps

  constructor(deps: NextThemeSettingsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  async read(): Promise<ThemeSettingsView> {
    const api = await this.#deps.theme()
    const [state, listed] = await Promise.all([api.queries.state({}), api.queries.list({})])
    return {
      mode: state.preference,
      lightThemeId: state.lightThemeId,
      darkThemeId: state.darkThemeId,
      themes: listed.themes.map(themeMetaOf),
      accent: { value: state.accent, swatches: listed.accents },
    }
  }

  async setMode(mode: ThemeMode): Promise<void> {
    await (await this.#deps.theme()).commands.set({ preference: mode })
  }

  async setLightTheme(themeId: string): Promise<void> {
    await (await this.#deps.theme()).commands.set({ lightThemeId: themeId })
  }

  async setDarkTheme(themeId: string): Promise<void> {
    await (await this.#deps.theme()).commands.set({ darkThemeId: themeId })
  }

  async setAccent(accent: string): Promise<void> {
    await (await this.#deps.theme()).commands.set({ accent: themeAccentSchema.parse(accent) })
  }

  async listen(onChanged: () => void): Promise<() => void> {
    const stream = this.#deps.stream()
    const offs = [
      stream.onSignal('theme.changed', onChanged),
      stream.onReady(({ first }) => {
        if (!first) onChanged()
      }),
    ]
    return () => {
      for (const off of offs) off()
    }
  }
}
