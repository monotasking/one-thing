import { chooseBackend } from './backends'
import type { AgentRulesBackend } from './agent-rules-backend'
import { NextAgentRulesBackend } from './next/agent-rules-next'

/**
 * 「对话规则」用哪套实现(接缝 `agent-rules-backend.ts`)。只有新后端有这件事 —— 只交 `next`,旧后端下答 undefined(扩展页本来就只在
 * 新后端下列)。判据只在 `backends.ts`。
 */
const builtNext: { current?: NextAgentRulesBackend } = {}

const nextRules = (): AgentRulesBackend => {
  builtNext.current = new NextAgentRulesBackend()
  return builtNext.current
}

export function agentRulesBackend(): AgentRulesBackend | undefined {
  return chooseBackend({ next: nextRules })
}

/** **HMR 退役**:复用新后端那一份的 `close()`。 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    builtNext.current?.close()
    builtNext.current = undefined
  })
}
