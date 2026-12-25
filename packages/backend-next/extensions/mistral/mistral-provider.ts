import { createHash } from 'node:crypto'
import type { ModelMessage, ModelThinking } from '@onething/contract/stages'
import { OpenAIChatProvider, positiveNumber, type ListedModel, type ModelInfo, type ProviderCapabilities, type ProviderStreamRequest, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'

const ALWAYS_GRADED: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'high' }
const ALWAYS_TO_MAX: ModelThinking = { levels: ['low', 'high', 'max'], default: 'high' }
const OFF_OR_HIGH: ModelThinking = { levels: ['off', 'high'], default: 'off' }
const IMAGE_AND_PDF_INPUT = { image: true, document: true } as const

export const MISTRAL_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /^mistral-large-(4|latest)/, thinking: ALWAYS_GRADED },
  { id: /^(mistral-5|zai-glm-5)/, thinking: ALWAYS_TO_MAX },
  { id: /^mistral-(small|medium)-(26\d\d|3-5|latest)/, thinking: OFF_OR_HIGH },
]

export const MISTRAL_NOT_FOR_CHAT: readonly RegExp[] = [/embed/i, /-ocr/i, /moderation/i, /voxtral/i, /transcribe/i, /-tts/i]

const MISTRAL_TOOL_CALL_ID = /^[a-zA-Z0-9]{9}$/

type Encoded = Record<string, unknown>

const MISTRAL_MODELS: readonly ModelInfo[] = [
  { id: 'mistral-large-4', contextWindow: 1_048_576, maxOutputTokens: 262_144, pricePerMillionTokens: { input: 0.7, output: 2.1, cacheRead: 0.07 }, thinking: ALWAYS_GRADED, inputs: IMAGE_AND_PDF_INPUT },
  { id: 'mistral-5-flash', contextWindow: 1_048_576, maxOutputTokens: 256_000, pricePerMillionTokens: { input: 0.21, output: 0.6, cacheRead: 0.025 }, thinking: ALWAYS_TO_MAX, inputs: IMAGE_AND_PDF_INPUT },
  { id: 'mistral-5-nano', contextWindow: 1_048_576, maxOutputTokens: 256_000, pricePerMillionTokens: { input: 0.105, output: 0.3, cacheRead: 0.0125 }, thinking: ALWAYS_TO_MAX, inputs: IMAGE_AND_PDF_INPUT },
  { id: 'mistral-small-2603', contextWindow: 262_144, maxOutputTokens: 256_000, pricePerMillionTokens: { input: 0.15, output: 0.6, cacheRead: 0.015 }, thinking: OFF_OR_HIGH, inputs: IMAGE_AND_PDF_INPUT },
]

export class MistralProvider extends OpenAIChatProvider {
  readonly id = 'mistral'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = MISTRAL_NOT_FOR_CHAT
  override readonly thinkingRules = MISTRAL_THINKING_RULES
  override readonly modelsDevProvider = 'mistral'

  constructor(apiKey: string, fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'https://api.mistral.ai/v1', baseUrlOverride, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return MISTRAL_MODELS
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    const capabilities = (raw.capabilities ?? {}) as { readonly completion_chat?: unknown }
    if (listed === null || capabilities.completion_chat === false) return null
    const contextWindow = positiveNumber(raw.max_context_length)
    return contextWindow === undefined ? listed : { ...listed, contextWindow }
  }

  protected override requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    const { stream_options: _unsupported, ...body } = super.requestBody(request)
    return { ...body, messages: answeredBeforeUser(body.messages as readonly Encoded[]) }
  }

  protected override encodeMessage(message: ModelMessage, options?: { readonly reasoning: boolean }): unknown[] {
    return (super.encodeMessage(message, options) as Encoded[]).map(mistralMessage)
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return chunksOf(delta.content).filter((chunk) => chunk.type === 'thinking').flatMap((chunk) => chunksOf(chunk.thinking)).map(textOf).join('')
  }

  protected override textDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return super.textDelta(delta) ?? chunksOf(delta.content).map(textOf).join('')
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'all'
  }
}

function chunksOf(content: unknown): readonly Encoded[] {
  return Array.isArray(content) ? content as Encoded[] : []
}

function textOf(chunk: Encoded): string {
  return chunk.type === 'text' && typeof chunk.text === 'string' ? chunk.text : ''
}

function mistralToolCallId(id: string): string {
  return MISTRAL_TOOL_CALL_ID.test(id) ? id : createHash('sha256').update(id).digest('hex').slice(0, 9)
}

function mistralMessage(encoded: Encoded): Encoded {
  if (encoded.role === 'tool') return { ...encoded, tool_call_id: mistralToolCallId(String(encoded.tool_call_id)) }
  if (encoded.role === 'user') return Array.isArray(encoded.content) ? { ...encoded, content: chunksOf(encoded.content).map(mistralUserChunk) } : encoded
  const { reasoning_content: reasoning, tool_calls: calls, ...rest } = encoded
  const text = typeof rest.content === 'string' ? [{ type: 'text', text: rest.content }] : []
  return {
    ...rest,
    ...(typeof reasoning === 'string' ? { content: [{ type: 'thinking', thinking: [{ type: 'text', text: reasoning }] }, ...text] } : {}),
    ...(Array.isArray(calls) ? { tool_calls: (calls as Encoded[]).map((call) => ({ ...call, id: mistralToolCallId(String(call.id)) })) } : {}),
  }
}

function mistralUserChunk(chunk: Encoded): Encoded {
  if (chunk.type !== 'file') return chunk
  const file = chunk.file as { readonly filename: string; readonly file_data: string }
  return { type: 'document_url', document_url: file.file_data, document_name: file.filename }
}

function answeredBeforeUser(messages: readonly Encoded[]): Encoded[] {
  return messages.flatMap((message, index) => (message.role === 'user' && messages[index - 1]?.role === 'tool' ? [{ role: 'assistant', content: 'Done.' }, message] : [message]))
}
