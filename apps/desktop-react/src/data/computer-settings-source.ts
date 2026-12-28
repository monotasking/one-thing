import { chooseBackend } from './backends'
import type { ComputerSettingsBackend } from './computer-settings-backend'
import { NextComputerSettings } from './next/computer-settings-next'

const builtNext: { current?: NextComputerSettings } = {}

const nextComputerSettings = (): ComputerSettingsBackend => {
  builtNext.current = new NextComputerSettings()
  return builtNext.current
}

/** 电脑操控只在新后端上有;旧后端答 undefined,那一页不画。 */
export function computerSettingsBackend(): ComputerSettingsBackend | undefined {
  return chooseBackend({ next: nextComputerSettings })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
