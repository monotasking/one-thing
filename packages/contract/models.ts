import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const thinkingLevelSchema = z.enum(['off', 'low', 'medium', 'high'])

export const providerCardSchema = z.object({
  id: z.string(),
  capabilities: z.object({ tools: z.boolean(), reasoning: z.boolean(), imageOutput: z.boolean() }),
})

export const modelCardSchema = z.object({
  providerId: z.string(),
  id: z.string(),
  contextWindow: z.number(),
  maxOutputTokens: z.number(),
  pricePerMillionTokens: z.object({ input: z.number(), output: z.number() }),
  tokenizer: z.string().nullable(),
  thinking: z.object({ levels: z.array(thinkingLevelSchema), default: thinkingLevelSchema, configured: thinkingLevelSchema.nullable() }),
  inputs: z.object({ image: z.boolean(), document: z.boolean() }),
  source: z.literal('builtin'),
})

export type ProviderCard = z.infer<typeof providerCardSchema>
export type ModelCard = z.infer<typeof modelCardSchema>

export const modelsContract = defineContract('models', '模型目录:登记着的服务商与它们自带的模型元数据(上下文窗口、输出上限、单价、token 计数方法、收不收图片与 PDF、思考分层)。目录是数据不是设置;用户对模型的决定是设置里的稀疏表,与目录的合并只在 list 里做 —— 今天只有一张:每个模型用哪一档思考(设置 models 一节的 thinking:服务商 → 模型 → 档),经 setThinking 改。', {
  commands: {
    setThinking: {
      description: '设这个模型用哪一档思考:只收它在 thinking.levels 里声明过的档(THINKING_LEVEL_NOT_DECLARED),目录里没有这个模型答 MODEL_NOT_FOUND;level 传 null 删掉这一行、回到模型自带的缺省档。用这个模型的会话与线程从下一轮起都用这一档(会话换了模型就跟新模型那一行走),没有按会话的覆盖;改了发 settings.changed(id models)。答改完的模型卡',
      input: z.object({ providerId: z.string().min(1), modelId: z.string().min(1), level: thinkingLevelSchema.nullable() }),
      output: modelCardSchema,
    },
  },
  queries: {
    list: {
      description: '列出服务商与模型;给 providerId 只列那一家。每张模型卡的 thinking 带声明的档位 levels、不发参数时的缺省档 default 与设置里给它配的档 configured(没配或配的档这个模型没声明时是 null,也就是用缺省档)',
      input: z.object({ providerId: z.string().min(1).optional() }),
      output: z.object({ providers: z.array(providerCardSchema), models: z.array(modelCardSchema) }),
    },
  },
  signals: {},
  errors: {
    MODEL_NOT_FOUND: '模型目录(models.list)里没有这个服务商的这个模型',
    THINKING_LEVEL_NOT_DECLARED: '这个模型没有声明这一档思考(看模型卡的 thinking.levels)',
  },
})

export type ModelsContract = typeof modelsContract
