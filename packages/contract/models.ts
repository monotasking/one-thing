import { z } from 'zod'
import { defineContract } from './contract-define.js'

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
  thinking: z.object({ levels: z.array(z.enum(['off', 'low', 'medium', 'high'])), default: z.enum(['off', 'low', 'medium', 'high']) }),
  inputs: z.object({ image: z.boolean(), document: z.boolean() }),
  source: z.literal('builtin'),
})

export type ProviderCard = z.infer<typeof providerCardSchema>
export type ModelCard = z.infer<typeof modelCardSchema>

export const modelsContract = defineContract('models', '模型目录:登记着的服务商与它们自带的模型元数据(上下文窗口、输出上限、单价、token 计数方法、收不收图片与 PDF)。目录是数据不是设置;用户对模型的决定(开关、缺省、自定义模型)将来是设置里的稀疏表,与目录的合并只在这一条查询里做。', {
  commands: {},
  queries: {
    list: {
      description: '列出服务商与模型;给 providerId 只列那一家',
      input: z.object({ providerId: z.string().min(1).optional() }),
      output: z.object({ providers: z.array(providerCardSchema), models: z.array(modelCardSchema) }),
    },
  },
  signals: {},
  errors: {},
})

export type ModelsContract = typeof modelsContract
