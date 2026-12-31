import { branchTimeline, messagesOutsideRuns } from '@onething/contract/session-branch'
import type { Compaction, ModelMessage } from '@onething/contract/stages'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { KEEP_LAST_TURNS, compactedMessage, isSummary, messageText, rollOut, rollableCount, splitTurns } from './history-compact-turns.js'

export const SUMMARY_MAX_TOKENS = 8_192

const REQUEST_OVERHEAD_TOKENS = 1_024
const SMALLEST_PART_TOKENS = 512
const BETWEEN = '\n\n'
const BETWEEN_TOKENS = 2
const CONTINUED = '(接着上一段的同一条)\n'

const SUMMARY_LABEL_LINE = '[此前对话的摘要]\n'

const labeled = (body: string): string => `${SUMMARY_LABEL_LINE}${body}`

const unlabeled = (text: string): string => (text.startsWith(SUMMARY_LABEL_LINE) ? text.slice(SUMMARY_LABEL_LINE.length) : text)

const earlierSummary = (summary: string): string => `此前摘要:\n${summary}`

function renderMessage(message: ModelMessage): string {
  if (isSummary(message)) return earlierSummary(unlabeled(messageText(message)))
  const who = message.role === 'system' ? '环境' : message.role === 'user' ? '用户' : '助手'
  return `${who}:\n${messageText(message)}`
}

export function renderTranscript(messages: readonly ModelMessage[]): string {
  return messages.map(renderMessage).join(BETWEEN)
}

const summaryRequest = (text: string): ModelMessage => ({ id: 'history-compact', role: 'user', content: [{ kind: 'text', text }] })

type CountText = (text: string) => Promise<number>

function halves(text: string): readonly [string, string] {
  const middle = Math.floor(text.length / 2)
  const line = text.lastIndexOf('\n', middle)
  const at = line > middle / 2 ? line + 1 : middle
  const cut = /[\uDC00-\uDFFF]/.test(text[at]) ? at + 1 : at
  return [text.slice(0, cut), text.slice(cut)]
}

async function cutToFit(text: string, room: number, count: CountText): Promise<Array<{ readonly text: string; readonly tokens: number }>> {
  const tokens = await count(text)
  if (tokens <= room || text.length < 4) return [{ text, tokens }]
  const [first, second] = halves(text)
  return [...await cutToFit(first, room, count), ...await cutToFit(`${CONTINUED}${second}`, room, count)]
}

async function partsOf(messages: readonly ModelMessage[], room: number, count: CountText): Promise<string[]> {
  const parts: Array<{ readonly texts: string[]; tokens: number }> = []
  for (const message of messages) {
    for (const { text, tokens } of await cutToFit(renderMessage(message), room, count)) {
      const last = parts.at(-1)
      if (last === undefined || last.tokens + tokens + BETWEEN_TOKENS > room) parts.push({ texts: [text], tokens })
      else {
        last.texts.push(text)
        last.tokens += tokens + BETWEEN_TOKENS
      }
    }
  }
  return parts.map(({ texts }) => texts.join(BETWEEN))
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
  const maxTokens = Math.min(SUMMARY_MAX_TOKENS, input.maxOutputTokens)
  const reserved = Math.min(maxTokens, Math.floor(input.contextWindow / 4))
  const room = input.contextWindow - reserved - REQUEST_OVERHEAD_TOKENS
  const empty = await input.project([])
  const count: CountText = async (text) => await input.project([summaryRequest(text)]) - empty
  const whole = renderTranscript(compacted)
  const parts = await count(whole) <= room ? [whole] : await partsOf(compacted, Math.max(SMALLEST_PART_TOKENS, room - reserved), count)
  let summary = ''
  for (const [index, part] of parts.entries()) summary = await summarize(api, input, index === 0 ? part : [earlierSummary(summary), part].join(BETWEEN), parts.length === 1 ? maxTokens : reserved)
  if ((await input.project([compactedMessage(labeled(summary)), ...keptMessages])) >= line) throw new Error(`压缩失败:压缩后最近 ${KEEP_LAST_TURNS} 轮加摘要仍超出模型窗口的 ${Math.round(input.threshold * 100)}%,请新开会话`)
  return { throughMessageId, summary: labeled(summary) }
}

async function summarize(api: ExtensionApi, input: SummaryInput, transcript: string, maxTokens: number): Promise<string> {
  let summary: string
  try {
    const completion = await api.models.complete({
      sessionId: input.sessionId,
      providerId: input.providerId,
      modelId: input.modelId,
      purpose: 'history-compact',
      system: api.texts.get('history-compact-summary-system.md'),
      messages: [summaryRequest(transcript)],
      params: { maxTokens },
      signal: input.signal,
    })
    summary = completion.text.trim()
  } catch (err) {
    if (input.signal.aborted) throw err
    throw new Error(`压缩失败:摘要请求没有成功(${err instanceof Error ? err.message : String(err)})`)
  }
  if (summary.length === 0) throw new Error('压缩失败:摘要请求回了空内容')
  return summary
}
