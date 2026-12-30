import { base64ImageSize } from './image-size.js'
import type { ModelContentPart, ModelMedia, ModelMessage, ToolSpec } from './stages.js'

/** 一张图最多折多少 token(Claude 把长边缩到 1568 以内、约 115 万像素以内,约 1600);读不出尺寸时按这个数。 */
export const IMAGE_TOKENS_EACH = 1_600
const IMAGE_TOKEN_SIDE = 28
const DOCUMENT_TOKENS_PER_UNIT = 3_000
const DOCUMENT_UNIT_BYTES = 100 * 1024

export interface TextCounter {
  count(text: string): number
}

export const CHARS_PER_TOKEN: TextCounter = { count: charsPerTokenFallback }

const COUNTED_MESSAGES = new WeakMap<TextCounter, WeakMap<ModelMessage, number>>()

export function countRequestTokens(input: {
  readonly system: string
  readonly systemParts?: readonly string[]
  readonly messages: readonly ModelMessage[]
  readonly tools: readonly ToolSpec[]
  readonly counter: TextCounter
}): number {
  const { counter } = input
  let total = input.systemParts === undefined
    ? counter.count(input.system)
    : input.systemParts.reduce((sum, text) => sum + counter.count(text), 0)
  for (const tool of input.tools) total += counter.count(JSON.stringify({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }))
  const counted = countedMessagesOf(counter)
  for (const message of input.messages) {
    const tokens = counted.get(message) ?? messageTokensOf(message, counter)
    counted.set(message, tokens)
    total += tokens
  }
  return total
}

function countedMessagesOf(counter: TextCounter): WeakMap<ModelMessage, number> {
  const counted = COUNTED_MESSAGES.get(counter) ?? new WeakMap<ModelMessage, number>()
  COUNTED_MESSAGES.set(counter, counted)
  return counted
}

function messageTokensOf(message: ModelMessage, counter: TextCounter): number {
  const media = message.content.flatMap((part) => mediaIn(part))
  return media.reduce((sum, one) => sum + mediaTokensOf(one), counter.count(messageText(message.content)))
}

export function charsPerTokenFallback(text: string): number {
  return Math.ceil(text.length / 4)
}

export function mediaIn(part: ModelContentPart): readonly ModelMedia[] {
  if (part.kind === 'image' || part.kind === 'document') return [part]
  return part.kind === 'tool_result' ? part.media ?? [] : []
}

export function mediaTokensOf(media: ModelMedia): number {
  return media.kind === 'image' ? imageTokensOf(media.data) : documentTokensOf(media.data)
}

export function imageTokensOf(data: string): number {
  const size = base64ImageSize(data)
  return size === null ? IMAGE_TOKENS_EACH : Math.min(IMAGE_TOKENS_EACH, Math.ceil(size.width / IMAGE_TOKEN_SIDE) * Math.ceil(size.height / IMAGE_TOKEN_SIDE))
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
