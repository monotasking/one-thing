import type { ToolResultData } from '@onething/contract/stages'
import type { ModelChoice } from '@onething/contract/stages'
import { MODEL_LIST_LIMIT, pickModel, priceText, type NamedModel } from './threads-model.js'
import { Tool, type ExtensionApi, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'

export const PROJECT_TOOL_SET = 'project'
export const SESSION_WRITE_ACTION = 'session_write'
export const NEW_SESSION_TOUCH = 'session:new'

const FORK_CONTEXT = 'fork'

interface ThreadOpenArgs {
  readonly title: string
  readonly instructions: string
  readonly fork: boolean
  readonly model: string | null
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
      model: { type: 'string' },
    },
    required: ['title', 'instructions'],
  }

  constructor(private readonly api: ExtensionApi) {
    super()
  }

  parse(args: unknown): ThreadOpenArgs {
    const context = this.optionalString(args, 'context')
    if (context !== undefined && context !== FORK_CONTEXT) throw this.argsError(`context 只能是 ${FORK_CONTEXT},不写就是空白开始`)
    return { title: this.requireString(args, 'title'), instructions: this.requireString(args, 'instructions'), fork: context === FORK_CONTEXT, model: this.optionalString(args, 'model')?.trim() || null }
  }

  touches(): Promise<ToolTouches> {
    return Promise.resolve({ read: [], write: [NEW_SESSION_TOUCH] })
  }

  async run(args: ThreadOpenArgs, ctx: ToolContext): Promise<ToolResultData> {
    const model = args.model === null ? null : await this.modelNamed(args.model, ctx)
    await ctx.sys.ask({ kind: SESSION_WRITE_ACTION, title: `${this.id} ${args.title}` })
    const { id } = await this.api.sessions.create({ kind: 'coding', parentSessionId: ctx.sessionId, title: args.title, ...(model === null ? {} : { settings: { model } }), ...(args.fork ? { fork: { sessionId: ctx.sessionId, runId: ctx.runId, callId: ctx.callId } } : {}) })
    const name = `T${(await this.api.sessions.get(id)).meta.ordinal ?? '?'}`
    try {
      const sent = await this.api.sessions.send(id, args.fork ? `${ctx.text('result forked', { name, title: args.title })}\n${args.instructions}` : args.instructions)
      if ('held' in sent) return { text: ctx.text('result held', { name }) }
    } catch (err) {
      throw new Error(`线程 #${name} 已建(会话 id ${id}),指令没发出去:${err instanceof Error ? err.message : String(err)};用 write #${name} 把指令补发过去,不要再开一个线程`)
    }
    const using = model === null ? '' : `用的是 ${model.providerId}/${model.modelId},`
    return { text: `线程 #${name} 已开,${using}指令已发过去,它在后台自己跑,不用等:它做完会叫醒你。要补充或改方向就 write #${name},要看它做到哪就 read #${name}。` }
  }

  private async modelNamed(query: string, ctx: ToolContext): Promise<ModelChoice> {
    const usable = (await this.api.models.usable({ sessionId: ctx.sessionId })).map(({ providerId, providerName, info }): NamedModel => ({ providerId, providerName, modelId: info.id, price: priceText(info) }))
    const picked = pickModel(query, usable)
    if (picked.found !== null) return { providerId: picked.found.providerId, modelId: picked.found.modelId }
    const several = picked.candidates.length > 0
    const listed = several ? picked.candidates : usable
    const lines = listed.slice(0, MODEL_LIST_LIMIT).map(({ providerId, modelId, price }) => `- ${providerId}/${modelId}${price === null ? '' : `(${price})`}`)
    if (listed.length > MODEL_LIST_LIMIT) lines.push(ctx.text('result model-more', { count: listed.length - MODEL_LIST_LIMIT }))
    throw new Error(ctx.text(several ? 'result model-several' : 'result model-unknown', { query, models: lines.join('\n') }))
  }
}
