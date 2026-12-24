import type { AgentKind } from '@onething/contract/agent'
import { TIMER_PROPOSE_TOOL } from '@onething/contract/timer'
import { LOAD_TOOL_ID, type ExtensionTexts } from '@onething/backend-next/extension'
import type { AgentDefinition } from './agent-definition.js'

export interface BuiltinAgent extends AgentDefinition {
  readonly file: null
  readonly tools: readonly string[]
}

export const BUILTIN_AGENT_TEXTS: Readonly<Record<AgentKind, string>> = {
  chat: 'agent-chat.md',
  coding: 'agent-coding.md',
  project: 'agent-project.md',
  thread: 'agent-thread.md',
  channel: 'agent-channel.md',
}

const BUILTIN_AGENT_TOOLS: Readonly<Record<AgentKind, readonly string[]>> = {
  chat: ['web_search', 'web_fetch', 'deep_search', TIMER_PROPOSE_TOOL],
  coding: ['local', 'project', LOAD_TOOL_ID, 'web_search', 'web_fetch', 'deep_search', TIMER_PROPOSE_TOOL],
  project: ['project', 'read', 'write', 'stop', LOAD_TOOL_ID, 'web_search', 'web_fetch', 'deep_search', TIMER_PROPOSE_TOOL],
  thread: ['local', LOAD_TOOL_ID, 'web_search', 'web_fetch', 'deep_search'],
  channel: ['project', 'read', 'write', 'stop', LOAD_TOOL_ID, 'web_search', 'web_fetch', 'deep_search'],
}

export const BUILTIN_AGENT_NAMES: ReadonlySet<string> = new Set(Object.keys(BUILTIN_AGENT_TEXTS))

export function builtinAgents(texts: ExtensionTexts): Readonly<Record<AgentKind, BuiltinAgent>> {
  const agent = (kind: AgentKind): BuiltinAgent => ({
    name: kind,
    file: null,
    kinds: [kind],
    providerId: null,
    modelId: null,
    thinking: null,
    skills: null,
    tools: BUILTIN_AGENT_TOOLS[kind],
    instructions: texts.get(BUILTIN_AGENT_TEXTS[kind]),
    problems: [],
  })
  return { chat: agent('chat'), coding: agent('coding'), project: agent('project'), thread: agent('thread'), channel: agent('channel') }
}
