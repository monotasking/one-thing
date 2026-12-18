import { THINKING_LEVELS, type ThinkingLevel } from '@onething/contract/stages'
import { agentKindSchema, type AgentCard, type AgentKind } from '@onething/contract/agent'

export interface AgentDefinition {
  readonly name: string
  readonly file: string | null
  readonly kinds: readonly AgentKind[]
  readonly providerId: string | null
  readonly modelId: string | null
  readonly thinking: ThinkingLevel | null
  readonly skills: readonly string[] | null
  readonly tools: readonly string[] | null
  readonly instructions: string
  readonly problems: readonly string[]
}

export const AGENT_FILE_PATTERN = /^[a-z0-9][a-z0-9._-]*\.md$/i

const AGENT_KINDS: readonly AgentKind[] = agentKindSchema.options

export function parseAgentFile(file: string, text: string): AgentDefinition {
  const fallbackName = file.replace(/^.*\//, '').replace(/\.md$/i, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  const header = new Map<string, string>()
  let body = text
  if (match !== null) {
    body = match[2]
    for (const line of match[1].split(/\r?\n/)) {
      const colon = line.indexOf(':')
      if (colon < 0) continue
      header.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
    }
  }
  const tools = header.get('tools')
  const kind = kindsOf(header.get('kind'))
  const skills = header.get('skills')
  const thinking = thinkingOf(header.get('thinking'))
  return {
    name: header.get('name') || fallbackName,
    file,
    kinds: kind.kinds,
    providerId: header.get('provider') || null,
    modelId: header.get('model') || null,
    thinking: thinking.level,
    skills: skills === undefined ? null : listOf(skills),
    tools: tools === undefined ? null : listOf(tools),
    instructions: body.trim(),
    problems: [...kind.problems, ...thinking.problems],
  }
}

export function withBuiltinClash(definition: AgentDefinition, builtinNames: ReadonlySet<string>): AgentDefinition {
  if (definition.file === null || !builtinNames.has(definition.name)) return definition
  return { ...definition, name: definition.file.replace(/^.*\//, ''), problems: [...definition.problems, `与内置 agent 同名:${definition.name}`] }
}

export function cardOf(definition: AgentDefinition, unknown: readonly string[]): AgentCard {
  return {
    name: definition.name,
    builtin: definition.file === null,
    file: definition.file,
    kinds: [...definition.kinds],
    providerId: definition.providerId,
    modelId: definition.modelId,
    thinking: definition.thinking,
    skills: definition.skills === null ? null : [...definition.skills],
    tools: definition.tools === null ? null : [...definition.tools],
    unknown: [...unknown],
    instructions: definition.instructions,
    problems: [...definition.problems],
  }
}

function kindsOf(line: string | undefined): { kinds: readonly AgentKind[]; problems: readonly string[] } {
  const written = line === undefined ? [] : listOf(line.toLowerCase())
  if (written.length === 0) return { kinds: AGENT_KINDS, problems: [] }
  return {
    kinds: AGENT_KINDS.filter((kind) => written.includes(kind)),
    problems: written.filter((word) => !agentKindSchema.safeParse(word).success).map((word) => `kind 不认识:${word}`),
  }
}

function thinkingOf(line: string | undefined): { level: ThinkingLevel | null; problems: readonly string[] } {
  const written = line?.toLowerCase() ?? ''
  if (written === '') return { level: null, problems: [] }
  const level = THINKING_LEVELS.find((candidate) => candidate === written) ?? null
  return { level, problems: level === null ? [`thinking 不认识:${written}(只有 ${THINKING_LEVELS.join('、')})`] : [] }
}

function listOf(line: string): string[] {
  return line.split(',').map((t) => t.trim()).filter((t) => t.length > 0)
}
