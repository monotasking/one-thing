import { chooseBackend } from './backends'
import type { AgentRulesBackend } from './agent-rules-backend'
import { NextAgentRulesBackend } from './next/agent-rules-next'

const builtNext: { current?: NextAgentRulesBackend } = {}

const nextRules = (): AgentRulesBackend => {
  builtNext.current = new NextAgentRulesBackend()
  return builtNext.current
}

export function agentRulesBackend(): AgentRulesBackend | undefined {
  return chooseBackend({ next: nextRules })
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
