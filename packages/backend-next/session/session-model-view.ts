import type { Inline, Ref } from '@onething/contract/shapes'
import type { FoldedAssistantMessage, FoldedBranch, FoldedMessage, FoldedSession, FoldedUserMessage } from '@onething/contract/session-fold'
import { appendable, type ModelContentPart, type ModelMessage, type RequestAttribution, type TurnSetup, type SessionEnvironment, type View } from '@onething/contract/stages'
import type { ExtensionHost, StageContext } from '@onething/backend-next/extension'
import { blocksSeenByModel, diffTurnBlocks, renderSystemReminder } from './session-context-update.js'
import type { SessionRecorder } from './session-recorder.js'

export interface ComposedRequest {
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly attribution: RequestAttribution
}

export interface ModelViewOptions {
  readonly stages: ExtensionHost
  readonly recorder: SessionRecorder
  readonly fold: () => FoldedSession
  readonly setup: TurnSetup
  readonly environment: SessionEnvironment
  readonly context: StageContext
}

export class ModelView {
  private readonly recordedUpdates = new Set<number>()

  constructor(private readonly options: ModelViewOptions) {}

  history(): Promise<readonly ModelMessage[]> {
    return this.historyWith(true)
  }

  private async historyWith(allowCompact: boolean): Promise<readonly ModelMessage[]> {
    const { setup, recorder, context } = this.options
    const fold = this.options.fold()
    const visible = messagesOnBranch(fold, setup.branchId).filter((m) => !m.deleted)
    const compacted = applyCompaction(visible, fold)
    const base: View = { runId: setup.runId, messages: compacted.map((m) => toModelMessages(m)).flat(), hide: appendable(), replace: {}, compact: null }
    const writers = new Map<string, string>()
    const view = await this.options.stages.transform('view', base, {
      ...context,
      recordStageChange: (change) => {
        for (const field of change.fields) writers.set(field, change.by)
        context.recordStageChange?.(change)
      },
    })
    if (view.compact !== null) {
      const problem = allowCompact ? compactionProblem(view.compact.throughMessageId, visible, fold, setup.userMessage.id) : '这次请求已经压过一次'
      if (problem !== null) context.log.warn('compaction ignored', { by: writers.get('compact'), throughMessageId: view.compact.throughMessageId, problem })
      else {
        await recorder.append({ type: 'session/compacted', data: { throughMessageId: view.compact.throughMessageId, summary: view.compact.summary, by: `ext:${writers.get('compact') ?? 'view'}` } })
        return this.historyWith(false)
      }
    }
    const hidden = new Set(view.hide)
    return view.messages
      .filter((m) => !hidden.has(m.id))
      .map((m) => (view.replace[m.id] ? { ...m, content: view.replace[m.id] } : m))
  }

  async compose(history: readonly ModelMessage[], requestIndex: number): Promise<ComposedRequest> {
    const { environment, setup, fold, recorder } = this.options
    const systemPrompt = setup.override.systemPrompt ?? environment.systemPrompt
    const segments = systemPrompt.mode === 'replace'
      ? [{ id: 'replace', text: systemPrompt.text }]
      : [...environment.promptSystem].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))
    const system = segments.map((s) => s.text).join('\n\n')
    const attribution: RequestAttribution = { system: segments.map((s) => ({ name: s.id, text: s.text })) }
    const visible = messagesOnBranch(fold(), setup.branchId).filter((m) => !m.deleted)
    const seen = blocksSeenByModel(applyCompaction(visible, fold()).filter((m): m is FoldedAssistantMessage => m.role === 'assistant'))
    const diff = diffTurnBlocks(environment.promptTurn, seen)
    const changed = Object.keys(diff.set).length > 0 || diff.removed.length > 0
    if (changed && !this.recordedUpdates.has(requestIndex)) {
      this.recordedUpdates.add(requestIndex)
      await recorder.contextUpdate(requestIndex, diff.set, diff.removed)
    }
    const ephemeral = requestIndex === 0 ? Object.fromEntries(setup.promptEphemeral.map((b) => [b.key, b.text])) : {}
    const set = { ...diff.set, ...ephemeral }
    if (Object.keys(set).length === 0 && diff.removed.length === 0) return { system, messages: history, attribution }
    const reminder = systemReminderMessage(setup.runId, requestIndex, set, diff.removed)
    return { system, messages: insertAfter(history, reminder, requestIndex === 0 ? setup.userMessage.id : null), attribution }
  }
}

function systemReminderMessage(runId: string, requestIndex: number, set: Readonly<Record<string, Inline>>, removed: readonly string[]): ModelMessage {
  return { id: `${runId}#system${requestIndex}`, role: 'system', content: [{ kind: 'text', text: renderSystemReminder(set, removed) }] }
}

