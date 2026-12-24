import { ownModel } from '@onething/contract/session-fold'
import { READS_ANYTHING, Tool, ToolArgsError, type ExtensionApi, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'
import type { ToolCallModelExports } from '../tool-call/tool-call-extension.js'
import { collectEvidence } from './deep-search-evidence.js'
import { DEEP_SEARCH_CONSUMER } from './deep-search-prompt.js'

interface DeepSearchArgs {
  readonly question: string
}

export interface DeepSearchToolDeps {
  readonly api: ExtensionApi
}

export class DeepSearchTool extends Tool<DeepSearchArgs> {
  readonly id = 'deep_search'
  readonly textFile = 'deep-search-tool.md'
  readonly inputSchema = {
    type: 'object',
    properties: {
      question: { type: 'string' },
    },
    required: ['question'],
  }

  constructor(private readonly deps: DeepSearchToolDeps) {
    super()
  }

  parse(args: unknown): DeepSearchArgs {
    const question = this.requireString(args, 'question').trim()
    if (question.length === 0) throw new ToolArgsError(this.id, 'question 不能为空')
    return { question }
  }

  override touches(): Promise<ToolTouches> {
    return Promise.resolve(READS_ANYTHING)
  }

  async run(args: DeepSearchArgs, ctx: ToolContext): Promise<{ text: string }> {
    if (ctx.signal.aborted) throw new Error('deep_search aborted')
    const parent = await this.deps.api.sessions.get(ctx.sessionId)
    const effective = this.effectiveModel(ctx.spaceId)
    const chosen = ownModel(parent.meta)
    const providerId = effective.providerId || chosen.providerId || ''
    const modelId = effective.modelId || chosen.modelId || ''

    const result = await this.deps.api.sessions.runOneShot({
      spaceId: ctx.spaceId,
      system: this.deps.api.texts.get('deep-search-system.md'),
      user: args.question,
      tools: ['web_search', 'web_fetch'],
      ...(providerId ? { providerId } : {}),
      ...(modelId ? { modelId } : {}),
      source: 'ext:deep-search',
      signal: ctx.signal,
    })
    const evidence = collectEvidence(result.messages)
    const note = result.outcome === 'completed' ? '' : `\n\n（研究循环结束状态：${result.outcome}）`
    return { text: `${evidence.text}${note}` }
  }

  private effectiveModel(spaceId: string): { providerId: string; modelId: string } {
    try {
      const toolCall = this.deps.api.extensions.use<ToolCallModelExports>('tool-call')
      const effective = toolCall.effective(spaceId, DEEP_SEARCH_CONSUMER.id)
      return { providerId: effective.providerId, modelId: effective.modelId }
    } catch (error) {
      this.deps.api.log.warn('deep-search: tool-call model is unavailable, use session model', { error })
      return { providerId: '', modelId: '' }
    }
  }
}
