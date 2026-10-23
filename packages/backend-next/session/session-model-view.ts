import { ContractError } from '@onething/contract/contract-define'
import type { Inline, Ref } from '@onething/contract/shapes'
import type { FoldedBranch, FoldedCompaction, FoldedMessage, FoldedNotice, FoldedSession, FoldedUserMessage } from '@onething/contract/session-fold'
import { COMPACTED_MESSAGE_ID_PREFIX, appendable, type HistoryMessage, type HistoryPart, type ModelMessage, type RequestAttribution, type SessionEnvironment, type SystemPromptMode, type SystemSegment, type TurnBlock, type TurnSetup, type View } from '@onething/contract/stages'
import type { ExtensionHost, StageContext } from '@onething/backend-next/extension'
import { resolveAttachments, type ResolveIO } from './session-attachment-resolve.js'
import { renderSystemReminder } from './session-context-update.js'
import type { SessionRecorder } from './session-recorder.js'

export interface ComposedSystem {
  readonly system: string
  readonly attribution: RequestAttribution
}

export interface ComposedRequest extends ComposedSystem {
  readonly messages: readonly ModelMessage[]
}

const TOOL_USAGE_SEGMENT_ID = 'tools'
const TOOL_USAGE_SEGMENT_ORDER = 0

export interface ModelViewOptions {
  readonly stages: ExtensionHost
  readonly recorder: SessionRecorder
  readonly fold: () => FoldedSession
  readonly setup: TurnSetup
  readonly environment: SessionEnvironment
  readonly context: StageContext
  readonly io: ResolveIO
}

export class ModelView {
  constructor(private readonly options: ModelViewOptions) {}

  async history(): Promise<readonly ModelMessage[]> {
    const { setup, recorder, context } = this.options
    const fold = this.options.fold()
    const base: View = { runId: setup.runId, messages: await resolveAttachments(modelHistoryOf(fold, setup.branchId), this.options.io), hide: appendable(), replace: {}, compact: null }
    const writers = new Map<string, string>()
    const view = await this.options.stages.transform('view', base, {
      ...context,
      recordStageChange: (change) => {
        for (const field of change.fields) writers.set(field, change.by)
        context.recordStageChange?.(change)
      },
    })
    let messages: readonly ModelMessage[] = view.messages
    if (view.compact !== null) {
      const by = writers.get('compact') ?? 'view'
      const problem = landingProblem(view.compact.throughMessageId, setup.branchId, this.options.fold(), setup.userMessage.id)
      if (problem !== null) throw landingRejection(`扩展 ${by}`, problem, landingProblem(view.compact.throughMessageId, setup.branchId, fold, setup.userMessage.id) === null)
      await recorder.append({ type: 'session/compacted', data: { throughMessageId: view.compact.throughMessageId, summary: view.compact.summary, by: `ext:${by}` } })
      messages = await resolveAttachments(modelHistoryOf(this.options.fold(), setup.branchId), this.options.io)
    }
    const hidden = new Set(view.hide)
    return messages
      .filter((m) => !hidden.has(m.id))
      .map((m) => (view.replace[m.id] ? { ...m, content: view.replace[m.id] } : m))
  }

  compose(history: readonly ModelMessage[], usage: readonly { id: string; usage: string }[]): ComposedRequest {
    const { environment, setup } = this.options
    return { ...composeSystem(setup.override.systemPrompt ?? environment.systemPrompt, environment.promptSystem, usage), messages: history }
  }
}

export function composeSystem(systemPrompt: SystemPromptMode, promptSystem: readonly SystemSegment[], usage: readonly { id: string; usage: string }[]): ComposedSystem {
  const usageSegment = toolUsageSegment(usage)
  const segments = systemPrompt.mode === 'replace'
    ? [{ id: 'replace', text: systemPrompt.text }]
    : [...promptSystem, ...(usageSegment === null ? [] : [usageSegment])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))
  return {
    system: segments.map((s) => s.text).join('\n\n'),
    attribution: { system: segments.map((s) => ({ name: s.id, text: s.text })) },
  }
}

function toolUsageSegment(usage: readonly { id: string; usage: string }[]): SystemSegment | null {
  if (usage.length === 0) return null
  const sections = usage.map((tool) => `[${tool.id}]\n${tool.usage}`)
  return { id: TOOL_USAGE_SEGMENT_ID, text: `<tool-usage>\n${sections.join('\n\n')}\n</tool-usage>`, order: TOOL_USAGE_SEGMENT_ORDER }
}

interface PlacedMessage {
  readonly message: FoldedMessage
  readonly at: number
}

