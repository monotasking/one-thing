import type { SessionCard } from '@onething/contract/session'
import { turnIndexOf } from '@onething/contract/session-turns'
import type { ToolResultData } from '@onething/contract/stages'
import { Tool, ToolArgsError, type ExtensionApi, type ToolContext } from '@onething/backend-next/extension'
import { ordinalOf, shortName, threadLabel } from './threads-board.js'
import {
  HISTORY_READ_BUDGET_BYTES, HISTORY_READ_TOOL, HISTORY_SEARCH_MAX_HITS, HISTORY_SEARCH_TOOL, MAIN_CHAT_LABEL,
  historyTurns, parseSince, queryTerms, renderRead, renderSearch, sinceTime, type SearchedSession, type Since,
} from './threads-history.js'
import { requireProject, threadOfProject } from './threads-tools.js'

const HISTORY_READ_DEFAULT_TURNS = 5
const HISTORY_READ_MAX_TURNS = 50

interface HistorySearchArgs {
  readonly query: string
  readonly since: Since | null
  readonly thread: string | undefined
}

interface HistoryReadArgs {
  readonly thread: string | undefined
  readonly fromMessageId: string | undefined
  readonly lastTurns: number
}

export class HistorySearchTool extends Tool<HistorySearchArgs> {
  readonly id = HISTORY_SEARCH_TOOL
  readonly description = `在本项目的主聊天与全部线程的历史里按词搜。query 按空格分成几个词、大小写不敏感,一轮里每个词都出现才算命中;搜的是 ${HISTORY_READ_TOOL} 读得到的那些字(工具结果只算前 200 字,${HISTORY_SEARCH_TOOL} / ${HISTORY_READ_TOOL} 自己的调用不算),正在跑的这一轮不搜。答命中的轮,最多 ${HISTORY_SEARCH_MAX_HITS} 条(多了只列最近的),每条一行「[时间] 主聊天或线程短号 消息 id: 用户: 首行 → 助手: 首行」,下面是命中的那一行(> 打头)与它前后各一行;没命中就说搜了哪几个会话、共几轮。since 只看那之后的轮,thread 只搜那一个线程。`
  readonly usage = [
    '只能在 project 会话里用;只搜本项目(主聊天与它的线程),别的会话搜不到。',
    `滚出上下文的旧轮、线程里说过的话:先用它找到是哪一轮,再拿命中行里的消息 id 调 ${HISTORY_READ_TOOL} 读原文。`,
    `命中超过 ${HISTORY_SEARCH_MAX_HITS} 轮时只列最近的;加词,或用 since(2h、3d、ISO 时间)/ thread(T3)缩小范围。`,
  ].join('\n')
  readonly inputSchema = {
    type: 'object',
    properties: {
      query: { type: 'string', description: '要找的词;空格分开的几个词都要出现在同一轮里,大小写不敏感' },
      since: { type: 'string', description: '只看这之后的轮:ISO 时间(2026-10-17T09:00)或相对写法(30m、2h、3d)' },
      thread: { type: 'string', description: '只搜这一个线程:短号(T3)或会话 id;不给就搜主聊天与全部线程' },
    },
    required: ['query'],
  }
  readonly effects: readonly string[] = []

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): HistorySearchArgs {
    const query = this.requireString(args, 'query').trim()
    if (queryTerms(query).length === 0) throw this.argsError('query 要有至少一个词')
    const sinceText = optionalText(args, 'since', this.id)
    const since = sinceText === undefined ? null : parseSince(sinceText)
    if (sinceText !== undefined && since === null) throw this.argsError(`since 要是 ISO 时间(2026-10-17T09:00)或 30m / 2h / 3d 这样的相对写法,收到的是 ${sinceText}`)
    return { query, since, thread: optionalText(args, 'thread', this.id) }
  }

  async run(args: HistorySearchArgs, ctx: ToolContext): Promise<ToolResultData> {
    const project = await requireProject(this.api, ctx.sessionId, this.id)
    const cards = args.thread === undefined ? await this.api.sessions.children(ctx.sessionId) : [await threadOfProject(this.api, ctx.sessionId, args.thread)]
    const sessions: SearchedSession[] = args.thread === undefined ? [{ label: MAIN_CHAT_LABEL, turns: historyTurns(await this.api.sessions.messagesOnBranch(project.meta.id), ctx.runId) }] : []
    for (const card of byOrdinal(cards)) {
      sessions.push({ label: shortName(ordinalOf(card.ordinal)), turns: historyTurns(await this.api.sessions.messagesOnBranch(card.id), ctx.runId) })
    }
    const since = args.since === null ? null : sinceTime(args.since, this.api.clock.now())
    return { text: renderSearch({ query: args.query, sessions, since }) }
  }
}

export class HistoryReadTool extends Tool<HistoryReadArgs> {
  readonly id = HISTORY_READ_TOOL
  readonly description = `按范围读本项目主聊天或一个线程的原文:用户的话、助手的文字、每次工具调用一行「[调用 工具 参数]」加工具结果的前 200 字,附件只写「[附件 名字]」。thread 不给就是主聊天;给 fromMessageId 就从那条消息所在的轮起往后读(含它)最多 lastTurns 轮,不给就读最近 lastTurns 轮;lastTurns 缺省 ${HISTORY_READ_DEFAULT_TURNS},最多 ${HISTORY_READ_MAX_TURNS}。正在跑的这一轮不算。每轮以「[时间] 消息 id」起头;一次最多约 ${HISTORY_READ_BUDGET_BYTES / 1024}KB,读不完时末尾写着从哪条消息起接着读。`
  readonly usage = [
    '只能在 project 会话里用;只读本项目的主聊天与它的线程,别的会话读不到。',
    `主聊天滚出上下文的轮只剩目录里的一行,要细节就用它:目录行末尾 # 后面就是那一轮的消息 id,直接当 fromMessageId;目录里没有的先 ${HISTORY_SEARCH_TOOL} 找到消息 id。`,
    `末尾写着「从消息 X 起用 ${HISTORY_READ_TOOL} 继续」时,照那一句再调一次。`,
  ].join('\n')
  readonly inputSchema = {
    type: 'object',
    properties: {
      thread: { type: 'string', description: '要读的线程:短号(T3)或会话 id;不给就读主聊天' },
      fromMessageId: { type: 'string', description: `从这条消息所在的轮起往后读(含它);消息 id 来自 ${HISTORY_SEARCH_TOOL} 的命中行或上一次 ${HISTORY_READ_TOOL}` },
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
    if (start < 0) throw new Error(`${label} 里没有消息 ${args.fromMessageId}(正在跑的这一轮不算);消息 id 要用 ${HISTORY_SEARCH_TOOL} 或 ${HISTORY_READ_TOOL} 给出的`)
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

function byOrdinal(cards: readonly SessionCard[]): SessionCard[] {
  return [...cards].sort((a, b) => ordinalOf(a.ordinal) - ordinalOf(b.ordinal))
}