function insertAfter(history: readonly ModelMessage[], message: ModelMessage, afterMessageId: string | null): ModelMessage[] {
  const index = afterMessageId === null ? -1 : history.findIndex((m) => m.id === afterMessageId)
  if (index < 0) return [...history, message]
  return [...history.slice(0, index + 1), message, ...history.slice(index + 1)]
}

export function messagesOnBranch(fold: FoldedSession, branchId: string): FoldedMessage[] {
  const chain: Array<{ id: string; untilSeq: number | null }> = []
  let current: string | null = branchId
  let untilSeq: number | null = null
  while (current !== null) {
    chain.push({ id: current, untilSeq })
    const branch: FoldedBranch | undefined = fold.branches[current]
    if (!branch) break
    const fork = branch.fromMessageId === null ? null : fold.messages.find((m) => m.id === branch.fromMessageId)
    untilSeq = fork ? fork.seq : untilSeq
    current = branch.parentBranchId
  }
  return fold.messages.filter((m) => chain.some((link) => link.id === m.branchId && (link.untilSeq === null || m.seq <= link.untilSeq)))
}

function compactionProblem(throughMessageId: string, visible: readonly FoldedMessage[], fold: FoldedSession, currentUserMessageId: string): string | null {
  const index = visible.findIndex((m) => m.id === throughMessageId)
  if (index < 0) return '落点不是这条分支上的消息(助手消息用它折出来的 id,不带 #)'
  const current = visible.findIndex((m) => m.id === currentUserMessageId)
  if (current >= 0 && index >= current) return '落点不能是本轮用户消息或更晚'
  if (fold.compacted !== null && visible.findIndex((m) => m.id === fold.compacted?.throughMessageId) >= index) return '落点只能比上一次压缩更晚'
  return null
}

function applyCompaction(messages: FoldedMessage[], fold: FoldedSession): FoldedMessage[] {
  if (fold.compacted === null) return messages
  const index = messages.findIndex((m) => m.id === fold.compacted?.throughMessageId)
  if (index < 0) return messages
  const summary: FoldedUserMessage = {
    role: 'user', id: `compacted@${fold.compacted.seq}`, seq: fold.compacted.seq, time: 0, branchId: messages[index].branchId,
    content: typeof fold.compacted.summary === 'string' ? `[此前对话的摘要]\n${fold.compacted.summary}` : fold.compacted.summary,
    attachments: [], source: 'system', deleted: false,
  }
  return [summary, ...messages.slice(index + 1)]
}

function toModelMessages(message: FoldedMessage): ModelMessage[] {
  if (message.role === 'user') {
    const parts: ModelContentPart[] = [{ kind: 'text', text: inlineToText(message.content) }]
    for (const attachment of message.attachments) parts.push({ kind: 'image', ref: attachment })
    return [{ id: message.id, role: 'user', content: parts }]
  }
  return assistantToModelMessages(message)
}

function assistantToModelMessages(message: FoldedAssistantMessage): ModelMessage[] {
  const out: ModelMessage[] = []
  const reminderFor = (requestIndex: number): void => {
    const update = message.contextUpdates.find((u) => u.requestIndex === requestIndex)
    if (update) out.push(systemReminderMessage(message.id, requestIndex, update.set, update.removed))
  }
  reminderFor(0)
  const requestIndexes = [...new Set(message.parts.map((p) => p.requestIndex))].sort((a, b) => a - b)
  for (const requestIndex of requestIndexes) {
    const parts = message.parts.filter((p) => p.requestIndex === requestIndex)
    const content: ModelContentPart[] = []
    const results: ModelContentPart[] = []
    for (const part of parts) {
      if (part.kind === 'text') content.push({ kind: 'text', text: inlineToText(part.content) })
      else if (part.kind === 'reasoning') {
        const signature = part.annotations?.signature
        if (typeof signature === 'string') content.push({ kind: 'reasoning', text: inlineToText(part.content), signature })
      } else if (part.kind === 'image') content.push(typeof part.content === 'object' && 'hash' in part.content ? { kind: 'image', ref: part.content as Ref } : { kind: 'text', text: inlineToText(part.content as Inline) })
      else if (part.kind === 'tool') {
        content.push({ kind: 'tool_use', id: part.id, name: part.toolId, input: part.args })
        if (part.status === 'done' && part.result) {
          const text = 'text' in part.result ? inlineToText(part.result.text) : `[blob ${part.result.ref.hash}]`
          results.push({ kind: 'tool_result', toolUseId: part.id, content: text, isError: part.ok === false })
        }
      }
    }
    if (content.length > 0) out.push({ id: `${message.id}#${requestIndex}`, role: 'assistant', content })
    if (results.length > 0) out.push({ id: `${message.id}#${requestIndex}:tools`, role: 'tool', content: results })
    reminderFor(requestIndex + 1)
  }
  return out
}

function inlineToText(value: Inline | Ref): string {
  if (typeof value === 'string') return value
  if ('ref' in value) return `[blob ${value.ref.hash}]`
  return `[blob ${value.hash}]`
}