export function modelHistoryOf(fold: FoldedSession, branchId: string): HistoryMessage[] {
  const visible = messagesOnBranch(fold, branchId).filter((m) => !m.deleted)
  const compacted = applyCompaction(visible, fold)
  const messages = inRunOrder(compacted.messages)
  const notices = fold.notices.filter(onBranchChain(fold, branchId)).filter((notice) => notice.seq > compacted.afterSeq)
  const blocksByUser = new Map<string, { runId: string; blocks: readonly TurnBlock[] }>()
  for (const { message } of messages) {
    if (message.role === 'assistant' && message.environmentBlocks.length > 0 && !blocksByUser.has(message.userMessageId)) blocksByUser.set(message.userMessageId, { runId: message.id, blocks: message.environmentBlocks })
  }
  const out: HistoryMessage[] = []
  let shownNotices = 0
  for (const { message, at } of messages) {
    if (message.role === 'user') {
      while (shownNotices < notices.length && notices[shownNotices].seq < at) {
        out.push(noticeHistoryMessage(notices[shownNotices]))
        shownNotices += 1
      }
    }
    const snapshot = message.role === 'user' ? blocksByUser.get(message.id) : undefined
    if (snapshot !== undefined) out.push({ id: `${snapshot.runId}#environment`, role: 'system', content: [{ kind: 'text', text: renderSystemReminder(snapshot.blocks) }] })
    const history = toHistoryMessage(message)
    if (history.role === 'assistant' && history.content.length === 0) continue
    out.push(history)
  }
  return out
}

export function messagesOnBranch(fold: FoldedSession, branchId: string): FoldedMessage[] {
  return fold.messages.filter(onBranchChain(fold, branchId))
}

function onBranchChain(fold: FoldedSession, branchId: string): (item: { readonly branchId: string; readonly seq: number }) => boolean {
  const chain: Array<{ id: string; untilSeq: number | null }> = []
  let current: string | null = branchId
  let untilSeq: number | null = null
  while (current !== null) {
    chain.push({ id: current, untilSeq })
    const branch: FoldedBranch | undefined = fold.branches[current]
    if (!branch) break
    untilSeq = branch.fromMessageId === null ? 0 : fold.messages.find((m) => m.id === branch.fromMessageId)?.seq ?? untilSeq
    current = branch.parentBranchId
  }
  return (item) => chain.some((link) => link.id === item.branchId && (link.untilSeq === null || item.seq <= link.untilSeq))
}

function inRunOrder(messages: readonly FoldedMessage[]): PlacedMessage[] {
  const runs = new Set(messages.flatMap((m) => (m.role === 'assistant' ? [m.id] : [])))
  const waitingFor = new Map(messages.flatMap((m) => (m.role === 'user' && m.queuedFor !== undefined ? [[m.id, m.queuedFor] as const] : [])))
  const answeredElsewhere = new Map<string, string>()
  for (const message of messages) {
    const run = message.role === 'assistant' ? waitingFor.get(message.userMessageId) : undefined
    if (run !== undefined && !runs.has(run)) answeredElsewhere.set(run, message.id)
  }
  const queued = new Map<string, FoldedUserMessage[]>()
  for (const message of messages) {
    if (message.role !== 'user' || message.queuedFor === undefined) continue
    const run = answeredElsewhere.get(message.queuedFor) ?? message.queuedFor
    queued.set(run, [...(queued.get(run) ?? []), message])
  }
  const out: PlacedMessage[] = []
  for (const message of messages) {
    if (message.role === 'user' && message.queuedFor !== undefined) continue
    if (message.role === 'assistant') for (const waited of queued.get(message.id) ?? []) out.push({ message: waited, at: message.seq })
    out.push({ message, at: message.seq })
  }
  return out
}

function noticeHistoryMessage(notice: FoldedNotice): HistoryMessage {
  const lines = [`【来自 ${notice.from.title ?? notice.from.sessionId}】`, notice.text]
  if (notice.attachments.length > 0) lines.push(`附件:${notice.attachments.map((attachment) => attachment.name).join('、')}`)
  return { id: notice.id, role: 'assistant', content: [{ kind: 'text', text: lines.join('\n') }] }
}

export function landingProblem(throughMessageId: string, branchId: string, fold: FoldedSession, currentUserMessageId: string | null): string | null {
  return compactionProblem(throughMessageId, messagesOnBranch(fold, branchId).filter((m) => !m.deleted), fold, currentUserMessageId)
}

export function landingRejection(by: string, problem: string, validBefore: boolean): Error {
  if (validBefore) return new ContractError('COMPACT_STALE', `会话刚有新动静,再压一次:照之前的历史算的落点现在不合法(${problem})`)
  return new Error(`${by} 交的压缩落点不合法:${problem}`)
}

