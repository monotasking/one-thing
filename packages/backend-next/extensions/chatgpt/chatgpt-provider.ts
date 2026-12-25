import type { ModelMessage, ModelThinking } from '@onething/contract/stages'
import { NO_THINKING, OpenAIResponsesProvider, type ApiKeySource, type ListedModel, type ModelInfo, type ProviderCapabilities, type ProviderStreamRequest, type ResponsesErrorDetail, type ResponsesErrorExplanation, type ThinkingRule } from '@onething/backend-next/extension'

export const CHATGPT_PROVIDER_ID = 'chatgpt'
export const CHATGPT_API_BASE_URL = 'https://api.openai.com/v1'
export const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage'
export const CHATGPT_TOOL_NAMESPACE = 'onething'
export const CHATGPT_UNSUPPORTED_REQUEST_FIELDS: readonly string[] = [
  'background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation', 'multi_agent', 'prompt',
  'prompt_cache_retention', 'safety_identifier', 'temperature', 'top_logprobs', 'top_p', 'truncation', 'user', 'previous_response_id',
]
export const CHATGPT_NOT_FOR_CHAT: readonly RegExp[] = [
  /embedding/i, /moderation/i, /whisper/i, /tts/i, /transcribe/i, /audio/i, /realtime/i, /dall-e/i, /image/i, /sora/i,
  /search/i, /computer-use/i, /^(babbage|davinci)/i, /-instruct\b/i,
]
const TOOL_NAMESPACE_DESCRIPTION = 'onething 在用户这台机器上提供的全部工具'

export class ChatGPTPlanProvider extends OpenAIResponsesProvider {
  readonly id = CHATGPT_PROVIDER_ID
  override readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly notForChat = CHATGPT_NOT_FOR_CHAT
  override readonly thinkingRules = CHATGPT_THINKING_RULES
  override readonly modelsDevProvider = 'openai'
  override readonly billing = 'plan'

  constructor(access: ApiKeySource, fetchImpl?: typeof fetch) {
    super({ baseUrl: CHATGPT_API_BASE_URL, apiKey: access, maxRetries: 0, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return CHATGPT_MODELS
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const listed = super.listedModelOf(raw)
    return listed === null ? null : { ...listed, pricePerMillionTokens: PLAN_USAGE }
  }

  protected override requestBody(request: ProviderStreamRequest): Record<string, unknown> {
    const body = super.requestBody(request)
    if (request.tools.length > 0) body.tools = [{ type: 'namespace', name: CHATGPT_TOOL_NAMESPACE, description: TOOL_NAMESPACE_DESCRIPTION, tools: body.tools }]
    for (const field of CHATGPT_UNSUPPORTED_REQUEST_FIELDS) delete body[field]
    body.store = false
    body.stream = true
    return body
  }

  protected override encodeMessage(message: ModelMessage): unknown[] {
    return super.encodeMessage(message).map((item) => (isFunctionCall(item) ? { ...item, namespace: CHATGPT_TOOL_NAMESPACE } : item))
  }

  protected override explainError(error: ResponsesErrorDetail): ResponsesErrorExplanation | null {
    const explained = planError(error)
    return explained === null ? null : { message: `${error.code}:${explained.sentence}`, status: explained.status }
  }
}

function isFunctionCall(item: unknown): item is Record<string, unknown> {
  return typeof item === 'object' && item !== null && 'type' in item && item.type === 'function_call'
}

function planError(error: ResponsesErrorDetail): { readonly sentence: string; readonly status: number } | null {
  switch (error.code) {
    case 'subscription_sharing_usage_limit_exceeded':
      return { sentence: `ChatGPT 订阅额度用完了(也可能是这个应用的单独上限),到 ${CHATGPT_USAGE_URL} 查看`, status: 429 }
    case 'subscription_sharing_user_not_eligible':
      return { sentence: '这个账号或工作区用不了 ChatGPT 订阅额度', status: 403 }
    case 'subscription_sharing_usage_unavailable':
      return { sentence: 'ChatGPT 订阅额度暂时查不到,稍后重试', status: 503 }
    case 'subscription_sharing_user_unavailable':
      return { sentence: 'ChatGPT 账号或工作区的信息暂时取不到,稍后重试', status: 503 }
    case 'subscription_sharing_unsupported_capability':
      return { sentence: `请求里有 ChatGPT 订阅额度不支持的东西:${error.param ?? '服务端没说是哪一项'};原样重发也不会过`, status: 400 }
    default:
      return null
  }
}

const TO_HIGH: ModelThinking = { levels: ['low', 'medium', 'high'], default: 'medium' }
const MINIMAL_TO_HIGH: ModelThinking = { levels: ['minimal', 'low', 'medium', 'high'], default: 'medium' }
const TO_XHIGH: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh'], default: 'medium' }
const TO_MAX: ModelThinking = { levels: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' }
const OFF_TO_HIGH_DEFAULT_OFF: ModelThinking = { levels: ['off', 'low', 'medium', 'high'], default: 'off' }
const OFF_TO_XHIGH_DEFAULT_OFF: ModelThinking = { levels: ['off', 'low', 'medium', 'high', 'xhigh'], default: 'off' }
const OFF_TO_XHIGH: ModelThinking = { levels: ['off', 'low', 'medium', 'high', 'xhigh'], default: 'medium' }
const OFF_TO_MAX: ModelThinking = { levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' }
const READS_IMAGES_AND_FILES = { image: true, document: true } as const
const PLAN_USAGE = { input: 0, output: 0 } as const

const CHATGPT_MODELS: readonly ModelInfo[] = [
  { id: 'gpt-6.1-sol', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: PLAN_USAGE, thinking: TO_MAX, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-6-astra', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: PLAN_USAGE, thinking: TO_MAX, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-6-sol', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: PLAN_USAGE, thinking: OFF_TO_MAX, inputs: READS_IMAGES_AND_FILES },
  { id: 'gpt-6-luna', contextWindow: 1_050_000, maxOutputTokens: 128_000, pricePerMillionTokens: PLAN_USAGE, thinking: OFF_TO_MAX, inputs: READS_IMAGES_AND_FILES },
]

export const CHATGPT_THINKING_RULES: readonly ThinkingRule[] = [
  { id: /-chat(-latest)?$|-instant\b|^gpt-[34]|^chatgpt-/, thinking: NO_THINKING },
  { id: /^gpt-6-(sol|luna)$/, thinking: OFF_TO_MAX },
  { id: /^gpt-5\.([2-9]|\d{2,})-codex/, thinking: TO_XHIGH },
  { id: /codex|^o\d/, thinking: TO_HIGH },
  { id: /^gpt-5(-|$)/, thinking: MINIMAL_TO_HIGH },
  { id: /^gpt-([6-9]|\d{2,})/, thinking: TO_MAX },
  { id: /^gpt-5\.1(?!\d)/, thinking: OFF_TO_HIGH_DEFAULT_OFF },
  { id: /^gpt-5\.[2-4](?!\d)/, thinking: OFF_TO_XHIGH_DEFAULT_OFF },
  { id: /^gpt-5\.5(?!\d)/, thinking: OFF_TO_XHIGH },
  { id: /^gpt-5\.\d+/, thinking: OFF_TO_MAX },
]
