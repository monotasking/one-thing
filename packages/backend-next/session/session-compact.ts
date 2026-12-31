import { ContractError } from '@onething/contract/contract-define'
import { branchTimeline, compactionOn, messagesOutsideRuns, throughIndex } from '@onething/contract/session-branch'
import type { FoldedSession } from '@onething/contract/session-fold'
import { COMPACT_AT, type Compact, type Compaction, type ModelChoice, type ModelMessage, type SessionTask } from '@onething/contract/stages'
import { StageTransformError, type ExtensionHost, type StageContext } from '@onething/backend-next/extension'
import type { ModelCalls } from '@onething/backend-next/provider-call'

export interface CompactQuestion {
  readonly stages: ExtensionHost
  readonly models: ModelCalls
  readonly task: SessionTask
  readonly model: ModelChoice
  readonly fold: FoldedSession
  readonly branchId: string
  readonly messages: readonly ModelMessage[]
}

export interface CompactReply {
  readonly by: string
  readonly name: string
  readonly compaction: Compaction | undefined
}

async function opened<T>({ models, task, model }: CompactQuestion, ctx: StageContext, work: () => Promise<T>): Promise<T> {
  const release = await models.open(task.identity.spaceId, model.providerId, ctx.signal)
  try {
    return await work()
  } finally {
    release()
  }
}

export function compactionWhenFull(question: CompactQuestion, currentUserMessageId: string, ctx: StageContext): Promise<CompactReply | null> {
  return opened(question, ctx, () => whenFull(question, currentUserMessageId, ctx))
}

export function compactionOnRequest(question: CompactQuestion, ctx: StageContext): Promise<CompactReply & { readonly compaction: Compaction }> {
  return opened(question, ctx, () => onRequest(question, ctx)).catch((err: unknown) => { throw refusalOf(err) })
}

async function whenFull(question: CompactQuestion, currentUserMessageId: string, ctx: StageContext): Promise<CompactReply | null> {
  const answerer = question.stages.answerer('compact', question.model.providerId)
  const at = answerer?.options.at === undefined ? COMPACT_AT : answerer.options.at
  if (answerer === null || at === null) return null
  const input = inputOf(question, 'auto', currentUserMessageId)
  if (input === null || input.usedTokens < input.contextWindow * at) return null
  return { by: answerer.id, name: answerer.name, compaction: await answerer.answer(input, ctx) }
}

async function onRequest(question: CompactQuestion, ctx: StageContext): Promise<CompactReply & { readonly compaction: Compaction }> {
  const answerer = question.stages.answerer('compact', question.model.providerId)
  if (answerer === null) throw new ContractError('COMPACT_UNAVAILABLE', '现在没有扩展负责压缩')
  const input = inputOf(question, 'manual', null)
  if (input === null) throw new ContractError('COMPACT_FAILED', '压缩失败:会话现在的模型不在模型目录里,不知道窗口多大')
  const { id: by, name } = answerer
  const compaction = await answerer.answer(input, ctx, { byUser: true })
  if (compaction === undefined) throw new ContractError('HISTORY_KEPT_BY_EXTENSION', `这个对话的历史由 ${name} 自己管理,没有压缩`, { by, name })
  return { by, name, compaction }
}

function inputOf({ models, task, model, fold, branchId, messages }: CompactQuestion, trigger: Compact['trigger'], currentUserMessageId: string | null): Compact | null {
  const { id: sessionId, spaceId } = task.identity
  const info = models.info(spaceId, model.providerId, model.modelId)
  if (info === null) return null
  return {
    trigger, branchId, messages, landable: landableOn(fold, branchId, currentUserMessageId),
    usedTokens: models.countTokens({ sessionId, spaceId, ...model, system: systemOf(task), messages }),
    contextWindow: info.contextWindow, maxOutputTokens: info.maxOutputTokens, ...model,
  }
}

export function systemOf(task: SessionTask): string {
  return task.memory.system.map((segment) => segment.text).join('\n\n')
}

function landableOn(fold: FoldedSession, branchId: string, currentUserMessageId: string | null): readonly string[] {
  const timeline = branchTimeline(fold, branchId)
  const compacted = compactionOn(timeline, fold)
  const from = compacted === null ? 0 : throughIndex(timeline, compacted.throughMessageId) + 1
  const current = currentUserMessageId === null ? -1 : throughIndex(timeline, currentUserMessageId)
  const outside = messagesOutsideRuns(timeline)
  const candidates = timeline.slice(from, current < 0 ? timeline.length : current).map((entry) => entry.message.id)
  return [...new Set(candidates)].filter((id) => outside.has(id))
}

function refusalOf(err: unknown): unknown {
  const cause = err instanceof StageTransformError ? err.cause : err
  return cause instanceof ContractError ? cause : new ContractError('COMPACT_FAILED', cause instanceof Error ? cause.message : String(cause))
}
