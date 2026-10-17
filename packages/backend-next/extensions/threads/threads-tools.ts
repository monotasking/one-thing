import type { SessionCard } from '@onething/contract/session'
import type { FoldedMessage, FoldedSession } from '@onething/contract/session-fold'
import type { Inline, Ref } from '@onething/contract/shapes'
import type { ToolResultData } from '@onething/contract/stages'
import { Tool, type ExtensionApi, type ToolContext } from '@onething/backend-next/extension'
import { threadLabel, threadLine } from './threads-board.js'
import { THREAD_STATUS_RECORD, threadRowOf, type ThreadDeclarationData } from './threads-status.js'

export const PROJECT_TOOL_SET = 'project'
export const THREAD_TOOL_SET = 'thread'
const THREAD_READ_DEFAULT_TURNS = 3
const THREAD_READ_MAX_TURNS = 20

interface ThreadOpenArgs {
  readonly title: string
  readonly instructions: string
}

interface ThreadSendArgs {
  readonly thread: string
  readonly text: string
}

interface ThreadReadArgs {
  readonly thread: string
  readonly lastTurns: number
}

const THREAD_REF_DESCRIPTION = '线程的短号(T3)或会话 id'

export class ThreadOpenTool extends Tool<ThreadOpenArgs> {
  readonly id = 'thread_open'
  readonly description = '在当前项目里开一个线程:项目下的 coding 子会话,工作目录与项目相同,有自己的上下文与工具。instructions 是发给它的第一条消息;开好立刻返回短号与会话 id,不等它跑。它在后台自己干活,状态出现在每轮环境块的 threads 看板里。'
  readonly usage = [
    '只能在 project 会话里用。',
    '线程看不到主聊天:要做什么、做完的标准、要用到的上下文都写进 instructions。',
    '开完不要等它:结果从看板与 thread_read 来;要补充或改方向用 thread_send。',
  ].join('\n')
  readonly inputSchema = {
    type: 'object',
    properties: {
      title: { type: 'string', description: '线程的标题,一句话说它做什么' },
      instructions: { type: 'string', description: '发给线程的第一条消息' },
    },
    required: ['title', 'instructions'],
  }
  readonly effects: readonly string[] = []

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): ThreadOpenArgs {
    return { title: this.requireString(args, 'title'), instructions: this.requireString(args, 'instructions') }
  }

  async run(args: ThreadOpenArgs, ctx: ToolContext): Promise<ToolResultData> {
    await requireProject(this.api, ctx.sessionId, this.id)
    const { id } = await this.api.sessions.create({ kind: 'coding', parentSessionId: ctx.sessionId, title: args.title })
    const thread = await this.api.sessions.get(id)
    await this.api.sessions.send(id, args.instructions)
    return { text: `线程 T${thread.meta.ordinal ?? '?'} 已开,会话 id ${id};指令已发过去,它在后台自己跑。结果从看板(环境块 threads)与 thread_read 来,不用等。` }
  }
}

export class ThreadSendTool extends Tool<ThreadSendArgs> {
  readonly id = 'thread_send'
  readonly description = '往本项目的一个线程发一句话:线程正在跑就并入它当前这一轮,空着就开新的一轮。发完立刻返回,不等它回。'
  readonly inputSchema = {
    type: 'object',
    properties: {
      thread: { type: 'string', description: THREAD_REF_DESCRIPTION },
      text: { type: 'string', description: '要说的话' },
    },
    required: ['thread', 'text'],
  }
  readonly effects: readonly string[] = []

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): ThreadSendArgs {
    return { thread: this.requireString(args, 'thread'), text: this.requireString(args, 'text') }
  }

  async run(args: ThreadSendArgs, ctx: ToolContext): Promise<ToolResultData> {
    await requireProject(this.api, ctx.sessionId, this.id)
    const card = await threadOfProject(this.api, ctx.sessionId, args.thread)
    const sent = await this.api.sessions.send(card.id, args.text)
    const label = threadLabel({ ordinal: card.ordinal ?? 0, title: card.title })
    return { text: sent.steered ? `已发给 ${label};它正在跑,这句并入当前这一轮。` : `已发给 ${label},它开始新的一轮。` }
  }
}

export class ThreadReadTool extends Tool<ThreadReadArgs> {
  readonly id = 'thread_read'
  readonly description = `读本项目一个线程最近几轮的文字(用户的话与助手的文字回复),第一行是它在看板上的那一行状态;lastTurns 缺省 ${THREAD_READ_DEFAULT_TURNS},最多 ${THREAD_READ_MAX_TURNS}。`
  readonly inputSchema = {
    type: 'object',
    properties: {
      thread: { type: 'string', description: THREAD_REF_DESCRIPTION },
      lastTurns: { type: 'integer', description: `读最近几轮,缺省 ${THREAD_READ_DEFAULT_TURNS}` },
    },
    required: ['thread'],
  }
  readonly effects: readonly string[] = []

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): ThreadReadArgs {
    const lastTurns = this.optionalNumber(args, 'lastTurns')
    return {
      thread: this.requireString(args, 'thread'),
      lastTurns: lastTurns === undefined || lastTurns < 1 ? THREAD_READ_DEFAULT_TURNS : Math.min(Math.floor(lastTurns), THREAD_READ_MAX_TURNS),
    }
  }

  async run(args: ThreadReadArgs, ctx: ToolContext): Promise<ToolResultData> {
    await requireProject(this.api, ctx.sessionId, this.id)
    const card = await threadOfProject(this.api, ctx.sessionId, args.thread)
    const folded = await this.api.sessions.get(card.id)
    const row = threadRowOf(card.id, folded, await this.api.sessions.status(card.id))
    const turns = recentTurns(folded.messages, args.lastTurns)
    const body = turns.length === 0 ? ['(还没有消息)'] : turns
    return { text: [threadLine(row, this.api.clock.now()), '', ...body].join('\n') }
  }
}

