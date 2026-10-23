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
  readonly description = `按范围读本项目主聊天或一个线程的原文:用户的话、助手的文字、每次工具调用一行「[调用 工具 参数]」加工具结果的前 200 字,附件只写「[附件 名字]」。thread 不给就是主聊天;给 fromMessageId 就从那条消息所在的轮起往后读(含它)最多 lastTurns 轮,不给就读最近 lastTurns 轮;lastTurns 缺省 ${HISTORY_READ_DEFAULT_TURNS},最多 ${HISTORY_READ_MAX_TURNS}。正在跑的这一轮不算。每轮以「[时间] 消息 id」起头;一次最多约 ${HISTORY_READ_BUDGET_BYTES / 1024}KB,读不完时末尾写着从哪条消息起接着读。`
  readonly usage = [
    '只能在 project 会话里用;只读本项目的主聊天与它的线程,别的会话读不到。',
    '主聊天滚出上下文的轮只剩目录里的一行,要细节就用它:目录行末尾 # 后面就是那一轮的消息 id,直接当 fromMessageId。',
    `末尾写着「从消息 X 起用 ${HISTORY_READ_TOOL} 继续」时,照那一句再调一次。`,
  ].join('\n')
  readonly inputSchema = {
    type: 'object',
    properties: {
      thread: { type: 'string', description: '要读的线程:短号(T3)或会话 id;不给就读主聊天' },
      fromMessageId: { type: 'string', description: `从这条消息所在的轮起往后读(含它);消息 id 来自目录行末尾的 #<id>,或 thread_read / 上一次 ${HISTORY_READ_TOOL} 每轮开头的「[时间] 消息 id」` },
      lastTurns: { type: 'integer', description: `读几轮,缺省 ${HISTORY_READ_DEFAULT_TURNS},最多 ${HISTORY_READ_MAX_TURNS}` },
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
    const turns = historyTurns(await this.api.sessions.messagesOnBranch(sessionId), ctx.runId)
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
