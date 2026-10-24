import { branchTimeline } from '@onething/contract/session-branch'
import type { ModelMessage } from '@onething/contract/stages'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { Gauge } from './history-compact-gauge.js'
import { KEEP_LAST_TURNS, compactedMessage, isSummary, landableOf, messageText, rollOut, rollableCount, splitTurns, type Compaction } from './history-compact-turns.js'

export const SUMMARY_MAX_TOKENS = 8_192
export const SUMMARY_SYSTEM = '你把一段对话压成摘要,给之后继续这段对话的模型看。分四节写:用户的目标与约束;已经做过的事与结论;碰过的文件、路径、关键数字与代码片段;还没做完的事。有「此前摘要」就把它合并进来,不要丢。去掉客套与重复,用对话本身的语言,直接写正文。'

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
  readonly fallbackFixed: number
}

export async function compactBySummary(api: ExtensionApi, gauge: Gauge, input: SummaryInput): Promise<Compaction | undefined> {
  if (gauge.project(input.sessionId, input.messages, input.fallbackFixed) < input.contextWindow * input.threshold) return undefined
  return compactBySummaryNow(api, gauge, input)
}

export async function compactBySummaryNow(api: ExtensionApi, gauge: Gauge, input: SummaryInput): Promise<Compaction> {
  const line = input.contextWindow * input.threshold
  const { lead, turns } = splitTurns(input.messages, landableOf(branchTimeline(await api.sessions.get(input.sessionId), input.branchId)))
  const { rolled, kept, throughMessageId } = rollOut(turns, rollableCount(turns, input.threshold))
  const compacted = [...lead, ...rolled.flatMap((t) => t.messages)]
  const keptMessages = kept.flatMap((t) => t.messages)
  let summary: string
  try {
    const completion = await api.models.complete({
      sessionId: input.sessionId,
      purpose: 'history-compact',
      system: SUMMARY_SYSTEM,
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
  if (gauge.project(input.sessionId, [compactedMessage(labeled(summary)), ...keptMessages], input.fallbackFixed) >= line) throw new Error(`压缩失败:压缩后最近 ${KEEP_LAST_TURNS} 轮加摘要仍超出模型窗口的 ${Math.round(input.threshold * 100)}%,请新开会话`)
  return { throughMessageId, summary: labeled(summary) }
}
