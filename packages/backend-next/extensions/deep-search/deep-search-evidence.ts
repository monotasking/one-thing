import type { FoldedMessage, FoldedPart } from '@onething/contract/session-fold'
import type { ToolResult } from '@onething/contract/session-records'

export interface EvidenceCall {
  readonly toolId: string
  readonly input: unknown
  readonly text: string
}

export interface DeepSearchEvidence {
  readonly calls: readonly EvidenceCall[]
  readonly sources: readonly string[]
  readonly text: string
}

const MAX_EVIDENCE_CHARS = 24_000
const URL_PATTERN = /https?:\/\/[^\s<>"'）)】]+/g

function textOfResult(result: ToolResult | undefined): string | undefined {
  if (!result || !('text' in result)) return undefined
  return typeof result.text === 'string' ? result.text : undefined
}

type FoldedToolPart = Extract<FoldedPart, { kind: 'tool' }>

function toolCallsOf(message: FoldedMessage): readonly FoldedToolPart[] {
  return message.role === 'assistant'
    ? message.parts.filter((part): part is FoldedToolPart => part.kind === 'tool' && part.status === 'done')
    : []
}

export function collectEvidence(messages: readonly FoldedMessage[]): DeepSearchEvidence {
  const calls: EvidenceCall[] = []
  for (const message of messages) {
    for (const part of toolCallsOf(message)) {
      const text = textOfResult(part.result)
      if (!text || text.trim().length === 0) continue
      calls.push({ toolId: part.toolId, input: part.args, text })
    }
  }
  const sources = [...new Set(calls.flatMap(call => call.text.match(URL_PATTERN) ?? []))]
    .map(url => url.replace(/[.,;:]+$/, ''))
    .filter(url => url.length > 0)

  if (calls.length === 0) {
    return { calls, sources, text: '深搜没有取到证据：研究子会话没有完成任何联网工具调用。' }
  }

  let body = `深搜证据（${calls.length} 次工具调用）：\n\n`
  for (const call of calls) {
    body += `--- ${call.toolId}${describeInput(call.input)} ---\n${call.text.trim()}\n\n`
    if (body.length > MAX_EVIDENCE_CHARS) {
      body = `${body.slice(0, MAX_EVIDENCE_CHARS)}\n…（证据过长，已截断）`
      break
    }
  }
  if (sources.length > 0) body += `来源：\n${sources.map(url => `- ${url}`).join('\n')}\n`
  return { calls, sources, text: body.trimEnd() }
}

function describeInput(input: unknown): string {
  if (typeof input !== 'object' || input === null) return ''
  const record = input as Record<string, unknown>
  const query = typeof record.query === 'string' ? record.query : undefined
  const url = typeof record.url === 'string' ? record.url : undefined
  return query ? `「${query}」` : url ? url : ''
}