function compactionProblem(throughMessageId: string, visible: readonly FoldedMessage[], fold: FoldedSession, currentUserMessageId: string | null): string | null {
  const index = visible.findIndex((m) => m.id === throughMessageId)
  if (index < 0) return '落点不是这条分支上的消息'
  const current = currentUserMessageId === null ? -1 : visible.findIndex((m) => m.id === currentUserMessageId)
  if (current >= 0 && index >= current) return '落点不能是本轮用户消息或更晚'
  const previous = compactionOn(visible, fold)
  if (previous !== null && visible.findIndex((m) => m.id === previous.throughMessageId) >= index) return '落点只能比上一次压缩更晚'
  return null
}

function compactionOn(visible: readonly FoldedMessage[], fold: FoldedSession): FoldedCompaction | null {
  const positions = new Map(visible.map((m, index) => [m.id, index]))
  let furthest: FoldedCompaction | null = null
  let furthestAt = -1
  for (const compaction of fold.compactions) {
    const at = positions.get(compaction.throughMessageId)
    if (at === undefined || at < furthestAt) continue
    furthest = compaction
    furthestAt = at
  }
  return furthest
}

function applyCompaction(messages: FoldedMessage[], fold: FoldedSession): { readonly messages: FoldedMessage[]; readonly afterSeq: number } {
  const compaction = compactionOn(messages, fold)
  if (compaction === null) return { messages, afterSeq: 0 }
  const index = messages.findIndex((m) => m.id === compaction.throughMessageId)
  const through = messages[index]
  const id = `${COMPACTED_MESSAGE_ID_PREFIX}${compaction.seq}`
  const summary: FoldedUserMessage = {
    role: 'user', id, seq: through.seq, time: 0, branchId: through.branchId,
    content: compaction.summary,
    attachments: [], source: 'system', origin: { sessionId: fold.meta.id, messageId: id }, deleted: false,
  }
  return { messages: [summary, ...messages.slice(index + 1)], afterSeq: through.seq }
}

function toHistoryMessage(message: FoldedMessage): HistoryMessage {
  if (message.role === 'user') {
    const parts: HistoryPart[] = message.attachments.map((attachment): HistoryPart => ({ kind: 'attachment', attachment }))
    parts.push(textPart(message.content))
    return { id: message.id, role: 'user', content: parts }
  }
  const content: HistoryPart[] = []
  for (const part of message.parts) {
    if (part.kind === 'text') content.push(textPart(part.content))
    else if (part.kind === 'reasoning') {
      const reasoning = reasoningPart(part.content, part.annotations ?? {})
      if (reasoning !== null) content.push(reasoning)
    } else if (part.kind === 'image') content.push(typeof part.content === 'string' ? textPart(part.content) : { kind: 'image_ref', ref: refOf(part.content) })
    else if (part.kind === 'tool') {
      content.push({ kind: 'tool_use', id: part.id, name: part.toolId, input: part.args })
      if (part.status === 'done' && part.result) {
        content.push(toolResultPart(part.id, 'text' in part.result ? part.result.text : part.result, part.ok === false))
      }
    }
  }
  return { id: message.id, role: 'assistant', content }
}

function reasoningPart(value: Inline | Ref, annotations: Readonly<Record<string, unknown>>): HistoryPart | null {
  const { signature, encryptedContent, thoughtSignature } = annotations
  if (typeof signature !== 'string' && typeof encryptedContent !== 'string' && typeof thoughtSignature !== 'string') return null
  return {
    kind: 'reasoning', text: inlineToText(value),
    ...(typeof signature === 'string' ? { signature } : {}),
    ...(typeof encryptedContent === 'string' ? { encryptedContent } : {}),
    ...(typeof thoughtSignature === 'string' ? { thoughtSignature } : {}),
  }
}

function textPart(value: Inline | Ref): HistoryPart {
  if (typeof value === 'string') return { kind: 'text', text: value }
  return { kind: 'text_blob', ref: refOf(value) }
}

function toolResultPart(toolUseId: string, value: Inline | Ref, isError: boolean): HistoryPart {
  if (typeof value === 'string') return { kind: 'tool_result', toolUseId, content: value, isError }
  return { kind: 'tool_result_blob', toolUseId, ref: refOf(value), isError }
}

function refOf(value: Exclude<Inline | Ref, string>): Ref {
  return 'ref' in value ? value.ref : value
}

function inlineToText(value: Inline | Ref): string {
  if (typeof value === 'string') return value
  if ('ref' in value) return `[blob ${value.ref.hash}]`
  return `[blob ${value.hash}]`
}

