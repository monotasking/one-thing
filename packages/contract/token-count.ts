import type { ModelContentPart, ModelMedia, ModelMessage, ToolSpec } from './stages.js'

export const IMAGE_TOKENS_EACH = 1_600
const DOCUMENT_TOKENS_PER_UNIT = 3_000
const DOCUMENT_UNIT_BYTES = 100 * 1024

/**
 * 一次请求的原始 token 数(还没乘校准系数):system(按段或整段)、工具定义、
 * 每条消息(文字、思考、工具调用与结果都按 JSON 数;图片与 PDF 按个折算)。
 * 计数法由调用方给(服务商的分词器,没有就 chars/4),核心的预算表与压缩扩展
 * 都用这一份,不再各写一套。
 */
export function countRequestTokens(input: {
  readonly system: string
  readonly systemParts?: readonly string[]
  readonly messages: readonly ModelMessage[]
  readonly tools: readonly ToolSpec[]
  readonly count: (text: string) => number
}): number {
  let total = input.systemParts === undefined
    ? input.count(input.system)
    : input.systemParts.reduce((sum, text) => sum + input.count(text), 0)
  for (const tool of input.tools) total += input.count(JSON.stringify({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }))
  for (const message of input.messages) {
    total += input.count(messageText(message.content))
    for (const part of message.content) {
      for (const media of mediaIn(part)) total += mediaTokensOf(media)
    }
  }
  return total
}

export function charsPerTokenFallback(text: string): number {
  return Math.ceil(text.length / 4)
}

export function mediaIn(part: ModelContentPart): readonly ModelMedia[] {
  if (part.kind === 'image' || part.kind === 'document') return [part]
  return part.kind === 'tool_result' ? part.media ?? [] : []
}

export function mediaTokensOf(media: ModelMedia): number {
  return media.kind === 'image' ? IMAGE_TOKENS_EACH : documentTokensOf(media.data)
}

export function messageText(content: readonly ModelContentPart[]): string {
  return content.filter((part) => part.kind !== 'image' && part.kind !== 'document').map(partText).join('\n')
}

function partText(part: ModelContentPart): string {
  if (part.kind === 'text') return part.text
  if (part.kind !== 'tool_result') return JSON.stringify(part)
  const { media: _media, ...said } = part
  return JSON.stringify(said)
}

export function documentTokensOf(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return documentTokensOfBytes(Math.max(0, Math.floor((data.length * 3) / 4) - padding))
}

export function documentTokensOfBytes(bytes: number): number {
  return Math.ceil((bytes / DOCUMENT_UNIT_BYTES) * DOCUMENT_TOKENS_PER_UNIT)
}
