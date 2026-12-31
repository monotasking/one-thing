import { ContractError } from '@onething/contract/contract-define'
import type { Inline, Ref } from '@onething/contract/shapes'
import { branchTimeline, compactionOn, onBranchChain, throughIndex, type TimelineEntry, type TimelineUser } from '@onething/contract/session-branch'
import type { FoldedAssistantMessage, FoldedNotice, FoldedPart, FoldedSession, FoldedUserMessage } from '@onething/contract/session-fold'
import { COMPACTED_MESSAGE_ID_PREFIX, appendable, type HistoryMessage, type HistoryPart, type ModelChoice, type ModelMessage, type RequestAttribution, type SessionTask, type SystemPromptMode, type SystemSegment, type TurnBlock, type TurnSetup, type View } from '@onething/contract/stages'
import type { ExtensionHost, ExtensionTexts, StageContext } from '@onething/backend-next/extension'
import type { ModelCalls } from '@onething/backend-next/provider-call'
import { resolveAttachments, type ResolveIO } from './session-attachment-resolve.js'
import { compactionWhenFull } from './session-compact.js'
import { renderSystemReminder } from './session-context-update.js'
import type { RunRecorder } from './session-recorder.js'

export const SESSION_MODEL_VIEW_TEXT_FILE = 'session/session-model-view.md'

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
  readonly recorder: RunRecorder
  readonly fold: () => FoldedSession
  readonly setup: TurnSetup
  readonly task: SessionTask
  readonly context: StageContext
  readonly io: ResolveIO
  readonly models: ModelCalls
  readonly model: ModelChoice
}

export class ModelView {
  constructor(private readonly options: ModelViewOptions) {}

  async history(): Promise<readonly ModelMessage[]> {
    const { setup, stages, context } = this.options
    const fold = this.options.fold()
    const messages = await this.compacted(fold, await this.read(fold))
    const view = await stages.transform('view', { runId: setup.runId, messages, hide: appendable(), replace: {} }, context)
    const hidden = new Set(view.hide)
    return view.messages
      .filter((m) => !hidden.has(m.id))
      .map((m) => (view.replace[m.id] ? { ...m, content: view.replace[m.id] } : m))
  }

  private read(fold: FoldedSession): Promise<readonly ModelMessage[]> {
    const { setup, recorder, io } = this.options
    recorder.markRead(fold.lastSeq)
    return resolveAttachments(modelHistoryOf(fold, setup.branchId, io.texts), io)
  }

  private async compacted(fold: FoldedSession, messages: readonly ModelMessage[]): Promise<readonly ModelMessage[]> {
    const { setup: { branchId, userMessage }, stages, models, task, model, recorder, context } = this.options
    const reply = await compactionWhenFull({ stages, models, task, model, fold, branchId, messages }, userMessage.id, context)
    if (reply?.compaction === undefined) return messages
    const { by, compaction: { throughMessageId, summary } } = reply
    const problem = landingProblem(throughMessageId, branchId, this.options.fold(), userMessage.id)
    if (problem !== null) throw landingRejection(`扩展 ${by}`, problem, landingProblem(throughMessageId, branchId, fold, userMessage.id) === null)
    await recorder.append({ type: 'session/compacted', data: { throughMessageId, summary, by: `ext:${by}` } })
    return this.read(this.options.fold())
  }

