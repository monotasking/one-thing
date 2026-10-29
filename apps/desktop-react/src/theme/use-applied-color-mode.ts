import { useSyncExternalStore } from 'react'
import { onThemeApplied, themeProbe } from './theme-source'

const subscribe = (onChange: () => void): (() => void) => onThemeApplied(() => onChange())

const currentMode = (): 'light' | 'dark' => themeProbe().mode ?? 'light'

export function useAppliedColorMode(): 'light' | 'dark' {
  return useSyncExternalStore(subscribe, currentMode, currentMode)
}
