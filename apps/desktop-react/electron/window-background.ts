import { readFileSync, writeFileSync } from 'node:fs'

export const FALLBACK_WINDOW_BACKGROUND = { light: '#fafaf8', dark: '#111111' } as const

const HEX_COLOR = /^#[0-9a-f]{6}$/i

export function isWindowBackground(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value)
}

export interface WindowBackgroundMemory {
  initial(systemIsDark: boolean): string
  remember(color: string): void
}

export function createWindowBackgroundMemory(file: string): WindowBackgroundMemory {
  let remembered = readRemembered(file)
  return {
    initial: systemIsDark => remembered ?? (systemIsDark ? FALLBACK_WINDOW_BACKGROUND.dark : FALLBACK_WINDOW_BACKGROUND.light),
    remember(color) {
      if (color === remembered) return
      remembered = color
      writeFileSync(file, JSON.stringify({ color }))
    },
  }
}

function readRemembered(file: string): string | undefined {
  try {
    const { color } = JSON.parse(readFileSync(file, 'utf8')) as { color?: unknown }
    return isWindowBackground(color) ? color : undefined
  } catch {
    return undefined
  }
}
