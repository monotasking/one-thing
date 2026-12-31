import type { FoldedAssistantMessage, FoldedSession, FoldedUserMessage } from '@onething/contract/session-fold'
import type { RunEnd } from '@onething/contract/session-records'
import type { Inline } from '@onething/contract/shapes'
import type { ExtensionApi } from '@onething/backend-next/extension'

const TEXT_FILE = 'threads-report.md'
const INTERRUPTED_BY_RESTART = 'Interrupted'

export async function reportEnding(api: ExtensionApi, threadId: string, ended: RunEnd['data']): Promise<void> {
  if (ended.outcome === 'aborted' || ended.error?.name === INTERRUPTED_BY_RESTART) return
  const thread = await api.sessions.get(threadId)
  const { parentSessionId, ordinal, title } = thread.meta
  const run = thread.messages.find((message): message is FoldedAssistantMessage => message.role === 'assistant' && message.id === ended.runId)
  if (parentSessionId === undefined || run === undefined || run.branchId !== thread.currentBranchId || askedByUser(thread, run)) return

  const place = { name: `T${ordinal ?? '?'}`, title: title ?? threadId }
  const say = (key: string, values: Readonly<Record<string, string | number>> = {}): string => api.texts.section(TEXT_FILE, key, { ...place, ...values })
  const state = stateOf(thread, run, ended, say)
  const reply = finalReply(run)
  if (reply.length === 0) {
    await api.sessions.send(parentSessionId, say('silent', { state }), { from: threadId })
    return
  }
  const texts = await Promise.all(reply.map((content) => api.sessions.textOf(threadId, content)))
  await api.sessions.send(parentSessionId, say('report', { state, reply: texts.join('\n\n').trim() }), { from: threadId, clipAs: say('label') })
}

function askedByUser(thread: FoldedSession, run: FoldedAssistantMessage): boolean {
  const opener = thread.messages.find((message): message is FoldedUserMessage => message.role === 'user' && message.id === run.userMessageId)
  if (opener === undefined || opener.source === 'user') return true
  if (opener.source !== 'task') return false
  const before = thread.messages.filter((message): message is FoldedAssistantMessage => message.role === 'assistant' && message.branchId === run.branchId && message.seq < opener.seq).at(-1)
  return before === undefined || askedByUser(thread, before)
}

function stateOf(thread: FoldedSession, run: FoldedAssistantMessage, ended: RunEnd['data'], say: (key: string, values?: Readonly<Record<string, string>>) => string): string {
  if (ended.outcome === 'failed') return say('state-failed', { error: firstLine(ended.error?.message ?? '') })
  if (exitStep(run) === null || thread.meta.exit === undefined) return say('state-done')
  return say(thread.meta.exit.ok ? 'state-exited-ok' : 'state-exited-failed', { summary: firstLine(thread.meta.exit.summary) })
}

function finalReply(run: FoldedAssistantMessage): readonly Inline[] {
  const spoken = run.parts.flatMap((part) => (part.kind === 'text' && hasWords(part.content as Inline) ? [{ step: part.requestIndex, content: part.content as Inline }] : []))
  const exitedAt = exitStep(run)
  const sinceExit = exitedAt === null ? [] : spoken.filter(({ step }) => step >= exitedAt)
  return (sinceExit.length > 0 ? sinceExit : spoken.filter(({ step }) => step === spoken.at(-1)?.step)).map(({ content }) => content)
}

function exitStep(run: FoldedAssistantMessage): number | null {
  return run.parts.find((part) => part.kind === 'tool' && part.toolId === 'exit' && part.ranBy === undefined && part.ok === true)?.requestIndex ?? null
}

function hasWords(content: Inline): boolean {
  return typeof content !== 'string' || content.trim().length > 0
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]
}
