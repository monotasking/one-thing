import { z } from 'zod'
import { compatibleThinkingWireSchema, type CompatibleThinkingWire } from '@onething/contract/openai-compatible'
import type { ModelThinking } from '@onething/contract/stages'
import { NO_THINKING, type ModelInfo } from '@onething/backend-next/extension'

export const OPENAI_COMPATIBLE_SETTINGS_VERSION = 1

export const ENDPOINT_ID_PATTERN = /^[a-z][a-z0-9-]*$/

const thinkingLevelSchema = z.enum(['off', 'low', 'medium', 'high'])

const modelEntrySchema = z.object({
  id: z.string(),
  contextWindow: z.number(),
  maxOutputTokens: z.number(),
  pricePerMillionTokens: z.object({ input: z.number(), output: z.number() }).optional(),
  thinking: z.object({ levels: z.array(thinkingLevelSchema), default: thinkingLevelSchema }).optional(),
  inputs: z.object({ image: z.boolean(), document: z.boolean() }).optional(),
})

const endpointEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  baseUrl: z.string(),
  apiKeyEnv: z.string().min(1).optional(),
  thinkingWire: compatibleThinkingWireSchema.default('none'),
  models: z.array(modelEntrySchema).default([]),
})

export const openaiCompatibleSettingsSchema = z.object({
  endpoints: z.array(endpointEntrySchema).default([]),
})

export type EndpointEntry = z.infer<typeof endpointEntrySchema>

export interface OpenaiCompatibleSettings extends Record<string, unknown> {
  readonly endpoints: readonly EndpointEntry[]
}

const validModelSchema = z.object({
  id: z.string().min(1, '模型 id 不能是空串'),
  contextWindow: z.number().int().positive('上下文窗口要是正整数'),
  maxOutputTokens: z.number().int().positive('输出上限要是正整数'),
  pricePerMillionTokens: z.object({ input: z.number().nonnegative('单价不能是负数'), output: z.number().nonnegative('单价不能是负数') }).optional(),
  thinking: z.object({ levels: z.array(thinkingLevelSchema).min(1, '思考档位至少一档'), default: thinkingLevelSchema })
    .refine((thinking) => thinking.levels.includes(thinking.default), '缺省思考档位不在 levels 里')
    .optional(),
})

const validEndpointSchema = z.object({
  id: z.string().regex(ENDPOINT_ID_PATTERN, '只许小写字母开头,后面是小写字母、数字或连字符'),
  baseUrl: z.url({ protocol: /^https?$/, error: '要是 http 或 https 网址' }),
  models: z.array(validModelSchema),
})

export interface CompatibleEndpoint {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly apiKeyEnv: string | null
  readonly thinkingWire: EndpointEntry['thinkingWire']
  readonly models: readonly ModelInfo[]
}

export interface EndpointPlan {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly thinkingWire: CompatibleThinkingWire
  readonly modelIds: readonly string[]
  readonly signature: string
  readonly endpoint: CompatibleEndpoint | null
  readonly problems: readonly string[]
}

const FREE: ModelInfo['pricePerMillionTokens'] = { input: 0, output: 0 }
const TEXT_ONLY: ModelInfo['inputs'] = { image: false, document: false }

const SWITCH: ModelThinking = { levels: ['off', 'high'], default: 'high' }

export const WIRE_THINKING: Readonly<Record<CompatibleThinkingWire, ModelThinking | null>> = {
  none: null,
  reasoning_effort: { levels: ['off', 'low', 'medium', 'high'], default: 'medium' },
  enable_thinking: SWITCH,
  thinking_type: SWITCH,
  chat_template_kwargs: SWITCH,
}

function modelInfoOf(entry: EndpointEntry['models'][number], wire: CompatibleThinkingWire): ModelInfo {
  return {
    id: entry.id,
    contextWindow: entry.contextWindow,
    maxOutputTokens: entry.maxOutputTokens,
    pricePerMillionTokens: entry.pricePerMillionTokens ?? FREE,
    thinking: entry.thinking ?? WIRE_THINKING[wire] ?? NO_THINKING,
    inputs: entry.inputs ?? TEXT_ONLY,
  }
}

function ruleProblems(entry: EndpointEntry): string[] {
  const checked = validEndpointSchema.safeParse(entry)
  if (checked.success) return []
  return checked.error.issues.map((issue) => `${issue.path.join('.')}:${issue.message}`)
}

function duplicateModelIds(entry: EndpointEntry): string[] {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const model of entry.models) {
    if (seen.has(model.id)) repeated.add(model.id)
    seen.add(model.id)
  }
  return [...repeated].map((id) => `模型 id ${id} 重复`)
}

export function planEndpoints(entries: readonly EndpointEntry[]): EndpointPlan[] {
  const seen = new Set<string>()
  return entries.map((entry) => {
    const problems = [...ruleProblems(entry), ...duplicateModelIds(entry)]
    if (seen.has(entry.id)) problems.push(`id ${entry.id} 与前面一条重复`)
    seen.add(entry.id)
    const endpoint: CompatibleEndpoint | null = problems.length > 0 ? null : {
      id: entry.id,
      name: entry.name,
      baseUrl: entry.baseUrl,
      apiKeyEnv: entry.apiKeyEnv ?? null,
      thinkingWire: entry.thinkingWire,
      models: entry.models.map((model) => modelInfoOf(model, entry.thinkingWire)),
    }
    return { id: entry.id, name: entry.name, baseUrl: entry.baseUrl, thinkingWire: entry.thinkingWire, modelIds: entry.models.map((model) => model.id), signature: JSON.stringify(entry), endpoint, problems }
  })
}
