import { chooseBackend } from './backends'
import { NextSessionContext } from './next/session-context-next'


export interface ContextRow {
  readonly id: string
  readonly name: string
  readonly source: string | null
  readonly tokens: number | null
  readonly text: string | null
}

export interface ContextToolGroup {
  readonly id: string
  readonly source: string
  readonly tokens: number | null
  readonly tools: readonly ContextTool[]
}

export interface ContextTool {
  readonly name: string
  readonly description: string
  readonly tokens: number | null
}

export interface ContextRules {
  readonly name: string
  readonly builtin: boolean
}

export interface SessionContextView {
  readonly measured: boolean
  readonly usedTokens: number | null
  readonly estimatedTokens: number | null
  readonly rules: ContextRules | null
  readonly system: readonly ContextRow[]
  readonly systemTokens: number | null
  readonly turn: readonly ContextRow[]
  readonly turnTokens: number | null
  readonly tools: readonly ContextToolGroup[]
  readonly toolsTokens: number | null
  readonly history: readonly ContextRow[]
  readonly historyTokens: number | null
}

export interface SessionContextRead {
  readonly phase: 'initial' | 'ready' | 'error'
  readonly view: SessionContextView | undefined
  readonly error: string | undefined
}

export interface RequestPreviewRead {
  readonly phase: 'initial' | 'ready' | 'error'
  readonly text: string | undefined
  readonly error: string | undefined
}

export interface SessionContextSlot {
  readonly useContext: (sessionId: string, active: boolean) => SessionContextRead
  readonly useRequestPreview: (sessionId: string, active: boolean) => RequestPreviewRead
}

export interface SessionContextBackend {
  readonly context?: SessionContextSlot
}

const NONE: SessionContextBackend = {}

const builtNext: { current?: NextSessionContext } = {}

const legacyContext = (): SessionContextBackend => NONE
const nextContext = (): SessionContextBackend => {
  builtNext.current = new NextSessionContext()
  return builtNext.current
}

export function sessionContextBackend(): SessionContextBackend {
  return chooseBackend({ legacy: legacyContext, next: nextContext })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
