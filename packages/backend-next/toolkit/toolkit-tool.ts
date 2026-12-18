import type { NoticeAttachment, PermissionDecision, SessionOrigin } from '@onething/contract/session-records'
import type { ToolResultData } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { HandleAccess } from '@onething/backend-next/handle'
import type { TextValues } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { CommandRules, PermissionTable } from '@onething/backend-next/permission'
import type { SessionOutputs } from './toolkit-outputs.js'

export interface FileNotice {
  readonly text: string
  readonly attachments: readonly NoticeAttachment[]
}

export interface DeliveryRequest {
  readonly path: string
  readonly caption: string | null
}

export interface ToolContext {
  readonly sessionId: string
  readonly spaceId: string
  readonly runId: string
  readonly callId: string
  readonly origin: SessionOrigin
  readonly workdir: string | null
  readonly outputs: SessionOutputs
  readonly handles: HandleAccess
  readonly signal: AbortSignal
  readonly log: Logger
  readonly clock: Clock
  readonly processGroups: { track(pgid: number): () => void }
  output(text: string): void
  markQueued(): void
  markStarted(): void
  stopCall(number: number): Promise<'stopped' | 'ended' | 'missing'>
  clip(text: string): Promise<string>
  text(key: string, values?: TextValues): string
  loadTools(names: readonly string[]): Promise<void>
  askPermission(title: string, effects?: readonly string[]): Promise<PermissionDecision>
  deliver(request: DeliveryRequest): Promise<NoticeAttachment>
}

export interface TableQuestion {
  readonly workdir: string | null
  readonly table: PermissionTable
  readonly byEffects: boolean
  readonly commandRules: CommandRules
}

export interface AlwaysOption {
  readonly label: string
  remember(): Promise<void>
}

export class ToolArgsError extends Error {
  constructor(toolId: string, detail: string) {
    super(`工具 ${toolId} 的参数不对:${detail}`)
    this.name = 'ToolArgsError'
  }
}

export const TOUCHES_EVERYTHING = '*'

export const TOOL_WAIT_DEFAULT_SECONDS = 120

export const TOOL_ENDING_CHARS = 120

export interface ToolEnding {
  readonly code: number | null
  readonly summary: string
}

export const NO_WORKDIR_REFUSAL = '这个会话没有工作目录,工具不能跑'

export abstract class Tool<Args = unknown> {
  abstract readonly id: string
  readonly description: string | null = null
  readonly textFile: string | null = null
  readonly textValues: TextValues = {}
  abstract readonly inputSchema: Record<string, unknown>
  abstract readonly effects: readonly string[]
  readonly tier: 'resident' | 'on-demand' = 'resident'
  readonly usage?: string

  abstract parse(args: unknown): Args
  abstract run(args: Args, ctx: ToolContext): Promise<ToolResultData>

  refusal(_workdir: string | null): string | null {
    return null
  }

  touches(_args: Args, _ctx: Pick<ToolContext, 'workdir' | 'sessionId'>): Promise<readonly string[]> {
    return Promise.resolve([TOUCHES_EVERYTHING])
  }

  insideTable(_args: Args, question: TableQuestion): Promise<boolean> {
    return Promise.resolve(question.byEffects)
  }

  alwaysOption(_args: Args, _question: TableQuestion): Promise<AlwaysOption | null> {
    return Promise.resolve(null)
  }

  waitSeconds(_args: Args): number {
    return TOOL_WAIT_DEFAULT_SECONDS
  }

  ending(result: ToolResultData, _ok: boolean): ToolEnding {
    const text = 'text' in result && typeof result.text === 'string' ? result.text : ''
    return { code: null, summary: clipped(text.split('\n').find((line) => line.trim() !== '')?.trim() ?? '', TOOL_ENDING_CHARS) }
  }

  askTitle(_args: Args, rawArgs: unknown): string {
    return `${this.id} ${clipped(JSON.stringify(rawArgs))}`
  }

  protected requireString(args: unknown, field: string): string {
    const value = (args as Record<string, unknown> | null)?.[field]
    if (typeof value !== 'string' || value.length === 0) throw new ToolArgsError(this.id, `${field} 要是非空字符串`)
    return value
  }

  protected optionalNumber(args: unknown, field: string): number | undefined {
    const value = (args as Record<string, unknown> | null)?.[field]
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  }

  protected optionalString(args: unknown, field: string): string | undefined {
    const value = (args as Record<string, unknown> | null)?.[field]
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
  }

  protected flag(args: unknown, field: string): boolean {
    return (args as Record<string, unknown> | null)?.[field] === true
  }

  protected argsError(detail: string): ToolArgsError {
    return new ToolArgsError(this.id, detail)
  }
}

export function clipped(text: string, limit = 80): string {
  return text.length > limit ? `${text.slice(0, limit - 3)}…` : text
}
