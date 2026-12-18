import { ContractError } from '@onething/contract/contract-define'
import type { AgentKind } from '@onething/contract/agent'
import type { SessionSetting } from '@onething/backend-next/extension'
import type { AgentDefinition } from './agent-definition.js'
import { agentKindOf, unusableReason, type AgentFallbackReason } from './agent-selection.js'

export const AGENT_SETTING = 'agent'
export const SYSTEM_SETTING = 'system'

export const REFUSAL_TEXTS: Readonly<Record<AgentFallbackReason, string>> = {
  missing: '目录里没有这个文件了',
  invalid: '定义有问题',
  'kind-mismatch': '不能用在这种会话里',
}

export function agentSetting(get: (name: string) => AgentDefinition | null): SessionSetting<string> {
  return {
    key: AGENT_SETTING,
    label: 'agent',
    check: (value, { identity }) => {
      const name = requireText(AGENT_SETTING, value)
      const kind = agentKindOf(identity)
      if (name === kind) return name
      const definition = get(name)
      if (definition === null) throw new ContractError('AGENT_NOT_FOUND', `目录里没有这个 agent:${name};要用这种会话的内置那只,写 ${kind}`)
      rejectUnusable(definition, kind)
      return name
    },
    summary: (name) => name,
  }
}

export const systemSetting: SessionSetting<string> = {
  key: SYSTEM_SETTING,
  label: '指令',
  check: (value) => requireText(SYSTEM_SETTING, value),
  summary: (text) => `自己写的一段,${text.length} 个字`,
}

export function rejectUnusable(definition: AgentDefinition, kind: AgentKind): void {
  const reason = unusableReason(definition, kind)
  if (reason === 'invalid') throw new ContractError('AGENT_INVALID', `agent ${definition.name}(${definition.file})有问题:${definition.problems.join(';')}`)
  if (reason === 'kind-mismatch') throw new ContractError('AGENT_KIND_MISMATCH', `agent ${definition.name} 的 kind 是 ${definition.kinds.join(', ')},不含 ${kind},不能用在 ${kind} 这种会话里(改 ${definition.file} 的 frontmatter kind)`)
}

function requireText(key: string, value: unknown): string {
  if (typeof value === 'string' && value.trim().length > 0) return value
  throw new ContractError('SETTING_INVALID', `${key} 要给一段不空的文字`)
}
