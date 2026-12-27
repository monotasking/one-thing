import type { MessageKey } from '../i18n'
import {
  MCP_SERVER_REDACTED_SECRET,
  type MCPConnectionStatus,
  type MCPServerConfig,
  type MCPServerState,
  type MCPTransportType,
} from '@shared/mcp/types'


export type ConnectorStatus = MCPConnectionStatus

export interface ConnectorRow {
  readonly id: string
  readonly name: string
  readonly transport: MCPTransportType
  readonly enabled: boolean
  readonly status: ConnectorStatus
  readonly error?: string
  readonly toolCount: number
  readonly tools: readonly string[]
  readonly url?: string
  readonly oauth?: { status: 'required' | 'authorized'; authorizationUrl?: string }
  readonly ask?: boolean
  readonly config: MCPServerConfig
}

export function toConnectorRows(states: readonly MCPServerState[]): ConnectorRow[] {
  return states
    .map((state): ConnectorRow => ({
      id: state.config.id,
      name: state.config.name || state.config.id,
      transport: state.config.transport,
      enabled: state.config.enabled,
      status: state.status,
      ...(state.error ? { error: state.error } : {}),
      toolCount: state.tools?.length ?? 0,
      tools: (state.tools ?? []).map((tool) => tool.name),
      ...(state.config.url ? { url: state.config.url } : {}),
      ...(state.oauth ? { oauth: state.oauth } : {}),
      config: state.config,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export function connectorsStillSettling(rows: readonly ConnectorRow[] | undefined): boolean {
  return (rows ?? []).some((row) => row.status === 'connecting')
}


export interface ConnectorDraft {
  readonly id?: string
  readonly name: string
  readonly transport: MCPTransportType
  readonly commandLine: string
  readonly cwd: string
  readonly env: string
  readonly url: string
}

export function emptyConnectorDraft(): ConnectorDraft {
  return { name: '', transport: 'stdio', commandLine: '', cwd: '', env: '', url: '' }
}

export function draftFromRow(row: ConnectorRow): ConnectorDraft {
  const config = row.config
  const visible = (value: string | undefined) => (value && value !== MCP_SERVER_REDACTED_SECRET ? value : '')
  return {
    id: row.id,
    name: row.name,
    transport: row.transport,
    commandLine: visible(config.command)
      ? [config.command!, ...(config.args ?? [])].map((word) => quoteWord(word)).join(' ')
      : '',
    cwd: visible(config.cwd),
    env: '',
    url: config.url ?? '',
  }
}

function quoteWord(word: string): string {
  return /[\s"']/.test(word) ? `"${word.replace(/"/g, '\\"')}"` : word
}

export function splitCommandLine(line: string): string[] {
  const words: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let hasWord = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < line.length) {
        current += line[i + 1]
        i += 1
      } else if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      hasWord = true
    } else if (/\s/.test(ch)) {
      if (hasWord) {
        words.push(current)
        current = ''
        hasWord = false
      }
    } else {
      current += ch
      hasWord = true
    }
  }
  if (hasWord) words.push(current)
  return words
}

export function parseEnvText(text: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const raw of text.split(/[\n;]/)) {
    const line = raw.trim()
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
  }
  return env
}

export function connectorDraftValidation(draft: ConnectorDraft): MessageKey | undefined {
  if (!draft.name.trim()) return 'connectors.nameRequired'
  if (draft.transport === 'stdio') {
    if (!draft.id && splitCommandLine(draft.commandLine).length === 0) return 'connectors.commandRequired'
    return undefined
  }
  if (!draft.url.trim()) return 'connectors.urlRequired'
  try {
    const url = new URL(draft.url.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'connectors.urlInvalid'
  } catch {
    return 'connectors.urlInvalid'
  }
  return undefined
}

export function connectorDraftToConfig(draft: ConnectorDraft, existing?: MCPServerConfig): MCPServerConfig {
  const base: MCPServerConfig = {
    id: draft.id ?? existing?.id ?? newConnectorId(),
    name: draft.name.trim(),
    transport: draft.transport,
    enabled: existing?.enabled ?? true,
  }
  if (draft.transport === 'stdio') {
    const words = splitCommandLine(draft.commandLine)
    const keep = words.length === 0 && existing?.transport === 'stdio'
    const env = parseEnvText(draft.env)
    const keepEnv = Object.keys(env).length === 0 && existing?.transport === 'stdio' && existing.env !== undefined
    const cwd = draft.cwd.trim()
    const keepCwd = cwd === '' && existing?.transport === 'stdio' && existing.cwd !== undefined
    return {
      ...base,
      command: keep ? existing!.command : words[0],
      ...(keep ? (existing!.args ? { args: existing!.args } : {}) : { args: words.slice(1) }),
      ...(keepCwd ? { cwd: existing!.cwd } : cwd ? { cwd } : {}),
      ...(keepEnv ? { env: existing!.env } : Object.keys(env).length ? { env } : {}),
    }
  }
  return {
    ...base,
    url: draft.url.trim(),
    ...(existing?.transport === draft.transport && existing.headers ? { headers: existing.headers } : {}),
  }
}

function newConnectorId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `connector-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
