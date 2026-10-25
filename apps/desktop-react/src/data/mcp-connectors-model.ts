import type { MessageKey } from '../i18n'
import {
  MCP_SERVER_REDACTED_SECRET,
  type MCPConnectionStatus,
  type MCPServerConfig,
  type MCPServerState,
  type MCPTransportType,
} from '@shared/mcp/types'

/**
 * 设置页「连接器」那一页的**屏幕形状与纯判据**(S4-c 从 `mcp-connectors-source.ts` 原样搬来,新旧两套实现共用;
 * 取数与写路的接缝在 `mcp-connectors-backend.ts`)。
 *
 * ── 屏幕上那一页要的形状 ──────────────────────────────────────────────────
 * 后端交的是 `MCPServerState[]`(配置 + 连接状态 + 三张能力表);屏幕只问每一行六件事:
 * 叫什么、哪种接法、开没开、连上没有(连不上为什么)、几只工具、要不要登录。所以线上形状
 * → 屏幕形状只投一次(`toConnectorRows`),渲染层拿到的是一行一个小对象。新后端那一套把它自己的
 * 设置一节与卡片摆成同一个形(`next/mcp-connectors-next.ts`),外加一格 `ask`。
 *
 * ── 看不见的那几格 ──────────────────────────────────────────────────────
 * 旧壳走 HTTP 面,`command / args / env / cwd / headers` 出进程时被换成哨兵
 * (`MCP_SERVER_REDACTED_SECRET`)。所以:屏幕上 stdio 的那一行只说「本地命令」不显示命令;
 * 编辑时命令行那一格**留空 = 保持原样**(把哨兵原样交回去,后端把真值合并回去),填了才换。
 * 这不是这一页的发明,是 `mcp` 域契约写明的护栏。
 */

export type ConnectorStatus = MCPConnectionStatus

export interface ConnectorRow {
  readonly id: string
  readonly name: string
  readonly transport: MCPTransportType
  readonly enabled: boolean
  readonly status: ConnectorStatus
  readonly error?: string
  readonly toolCount: number
  /** http / sse 的地址(stdio 没有;壳看得见它,它不是私密键)。 */
  readonly url?: string
  /** OAuth:要登录(带授权地址)或已授权。 */
  readonly oauth?: { status: 'required' | 'authorized'; authorizationUrl?: string }
  /**
   * 调用前先不先问人(S4-c)。**缺席 = 这一套后端没有这一格**(旧后端),行上就不画那只开关;在场时 true = 先问,
   * false = 不问就用。
   */
  readonly ask?: boolean
  /** 原样的配置,编辑与改开关时当底本(私密格是哨兵)。 */
  readonly config: MCPServerConfig
}

/** 线上形状 → 屏幕形状,按名字排(名字相同按 id,顺序稳定)。 */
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
      ...(state.config.url ? { url: state.config.url } : {}),
      ...(state.oauth ? { oauth: state.oauth } : {}),
      config: state.config,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** 有没有一行还在路上(连接中)—— 页面据此决定要不要轮询。 */
export function connectorsStillSettling(rows: readonly ConnectorRow[] | undefined): boolean {
  return (rows ?? []).some((row) => row.status === 'connecting')
}

// ── 新建 / 编辑的草稿 ─────────────────────────────────────────────────────

export interface ConnectorDraft {
  /** 编辑已有的那一行时带着它;新建没有。 */
  readonly id?: string
  readonly name: string
  readonly transport: MCPTransportType
  /** stdio:一整行命令(`npx -y some-mcp@latest --flag`),拆法见 `splitCommandLine`。 */
  readonly commandLine: string
  readonly cwd: string
  /** `KEY=VALUE`,一行一条(或分号分隔)。 */
  readonly env: string
  /** http / sse 的地址。 */
  readonly url: string
}

export function emptyConnectorDraft(): ConnectorDraft {
  return { name: '', transport: 'stdio', commandLine: '', cwd: '', env: '', url: '' }
}

/**
 * 从一行现成的配置起草稿。私密格(命令 / 工作目录 / 环境变量)壳看不见 —— 它们在草稿里是**空**
 * 的,屏幕上写「已设置,留空保持原样」;只有 url 原样带出来。
 */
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

/**
 * 一行命令拆成 `[command, ...args]`:认双引号与单引号(里面的空格不拆),`\"` 是转义。
 * 不是 shell —— 不展开变量、不认管道;它只回答「这一行写的是哪几个词」。
 */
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

/** `KEY=VALUE` 一行一条(换行或分号分隔);没有 `=` 的行忽略。 */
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
    // 编辑已有的那一行可以留空(保持原样);新建必须给命令。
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

/**
 * 草稿 → 要交给后端的配置。编辑时以 `existing` 当底本:留空的私密格原样带回哨兵(= 保持),
 * 填了的才换;换接法(stdio ↔ http)时另一边的格清掉。
 */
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
