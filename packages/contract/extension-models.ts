import { z } from 'zod'
import { EXTENSION_ID_PATTERN } from './extension-manifest.js'
import { modelPriceSchema, thinkingLevelSchema } from './models.js'
import type { ModelMessage, ModelThinking, RequestParams, ToolSpec } from './stages.js'

export const PROVIDER_FORMATS = ['openai-chat', 'openai-responses', 'anthropic-messages', 'gemini-generate-content'] as const

const count = z.number().int().nonnegative()

const usageSchema = z.strictObject({
  inputTokens: count,
  outputTokens: count,
  cachedInputTokens: count.optional(),
  cacheWriteInputTokens: count.optional(),
  reasoningTokens: count.optional(),
})

export const modelEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string() }),
  z.strictObject({ type: z.literal('thinking'), text: z.string() }),
  z.strictObject({ type: z.literal('toolCall'), id: z.string().min(1), name: z.string().min(1), args: z.record(z.string(), z.unknown()) }),
  z.strictObject({ type: z.literal('toolRan'), name: z.string().min(1), args: z.record(z.string(), z.unknown()).default({}), result: z.string(), ok: z.boolean().default(true) }),
  z.strictObject({ type: z.literal('end'), finish: z.enum(['stop', 'tool_calls', 'length', 'error']), usage: usageSchema.default({ inputTokens: 0, outputTokens: 0 }) }),
])

export type ModelEvent = z.output<typeof modelEventSchema>
export type ModelEventGiven = z.input<typeof modelEventSchema>

export const offeredModelSchema = z.strictObject({
  id: z.string().min(1),
  contextWindow: z.number().int().positive().optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  price: modelPriceSchema.optional(),
  thinking: z.strictObject({ levels: z.array(thinkingLevelSchema).min(1), default: thinkingLevelSchema })
    .refine((thinking) => thinking.levels.includes(thinking.default), 'default 不在 levels 里').optional(),
  images: z.boolean().optional(),
  documents: z.boolean().optional(),
  tools: z.boolean().optional(),
})

const providerIdentity = {
  id: z.string().regex(EXTENSION_ID_PATTERN, '只许小写字母开头,后面是小写字母、数字或连字符'),
  name: z.string().min(1),
  needsKey: z.boolean().default(true),
}

export const providedProviderSchema = z.strictObject({ ...providerIdentity, models: z.array(offeredModelSchema).min(1, '要写出有哪些模型') })

export type ProvidedProvider = z.output<typeof providedProviderSchema>
export interface OfferedModelGiven extends z.input<typeof offeredModelSchema> {}

export interface ProvidedProviderGiven extends Omit<z.input<typeof providedProviderSchema>, 'models'> {
  models: OfferedModelGiven[]
}

export const offeredProviderSchema = z.strictObject({
  ...providerIdentity,
  models: z.array(offeredModelSchema).default([]),
  baseUrl: z.url({ protocol: /^https?$/, error: '要是 http 或 https 网址' }).optional(),
  format: z.enum(PROVIDER_FORMATS).optional(),
  headers: z.record(z.string(), z.string()).optional(),
})
  .refine((provider) => (provider.baseUrl === undefined) === (provider.format === undefined), 'baseUrl 和 format 要一起给')
  .refine((provider) => provider.baseUrl !== undefined || provider.models.length > 0, '自己收发的服务商要在 models 里写出有哪些模型')
  .refine((provider) => provider.headers === undefined || provider.format === 'openai-chat' || provider.format === 'openai-responses', 'headers 只有 openai-chat 和 openai-responses 格式能给')

export type OfferedProvider = z.output<typeof offeredProviderSchema>
export interface OfferedProviderGiven extends Omit<z.input<typeof offeredProviderSchema>, 'models'> {
  models?: OfferedModelGiven[]
}
export type OfferedModel = z.output<typeof offeredModelSchema>

export interface ModelRequestOnWire {
  readonly modelId: string
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly tools: readonly ToolSpec[]
  readonly params: RequestParams
  readonly apiKey: string
  readonly sessionId: string | null
  readonly branchId: string | null
  readonly purpose: string
}

export type OfferedTool = Omit<ToolSpec, 'origin'>

export interface UsableModelOnWire {
  readonly providerId: string
  readonly providerName: string
  readonly modelId: string
  readonly contextWindow: number
  readonly maxOutputTokens: number
  readonly thinking: ModelThinking
  readonly images: boolean
  readonly documents: boolean
  readonly tools: boolean
}
