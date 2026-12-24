import type { ToolResultData } from '@onething/contract/stages'
import { Tool, type ExtensionApi, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'

export const PROJECT_TOOL_SET = 'project'
export const SESSION_WRITE_ACTION = 'session_write'
export const NEW_SESSION_TOUCH = 'session:new'

const FORK_CONTEXT = 'fork'

interface ThreadOpenArgs {
  readonly title: string
  readonly instructions: string
  readonly fork: boolean
}

export class ThreadOpenTool extends Tool<ThreadOpenArgs> {
  readonly id = 'thread_open'
  readonly textFile = 'threads-tool-thread-open.md'
  readonly inputSchema = {
    type: 'object',
    properties: {
      title: { type: 'string' },
      instructions: { type: 'string' },
      context: { type: 'string', enum: [FORK_CONTEXT] },
    },
    required: ['title', 'instructions'],
  }

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): ThreadOpenArgs {
    const context = this.optionalString(args, 'context')
    if (context !== undefined && context !== FORK_CONTEXT) throw this.argsError(`context 只能是 ${FORK_CONTEXT},不写就是空白开始`)
    return { title: this.requireString(args, 'title'), instructions: this.requireString(args, 'instructions'), fork: context === FORK_CONTEXT }
  }

  touches(): Promise<ToolTouches> {
    return Promise.resolve({ read: [], write: [NEW_SESSION_TOUCH] })
  }

  async run(args: ThreadOpenArgs, ctx: ToolContext): Promise<ToolResultData> {
    await ctx.sys.ask({ kind: SESSION_WRITE_ACTION, title: `${this.id} ${args.title}` })
    const { id } = await this.api.sessions.create({ kind: 'coding', parentSessionId: ctx.sessionId, title: args.title, ...(args.fork ? { fork: { sessionId: ctx.sessionId, runId: ctx.runId, callId: ctx.callId } } : {}) })
    const name = `T${(await this.api.sessions.get(id)).meta.ordinal ?? '?'}`
    try {
      const sent = await this.api.sessions.send(id, args.fork ? `${ctx.text('result forked', { name, title: args.title })}\n${args.instructions}` : args.instructions)
      if ('held' in sent) return { text: ctx.text('result held', { name }) }
    } catch (err) {
      throw new Error(`线程 #${name} 已建(会话 id ${id}),指令没发出去:${err instanceof Error ? err.message : String(err)};用 write #${name} 把指令补发过去,不要再开一个线程`)
    }
    return { text: `线程 #${name} 已开,指令已发过去,它在后台自己跑,不用等:它做完会叫醒你。要补充或改方向就 write #${name},要看它做到哪就 read #${name}。` }
  }
}
