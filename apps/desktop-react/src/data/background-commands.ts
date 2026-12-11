import { chooseBackend } from './backends'
import type { Mutation } from './kernel'
import { NextBackgroundCommands } from './next/background-commands-next'


export interface BackgroundCommandRow {
  readonly number: number
  readonly command: string
  readonly outputFile: string
  readonly startedAt: number
  readonly running: boolean
  readonly exitCode: number | null
  readonly signal: string | null
  readonly endedAt: number | null
}

export interface BackgroundCommandTarget {
  readonly sessionId: string
  readonly number: number
}

export interface BackgroundCommandsSlot {
  readonly useCommands: (sessionId: string) => readonly BackgroundCommandRow[] | undefined
  readonly stop: Mutation<BackgroundCommandTarget, void>
  readonly clearExited: Mutation<{ readonly sessionId: string }, void>
}

export interface BackgroundCommandsBackend {
  readonly commands?: BackgroundCommandsSlot
}

const NONE: BackgroundCommandsBackend = {}

const builtNext: { current?: NextBackgroundCommands } = {}

const legacyCommands = (): BackgroundCommandsBackend => NONE
const nextCommands = (): BackgroundCommandsBackend => {
  builtNext.current = new NextBackgroundCommands()
  return builtNext.current
}

export function backgroundCommandsBackend(): BackgroundCommandsBackend {
  return chooseBackend({ legacy: legacyCommands, next: nextCommands })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
