import type { ContractClient } from '@onething/client-next/client-next-client'
import { themeContract, type ThemeContract, type ThemeMode, type ThemePreference } from '@onething/contract/theme'
import { onSystemThemeChanged, systemTheme } from '../../platform/host'
import { commitThemeColors, noteThemeFailure, themeProbe, type ThemeProbe } from '../../theme/theme-source'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

export type NextThemeFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextThemeColorsDeps {
  readonly theme: () => Promise<ContractClient<ThemeContract>>
  readonly stream: () => NextThemeFeed
  readonly systemTheme: () => ThemeMode
  readonly onSystemThemeChanged: (callback: (mode: ThemeMode) => void) => () => void
}

const DEFAULT_DEPS: NextThemeColorsDeps = { theme: () => nextApi(themeContract), stream: nextStream, systemTheme, onSystemThemeChanged }

export function modeFor(preference: ThemePreference, system: ThemeMode): ThemeMode {
  return preference === 'system' ? system : preference
}

export class NextThemeColors {
  readonly #deps: NextThemeColorsDeps
  #offs: Array<() => void> | undefined
  #preference: ThemePreference = 'system'
  #generation = 0

  constructor(deps: NextThemeColorsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  start(): Promise<ThemeProbe> {
    this.#listen()
    return this.refresh()
  }

  async refresh(): Promise<ThemeProbe> {
    const generation = ++this.#generation
    try {
      const api = await this.#deps.theme()
      const state = await api.queries.state({})
      const mode = modeFor(state.preference, this.#deps.systemTheme())
      const colors = await api.queries.colors({ mode })
      if (generation !== this.#generation) return themeProbe()
      this.#preference = state.preference
      return commitThemeColors({ themeId: colors.themeId, mode }, colors.variables)
    } catch (error) {
      if (generation !== this.#generation) return themeProbe()
      return noteThemeFailure(error instanceof Error ? error.message : String(error))
    }
  }

  #listen(): void {
    if (this.#offs) return
    const stream = this.#deps.stream()
    this.#offs = [
      stream.onSignal('theme.changed', () => void this.refresh()),
      stream.onReady(({ first }) => {
        if (!first) void this.refresh()
      }),
      this.#deps.onSystemThemeChanged(() => {
        if (this.#preference === 'system') void this.refresh()
      }),
    ]
  }

  close(): void {
    for (const off of this.#offs ?? []) off()
    this.#offs = undefined
  }
}
