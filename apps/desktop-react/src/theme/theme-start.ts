import { chooseBackend } from '../data/backends'
import { NextThemeColors } from '../data/next/theme-colors-next'
import { startThemeSource, type ThemeProbe } from './theme-source'

export interface ThemeColorsSource {
  start(): Promise<ThemeProbe>
  close(): void
}

const legacyColors = (): ThemeColorsSource => ({ start: startThemeSource, close: () => undefined })
const nextColors = (): ThemeColorsSource => new NextThemeColors()

const running: { source: ThemeColorsSource | undefined } = { source: undefined }

export function startThemeColors(): Promise<ThemeProbe> {
  const source = chooseBackend({ legacy: legacyColors, next: nextColors })
  running.source = source
  return source.start()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    running.source?.close()
    running.source = undefined
  })
}
