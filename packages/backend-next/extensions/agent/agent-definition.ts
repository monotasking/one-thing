import type { AgentCard } from '@onething/contract/agent'

export interface AgentDefinition {
  readonly name: string
  readonly file: string
  readonly providerId: string | null
  readonly modelId: string | null
  readonly tools: readonly string[] | null
  readonly instructions: string
}

export const AGENT_FILE_PATTERN = /^[a-z0-9][a-z0-9._-]*\.md$/i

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
  return {
    name: header.get('name') || fallbackName,
    file,
    providerId: header.get('provider') || null,
    modelId: header.get('model') || null,
    tools: tools === undefined ? null : tools.split(',').map((t) => t.trim()).filter((t) => t.length > 0),
    instructions: body.trim(),
  }
}

export function cardOf(definition: AgentDefinition): AgentCard {
  return {
    name: definition.name,
    file: definition.file,
    providerId: definition.providerId,
    modelId: definition.modelId,
    tools: definition.tools === null ? null : [...definition.tools],
    instructionChars: definition.instructions.length,
  }
}
