import { turnIndexOf } from '@onething/contract/session-turns'
import type { ToolResultData } from '@onething/contract/stages'
import { Tool, ToolArgsError, type ExtensionApi, type ToolContext } from '@onething/backend-next/extension'
import { ordinalOf, shortName, threadLabel } from './threads-board.js'
import { HISTORY_READ_BUDGET_BYTES, HISTORY_READ_TOOL, MAIN_CHAT_LABEL, historyTurns, renderRead } from './threads-history.js'
import { requireProject, threadOfProject } from './threads-tools.js'

const HISTORY_READ_DEFAULT_TURNS = 5
const HISTORY_READ_MAX_TURNS = 50

interface HistoryReadArgs {
  readonly thread: string | undefined
  readonly fromMessageId: string | undefined
  readonly lastTurns: number
}

export class HistoryReadTool extends Tool<HistoryReadArgs> {
  readonly id = HISTORY_READ_TOOL
  readonly textFile = 'threads-tool-history-read.md'
  readonly textValues = { defaultTurns: HISTORY_READ_DEFAULT_TURNS, maxTurns: HISTORY_READ_MAX_TURNS, budgetKb: HISTORY_READ_BUDGET_BYTES / 1024 }
  readonly inputSchema = {
    type: 'object',
    properties: {
      thread: { type: 'string' },
      fromMessageId: { type: 'string' },
      lastTurns: { type: 'integer' },
    },
  }
  readonly effects: readonly string[] = []

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): HistoryReadArgs {
    const lastTurns = this.optionalNumber(args, 'lastTurns')
    return {
      thread: optionalText(args, 'thread', this.id),
      fromMessageId: optionalText(args, 'fromMessageId', this.id),
      lastTurns: lastTurns === undefined || lastTurns < 1 ? HISTORY_READ_DEFAULT_TURNS : Math.min(Math.floor(lastTurns), HISTORY_READ_MAX_TURNS),
    }
  }

  async run(args: HistoryReadArgs, ctx: ToolContext): Promise<ToolResultData> {
    const project = await requireProject(this.api, ctx.sessionId, this.id)
    const card = args.thread === undefined ? null : await threadOfProject(this.api, ctx.sessionId, args.thread)
    const sessionId = card === null ? project.meta.id : card.id
    const label = card === null ? MAIN_CHAT_LABEL : threadLabel({ ordinal: ordinalOf(card.ordinal), title: card.title })
    const turns = historyTurns(await this.api.sessions.get(sessionId), ctx.runId)
    const start = args.fromMessageId === undefined ? Math.max(0, turns.length - args.lastTurns) : turnIndexOf(turns, args.fromMessageId)
    if (start < 0) throw new Error(`${label} 里没有消息 ${args.fromMessageId}(正在跑的这一轮不算);消息 id 要用目录、thread_read 或 ${HISTORY_READ_TOOL} 给出的`)
    const thread = card === null ? null : shortName(ordinalOf(card.ordinal))
    return { text: renderRead({ label, sessionId, thread, turns, start, count: args.lastTurns }) }
  }
}

function optionalText(args: unknown, field: string, toolId: string): string | undefined {
  const value = (args as Record<string, unknown> | null)?.[field]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new ToolArgsError(toolId, `${field} 要是字符串`)
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}
