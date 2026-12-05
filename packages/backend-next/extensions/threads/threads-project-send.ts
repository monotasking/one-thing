import type { SessionCard } from '@onething/contract/session'
import type { FoldedMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import type { ToolResultData } from '@onething/contract/stages'
import { Tool, type ExtensionApi, type ToolContext } from '@onething/backend-next/extension'
import { oneLine } from './threads-board.js'
import { SESSION_WRITE_EFFECT } from './threads-tools.js'

export const PROJECTS_TOOL_SET = 'projects'
export const PROJECT_SEND_TOOL = 'project_send'

interface ProjectSendArgs {
  readonly project: string
  readonly note: string | null
}

export interface ForwardedWords {
  readonly text: string
  readonly attachments: readonly { readonly path: string }[]
}

export class ProjectSendTool extends Tool<ProjectSendArgs> {
  readonly id = PROJECT_SEND_TOOL
  readonly description = '把这一轮用户的原话(这一轮里用户说的几条消息,按顺序,连同附件)原样转进一个项目的主聊天,项目的回复会自动发回这里。project 写项目的标题或会话 id(环境块 projects: 里列着);note 可不写,写了就在原话后面空一行加「补充:<note>」。发完立刻返回,不等项目回复。'
  readonly inputSchema = {
    type: 'object',
    properties: {
      project: { type: 'string', description: '项目的标题或会话 id' },
      note: { type: 'string', description: '要补充给项目的话,可不写' },
    },
    required: ['project'],
  }
  readonly effects: readonly string[] = [SESSION_WRITE_EFFECT]

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): ProjectSendArgs {
    const note = (args as Record<string, unknown> | null)?.note
    if (note !== undefined && typeof note !== 'string') throw this.argsError('note 要是字符串')
    return { project: this.requireString(args, 'project'), note: typeof note === 'string' && note.trim().length > 0 ? note.trim() : null }
  }

  async run(args: ProjectSendArgs, ctx: ToolContext): Promise<ToolResultData> {
    const project = projectOf((await this.api.sessions.list({ spaceId: ctx.spaceId })).filter((card) => card.id !== ctx.sessionId), args.project)
    const words = forwardedWords(runUserMessages((await this.api.sessions.get(ctx.sessionId)).messages, ctx.runId), args.note)
    const sent = await this.api.sessions.send(project.id, words.text, words.attachments.length === 0 ? undefined : { attachments: [...words.attachments] })
    const label = projectLabel(project)
    if (sent.queued) return { text: `已转给 ${label};它手上还有别处来的一轮,这条排在那一轮之后;它的回复会自动发回这里` }
    if (sent.steered) return { text: `已转给 ${label};它正在跑这里上一条转过去的话,这条并进那一轮;它的回复会自动发回这里` }
    return { text: `已转给 ${label},它的回复会自动发回这里` }
  }
}

export function projectLabel(card: Pick<SessionCard, 'id' | 'title'>): string {
  const title = card.title === null ? '' : oneLine(card.title)
  return title.length === 0 ? `project ${card.id}` : title
}

export function projectOf(cards: readonly SessionCard[], ref: string): SessionCard {
  const wanted = ref.trim()
  const projects = cards.filter((card) => card.kind === 'project' && !card.archived && !card.deleted)
  const exact = projects.filter((card) => card.id === wanted || card.title === wanted)
  const lower = wanted.toLowerCase()
  const matched = exact.length > 0 ? exact : projects.filter((card) => card.id.toLowerCase() === lower || card.title?.toLowerCase() === lower)
  if (matched.length === 1) return matched[0]
  if (matched.length > 1) throw new Error(`有 ${matched.length} 个项目都对得上 ${wanted}:${candidates(matched)};project 改写会话 id`)
  const named = cards.find((card) => card.id === wanted)
  const known = `现有的项目:${projects.length === 0 ? '(还没有)' : candidates(projects)}`
  if (named !== undefined) throw new Error(`会话 ${wanted} 是${named.archived ? '已归档的' : ''} ${named.kind} 会话,不是能转的项目;${known}`)
  throw new Error(`没有叫 ${wanted} 的项目;${known}`)
}

function candidates(cards: readonly SessionCard[]): string {
  return cards.map((card) => `${projectLabel(card)}(${card.id})`).join('、')
}

export function runUserMessages(messages: readonly FoldedMessage[], runId: string): FoldedUserMessage[] {
  const run = messages.find((message) => message.role === 'assistant' && message.id === runId)
  if (run === undefined || run.role !== 'assistant') return []
  const next = messages.find((message) => message.role === 'assistant' && message.branchId === run.branchId && message.seq > run.seq)
  const steered = (message: FoldedUserMessage): boolean => message.queuedFor === undefined && message.seq > run.seq && (next === undefined || message.seq < next.seq)
  return messages.filter((message): message is FoldedUserMessage => message.role === 'user' && !message.deleted && message.branchId === run.branchId
    && (message.id === run.userMessageId || message.queuedFor === runId || steered(message)))
}

export function forwardedWords(messages: readonly FoldedUserMessage[], note: string | null): ForwardedWords {
  if (messages.length === 0) throw new Error('找不到这一轮用户说的话,没有可转的原话')
  const texts = messages.map((message) => {
    if (typeof message.content !== 'string') throw new Error(`这一轮用户有一条消息(${message.id})超过 64KB、存在 blob 里,project_send 转不了原话;请用户直接在项目里发`)
    return message.content
  }).filter((text) => text.length > 0)
  const said = texts.join('\n\n')
  const text = note === null ? said : said.length === 0 ? `补充:${note}` : `${said}\n\n补充:${note}`
  return { text, attachments: messages.flatMap((message) => message.attachments.map((attachment) => ({ path: attachment.path }))) }
}
