import { branchTimeline, messagesOutsideRuns } from '@onething/contract/session-branch'
import type { Compaction, ModelMessage } from '@onething/contract/stages'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { KEEP_LAST_TURNS, compactedMessage, isSummary, messageText, rollOut, rollableCount, splitTurns } from './history-compact-turns.js'

export const SUMMARY_MAX_TOKENS = 8_192

const SUMMARY_LABEL_LINE = '[此前对话的摘要]\n'

const labeled = (body: string): string => `${SUMMARY_LABEL_LINE}${body}`

const unlabeled = (text: string): string => (text.startsWith(SUMMARY_LABEL_LINE) ? text.slice(SUMMARY_LABEL_LINE.length) : text)

export function renderTranscript(messages: readonly ModelMessage[]): string {
  return messages.map((message) => {
    if (isSummary(message)) return `此前摘要:\n${unlabeled(messageText(message))}`
    const who = message.role === 'system' ? '环境' : message.role === 'user' ? '用户' : '助手'
    return `${who}:\n${messageText(message)}`
  }).join('\n\n')
}

export interface SummaryInput {
  readonly sessionId: string
  readonly branchId: string
  readonly messages: readonly ModelMessage[]
  readonly signal: AbortSignal
  readonly contextWindow: number
  readonly maxOutputTokens: number
  readonly threshold: number
  readonly project: (messages: readonly ModelMessage[]) => Promise<number>
  readonly providerId: string
  readonly modelId: string
}

export async function compactBySummary(api: ExtensionApi, input: SummaryInput): Promise<Compaction> {
  const line = input.contextWindow * input.threshold
  const { lead, turns } = splitTurns(input.messages, messagesOutsideRuns(branchTimeline(await api.sessions.get(input.sessionId), input.branchId)))
  const { rolled, kept, throughMessageId } = rollOut(turns, rollableCount(turns, input.threshold))
  const compacted = [...lead, ...rolled.flatMap((t) => t.messages)]
  const keptMessages = kept.flatMap((t) => t.messages)
  let summary: string
  try {
    const completion = await api.models.complete({
      sessionId: input.sessionId,
      providerId: input.providerId,
      modelId: input.modelId,
      purpose: 'history-compact',
      system: api.texts.get('history-compact-summary-system.md'),
      messages: [{ id: 'history-compact', role: 'user', content: [{ kind: 'text', text: renderTranscript(compacted) }] }],
      params: { maxTokens: Math.min(SUMMARY_MAX_TOKENS, input.maxOutputTokens) },
      signal: input.signal,
    })
    summary = completion.text.trim()
  } catch (err) {
    if (input.signal.aborted) throw err
    throw new Error(`压缩失败:摘要请求没有成功(${err instanceof Error ? err.message : String(err)})`)
  }
  if (summary.length === 0) throw new Error('压缩失败:摘要请求回了空内容')
  if ((await input.project([compactedMessage(labeled(summary)), ...keptMessages])) >= line) throw new Error(`压缩失败:压缩后最近 ${KEEP_LAST_TURNS} 轮加摘要仍超出模型窗口的 ${Math.round(input.threshold * 100)}%,请新开会话`)
  return { throughMessageId, summary: labeled(summary) }
}
