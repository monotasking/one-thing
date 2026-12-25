import type { NoticeAttachment, SessionOrigin, ToolMedia } from '@onething/contract/session-records'
import type { Ref } from '@onething/contract/shapes'
import type { ToolResultData } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { HandleAccess } from '@onething/backend-next/handle'
import type { TextValues } from '@onething/backend-next/extension'
import type { Logger } from '@onething/backend-next/logging'
import type { ToolSystem } from './toolkit-gate.js'
import type { SessionOutputs } from './toolkit-outputs.js'
import { WRITES_ANYTHING, type ToolTouches } from './toolkit-touches.js'

export interface ToolContext {
  readonly sessionId: string
  readonly spaceId: string
  readonly runId: string
  readonly callId: string
  readonly origin: SessionOrigin
  readonly workdir: string | null
  readonly sys: ToolSystem
  readonly outputs: SessionOutputs
  readonly handles: HandleAccess
  readonly signal: AbortSignal
  readonly log: Logger
  readonly clock: Clock
  output(text: string): void
  markQueued(): void
  markStarted(): void
  stopCall(number: number): Promise<'stopped' | 'ended' | 'missing'>
  clip(text: string): Promise<string>
  text(key: string, values?: TextValues): string
  fileOf(path: string): Promise<NoticeAttachment>
  keepMedia(bytes: Uint8Array, mime: string): Promise<Ref>
  /** 给这次调用的结果添一张附图(先 keepMedia 存好);工具里跑的 bash 命令也能添,随结果交给模型。 */
  attachMedia(media: ToolMedia): void
  exit(ok: boolean, summary: string): Promise<void>
}

export class ToolArgsError extends Error {
  constructor(toolId: string, detail: string) {
    super(`工具 ${toolId} 的参数不对:${detail}`)
    this.name = 'ToolArgsError'
  }
}

export const TOOL_WAIT_DEFAULT_SECONDS = 120

export const TOOL_ENDING_CHARS = 120

export interface ToolEnding {
  readonly code: number | null
  readonly summary: string
}

export abstract class Tool<Args = unknown> {
  abstract readonly id: string
  readonly description: string | null = null
  readonly textFile: string | null = null
  readonly textValues: TextValues = {}
  abstract readonly inputSchema: Record<string, unknown>
  readonly usage?: string

  abstract parse(args: unknown): Args
  abstract run(args: Args, ctx: ToolContext): Promise<ToolResultData>

  touches(_args: Args, _ctx: Pick<ToolContext, 'workdir' | 'sessionId'>): Promise<ToolTouches> {
    return Promise.resolve(WRITES_ANYTHING)
  }

  waitSeconds(_args: Args): number {
    return TOOL_WAIT_DEFAULT_SECONDS
  }

  ending(result: ToolResultData, _ok: boolean): ToolEnding {
    const text = 'text' in result && typeof result.text === 'string' ? result.text : ''
    return { code: null, summary: clipped(text.split('\n').find((line) => line.trim() !== '')?.trim() ?? '', TOOL_ENDING_CHARS) }
  }

  callLabel(_args: Args, rawArgs: unknown): string {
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