  compose(history: readonly ModelMessage[], usage: readonly { id: string; usage: string }[]): ComposedRequest {
    const { task, setup } = this.options
    return { ...composeSystem(setup.override.systemPrompt ?? task.settings.systemPrompt, task.memory.system, usage), messages: history }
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

function environmentShownBefore(entries: readonly TimelineEntry[]): Map<string, FoldedAssistantMessage> {
  const shown = new Map<string, FoldedAssistantMessage>()
  for (const { message } of entries) {
    if (message.role === 'assistant' && message.environmentBlocks.length > 0 && !shown.has(message.userMessageId)) shown.set(message.userMessageId, message)
  }
  return shown
}

export function lastShownEnvironment(fold: FoldedSession, branchId: string): readonly TurnBlock[] | null {
  const { entries } = applyCompaction(branchTimeline(fold, branchId), fold)
  const shown = environmentShownBefore(entries)
  const latest = entries.filter((entry) => entry.kind === 'user' && shown.has(entry.message.id)).at(-1)
  return latest === undefined ? null : (shown.get(latest.message.id)?.environmentTurn ?? null)
}

export function modelHistoryOf(fold: FoldedSession, branchId: string, texts: ExtensionTexts): HistoryMessage[] {
  const compacted = applyCompaction(branchTimeline(fold, branchId), fold)
  const notices = fold.notices.filter(onBranchChain(fold, branchId)).filter((notice) => notice.seq > compacted.afterSeq)
  const shown = environmentShownBefore(compacted.entries)
  const out: HistoryMessage[] = []
  let shownNotices = 0
  const showNoticesBefore = (at: number): void => {
    while (shownNotices < notices.length && notices[shownNotices].seq < at) {
      out.push(noticeHistoryMessage(notices[shownNotices], texts))
      shownNotices += 1
    }
  }
  for (const piece of piecesOf(compacted.entries)) {
    if ('answer' in piece) {
      if (piece.answer.content.length > 0) out.push(piece.answer)
      continue
    }
    showNoticesBefore(piece.user.at)
    const snapshot = shown.get(piece.user.message.id)
    if (snapshot !== undefined) out.push({ id: `${snapshot.id}#environment`, role: 'system', content: [{ kind: 'text', text: renderSystemReminder(snapshot.environmentBlocks) }] })
    out.push(userHistoryMessage(piece.user.message))
  }
  return out
}

type Piece = { readonly user: TimelineUser } | { readonly answer: HistoryMessage }

type Group = { readonly user: TimelineUser } | { readonly run: FoldedAssistantMessage; readonly from: number; readonly parts: FoldedPart[] }

function piecesOf(entries: readonly TimelineEntry[]): Piece[] {
  const groups: Group[] = []
  for (const entry of entries) {
    const previous = groups.at(-1)
    if (entry.kind === 'user') groups.push({ user: entry })
    else if (previous !== undefined && 'run' in previous && previous.run.id === entry.message.id) previous.parts.push(...entry.parts)
    else groups.push({ run: entry.message, from: entry.requestIndex ?? 0, parts: [...entry.parts] })
  }
  const lastOf = new Map(groups.flatMap((group, index) => ('run' in group ? [[group.run.id, index] as const] : [])))
  return groups.map((group, index) => ('user' in group ? group : { answer: assistantHistoryMessage(lastOf.get(group.run.id) === index ? group.run.id : `${group.run.id}#${group.from}`, group.parts) }))
}

function noticeHistoryMessage(notice: FoldedNotice, texts: ExtensionTexts): HistoryMessage {
  const lines = [texts.section(SESSION_MODEL_VIEW_TEXT_FILE, 'notice-from', { from: notice.from.title ?? notice.from.sessionId }), notice.text]
  if (notice.attachments.length > 0) lines.push(texts.section(SESSION_MODEL_VIEW_TEXT_FILE, 'notice-attachments', { names: notice.attachments.map((attachment) => attachment.name).join('、') }))
  return { id: notice.id, role: 'assistant', content: [{ kind: 'text', text: lines.join('\n') }] }
}

export function landingProblem(throughMessageId: string, branchId: string, fold: FoldedSession, currentUserMessageId: string | null): string | null {
  const timeline = branchTimeline(fold, branchId)
  const index = throughIndex(timeline, throughMessageId)
  if (index < 0) return '落点不是这条分支上的消息'
  const current = currentUserMessageId === null ? -1 : throughIndex(timeline, currentUserMessageId)
  if (current >= 0 && index >= current) return '落点不能是本轮用户消息或更晚'
  const previous = compactionOn(timeline, fold)
  if (previous !== null && throughIndex(timeline, previous.throughMessageId) >= index) return '落点只能比上一次压缩更晚'
  return null
}

export function landingRejection(by: string, problem: string, validBefore: boolean): Error {
  if (validBefore) return new ContractError('COMPACT_STALE', `会话刚有新动静,再压一次:照之前的历史算的落点现在不合法(${problem})`)
  return new Error(`${by} 交的压缩落点不合法:${problem}`)
}

function applyCompaction(timeline: readonly TimelineEntry[], fold: FoldedSession): { readonly entries: readonly TimelineEntry[]; readonly afterSeq: number } {
  const compaction = compactionOn(timeline, fold)
  if (compaction === null) return { entries: timeline, afterSeq: 0 }
  const index = throughIndex(timeline, compaction.throughMessageId)
  const through = timeline[index].message
  const id = `${COMPACTED_MESSAGE_ID_PREFIX}${compaction.seq}`
  const summary: FoldedUserMessage = {
    role: 'user', id, seq: through.seq, time: 0, branchId: through.branchId,
    content: compaction.summary,
    attachments: [], source: 'system', origin: { sessionId: fold.meta.id, messageId: id }, deleted: false,
  }
  const afterSeq = timeline.slice(0, index + 1).reduce((max, entry) => Math.max(max, entry.message.seq), through.seq)
  return { entries: [{ kind: 'user', message: summary, at: through.seq }, ...timeline.slice(index + 1)], afterSeq }
}

function userHistoryMessage(message: FoldedUserMessage): HistoryMessage {
  const parts: HistoryPart[] = message.attachments.map((attachment): HistoryPart => ({ kind: 'attachment', attachment }))
  parts.push(textPart(message.content))
  return { id: message.id, role: 'user', content: parts }
}

function assistantHistoryMessage(id: string, parts: readonly FoldedPart[]): HistoryMessage {
  const content: HistoryPart[] = []
  for (const response of byRequest(parts.filter((part) => part.kind !== 'tool' || part.ranBy === undefined))) {
    const said = response.map(saidPart)
    if (said.some((part) => part.kind !== 'reasoning' && part.kind !== 'reasoning_blob')) content.push(...said, ...response.flatMap(toolResultsOf))
  }
  return { id, role: 'assistant', content }
}

function byRequest(parts: readonly FoldedPart[]): FoldedPart[][] {
  const responses: FoldedPart[][] = []
  for (const part of parts) {
    const last = responses.at(-1)
    if (last !== undefined && last[0].requestIndex === part.requestIndex) last.push(part)
    else responses.push([part])
  }
  return responses
}

function saidPart(part: FoldedPart): HistoryPart {
  if (part.kind === 'tool') return { kind: 'tool_use', id: part.id, name: part.toolId, input: part.args }
  if (part.kind === 'reasoning') return reasoningPart(part.content, part.annotations ?? {})
  if (part.kind === 'image' && typeof part.content !== 'string') return { kind: 'image_ref', ref: refOf(part.content) }
  return textPart(part.content)
}

function toolResultsOf(part: FoldedPart): HistoryPart[] {
  if (part.kind !== 'tool' || part.status !== 'done' || !part.result) return []
  const media = 'text' in part.result ? part.result.media?.filter((one) => one.cardOnly !== true) : undefined
  return [{ ...toolResultPart(part.id, 'text' in part.result ? part.result.text : part.result, part.ok === false), ...(media === undefined || media.length === 0 ? {} : { media }) }]
}

function reasoningPart(value: Inline | Ref, annotations: Readonly<Record<string, unknown>>): HistoryPart {
  const { signature, encryptedContent, thoughtSignature } = annotations
  const signed = {
    ...(typeof signature === 'string' ? { signature } : {}),
    ...(typeof encryptedContent === 'string' ? { encryptedContent } : {}),
    ...(typeof thoughtSignature === 'string' ? { thoughtSignature } : {}),
  }
  return typeof value === 'string' ? { kind: 'reasoning', text: value, ...signed } : { kind: 'reasoning_blob', ref: refOf(value), ...signed }
}

function textPart(value: Inline | Ref): HistoryPart {
  if (typeof value === 'string') return { kind: 'text', text: value }
  return { kind: 'text_blob', ref: refOf(value) }
}

function toolResultPart(toolUseId: string, value: Inline | Ref, isError: boolean): Extract<HistoryPart, { readonly kind: 'tool_result' | 'tool_result_blob' }> {
  if (typeof value === 'string') return { kind: 'tool_result', toolUseId, content: value, isError }
  return { kind: 'tool_result_blob', toolUseId, ref: refOf(value), isError }
}

function refOf(value: Exclude<Inline | Ref, string>): Ref {
  return 'ref' in value ? value.ref : value
}