export class ThreadDoneTool extends Tool<{ readonly summary: string }> {
  readonly id = 'thread_done'
  readonly description = '这个线程的任务做完了:记下完成与摘要,项目的看板会显示这一行。只能在项目的线程里用。'
  readonly inputSchema = {
    type: 'object',
    properties: { summary: { type: 'string', description: '做了什么、结果怎样;第一句会出现在看板上,要能单独读懂' } },
    required: ['summary'],
  }
  readonly effects: readonly string[] = []

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): { readonly summary: string } {
    return { summary: this.requireString(args, 'summary') }
  }

  async run(args: { readonly summary: string }, ctx: ToolContext): Promise<ToolResultData> {
    await declare(this.api, ctx.sessionId, this.id, { state: 'completed', summary: args.summary, by: 'agent' })
    return { text: '已记成完成,摘要进了项目的看板。' }
  }
}

export class ThreadBlockedTool extends Tool<{ readonly reason: string }> {
  readonly id = 'thread_blocked'
  readonly description = '这个线程做不下去了:记下卡住与原因(卡在哪、要谁决定什么),项目的看板会显示这一行;有人再发话之前它保持卡住。只能在项目的线程里用。'
  readonly inputSchema = {
    type: 'object',
    properties: { reason: { type: 'string', description: '卡在哪、要谁决定什么;原样出现在看板上' } },
    required: ['reason'],
  }
  readonly effects: readonly string[] = []

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): { readonly reason: string } {
    return { reason: this.requireString(args, 'reason') }
  }

  async run(args: { readonly reason: string }, ctx: ToolContext): Promise<ToolResultData> {
    await declare(this.api, ctx.sessionId, this.id, { state: 'blocked', reason: args.reason, by: 'agent' })
    return { text: '已记成卡住,原因进了项目的看板;等主聊天或用户回话。' }
  }
}

export async function requireProject(api: ExtensionApi, sessionId: string, toolId: string): Promise<FoldedSession> {
  const folded = await api.sessions.get(sessionId)
  if (folded.meta.kind !== 'project') throw new Error(`${toolId} 只能在 project 会话里用,这个会话是 ${folded.meta.kind} 会话`)
  return folded
}

export async function threadOfProject(api: ExtensionApi, projectId: string, ref: string): Promise<SessionCard> {
  const children = await api.sessions.children(projectId)
  const wanted = ref.trim()
  const short = /^T(\d+)$/i.exec(wanted)
  const card = short === null ? children.find((child) => child.id === wanted) : children.find((child) => child.ordinal === Number(short[1]))
  if (card !== undefined) return card
  const known = children.map((child) => `T${child.ordinal}`).join('、')
  throw new Error(`本项目没有线程 ${wanted};现有的线程:${known.length === 0 ? '(还没有)' : known}`)
}

async function declare(api: ExtensionApi, sessionId: string, toolId: string, data: ThreadDeclarationData): Promise<void> {
  const folded = await api.sessions.get(sessionId)
  if (folded.meta.parentSessionId === undefined) throw new Error(`${toolId} 只能在项目的线程里用,这个会话不是线程(没有父会话)`)
  await api.ledger.append(sessionId, { type: THREAD_STATUS_RECORD, data })
}

function recentTurns(messages: readonly FoldedMessage[], turns: number): string[] {
  const visible = messages.filter((message) => !message.deleted)
  let start = visible.length
  let users = 0
  for (let i = visible.length - 1; i >= 0 && users < turns; i--) {
    if (visible[i].role !== 'user') continue
    users += 1
    start = i
  }
  return visible.slice(start).map(renderMessage)
}

function renderMessage(message: FoldedMessage): string {
  if (message.role === 'user') {
    const from = message.source === 'user' ? '用户' : `用户(${message.source})`
    const attachments = message.attachments.length === 0 ? '' : `(附件 ${message.attachments.length} 个)`
    return `${from}:${inlineText(message.content)}${attachments}`
  }
  const text = message.parts.flatMap((part) => (part.kind === 'text' ? [inlineText(part.content)] : [])).join('\n')
  const tools = message.parts.filter((part) => part.kind === 'tool').length
  const toolNote = tools === 0 ? '' : `(调用了 ${tools} 次工具)`
  const ending = message.status === 'streaming' ? '(还在跑)' : message.status === 'failed' ? `(失败:${message.error?.message ?? '没有原因'})` : message.status === 'aborted' ? '(被中止)' : ''
  return `助手:${text.length === 0 ? '(没有文字)' : text}${toolNote}${ending}`
}

function inlineText(content: Inline | Ref): string {
  return typeof content === 'string' ? content : '[内容太长,存在 blob 里]'
}
