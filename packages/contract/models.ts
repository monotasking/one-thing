import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { THINKING_LEVELS } from './stages.js'

export const thinkingLevelSchema = z.enum(THINKING_LEVELS)

export const PROVIDER_BILLINGS = ['metered', 'plan', 'unpriced'] as const

export const providerCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  family: z.string(),
  balance: z.boolean(),
  billing: z.enum(PROVIDER_BILLINGS).describe('单价写 0 是什么意思:metered 按量付费,0 就是免费;plan 包在订阅或套餐里;unpriced 单价是用户自己填的,没填也是 0,不能当免费'),
  settings: z.string().nullable(),
  capabilities: z.object({ tools: z.boolean(), reasoning: z.boolean(), imageOutput: z.boolean() }),
  enabled: z.boolean(),
})

export const tokenPriceSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cacheRead: z.number().nonnegative().optional(),
  cacheWrite: z.number().nonnegative().optional(),
})

export const modelPriceSchema = tokenPriceSchema.extend({
  longContext: z.array(tokenPriceSchema.extend({ aboveInputTokens: z.number().positive() })).readonly().optional(),
})

export type TokenPrice = Readonly<z.infer<typeof tokenPriceSchema>>
export type ModelPrice = Readonly<z.infer<typeof modelPriceSchema>>

export const modelCardSchema = z.object({
  providerId: z.string(),
  id: z.string(),
  contextWindow: z.number(),
  maxOutputTokens: z.number(),
  pricePerMillionTokens: modelPriceSchema,
  tokenizer: z.string().nullable(),
  thinking: z.object({ levels: z.array(thinkingLevelSchema), default: thinkingLevelSchema, configured: thinkingLevelSchema.nullable() }),
  inputs: z.object({ image: z.boolean(), document: z.boolean() }),
  tools: z.boolean(),
  imageOutput: z.boolean(),
  source: z.literal('builtin'),
  estimated: z.array(z.enum(['contextWindow', 'maxOutputTokens', 'price'])),
})

export type ProviderCard = z.infer<typeof providerCardSchema>
export type ModelCard = z.infer<typeof modelCardSchema>

export const modelsContract = defineContract('models', '模型目录:每个空间里登记着的服务商与它们自带的模型元数据(上下文窗口、输出上限、单价、token 计数方法、收不收图片与 PDF、思考分层)。目录是数据不是设置:一家的模型就是那个服务商实例此刻交出的那一份 —— 扩展写死的资料表,或者装了 model-list 扩展时从厂商那边现拉、与资料表合并过的那一份(卡片的 estimated 列出哪几格是厂商没说、资料表里也没有、用稳妥缺省值顶着的);用户对模型的决定是设置里的稀疏表,与目录的合并只在 list 里做 —— 今天只有一张:每个模型用哪一档思考(设置 models 一节的 thinking:服务商 → 模型 → 档),经 setThinking 改;这一节按空间分,每个空间一张表,入参 spaceId 不给是 default。', {
  commands: {
    setThinking: {
      description: '设这个模型用哪一档思考:只收它在 thinking.levels 里声明过的档(THINKING_LEVEL_NOT_DECLARED),目录里没有这个模型答 MODEL_NOT_FOUND;level 传 null 删掉这一行、回到模型自带的缺省档。改的是 spaceId 那个空间的表(不给是 default,给了必须是清单里没在删的空间),这个空间里用这个模型的会话与线程从下一轮起都用这一档(会话换了模型就跟新模型那一行走),别的空间不变,没有按会话的覆盖;改了发 settings.changed(id models,带 spaceId)。答改完的模型卡',
      input: z.object({ providerId: z.string().min(1), modelId: z.string().min(1), level: thinkingLevelSchema.nullable(), spaceId: z.string().min(1).optional() }),
      output: modelCardSchema,
    },
  },
  queries: {
    list: {
      description: '列出 spaceId 那个空间(不给是 default)里登记着的服务商与模型:服务商按空间各登记一份,端点、档位这类按空间的设置不同,列出来的就不同;这个空间里没有钥匙或没登录的服务商照样列出来(发请求时才答没有钥匙)。给 providerId 只列那一家;缺省不列这个空间里停用了的服务商(停用记在哪由登记了服务商选项的扩展说,今天是 provider-options),给 includeDisabled 连它们一起列(设置页用)。每张服务商卡带 enabled(这个空间里启用着没有:停用了的不进缺省列表,用它的请求一律拒,轮收场成 failed,错误名 ProviderDisabledError)、name(给人看的名字:登记它的扩展的名字,自配端点是端点的名字)、family(在界面上归哪一家:同一个 family 的几家是同一个服务商的几种接法,比如按 API 钥匙计费与用订阅登录;登记它的扩展清单里声明,没声明就是它自己的 id)、balance(这家登记了查余额,credentials.balance 查得了它的钥匙)与 settings(这家的设置在哪一节:登记它的扩展有设置节时是那一节的 id,否则 null)。每张模型卡的 pricePerMillionTokens 是每百万 token 的美元价:input 与 output 必有,cacheRead / cacheWrite 是缓存命中与写入价(没有就是按 input 收),longContext 是输入超过 aboveInputTokens 时整笔请求换用的那一档。thinking 带声明的档位 levels(厂商自己的档名,原样发出去;off 是关,只有开关没有强度的模型是 on)、不发参数时的缺省档 default 与设置里给它配的档 configured(spaceId 那个空间的表里给它配的档,不给是 default;没配是 null,也就是用缺省档;配的档这个模型没声明时答最近的那一档)',
      input: z.object({ providerId: z.string().min(1).optional(), spaceId: z.string().min(1).optional(), includeDisabled: z.boolean().optional() }),
      output: z.object({ providers: z.array(providerCardSchema), models: z.array(modelCardSchema) }),
    },
  },
  signals: {},
  errors: {
    MODEL_NOT_FOUND: '模型目录(models.list)里没有这个服务商的这个模型',
    THINKING_LEVEL_NOT_DECLARED: '这个模型没有声明这一档思考(看模型卡的 thinking.levels)',
    SPACE_NOT_FOUND: '空间清单里没有这个空间(spaces.list)',
    SPACE_DELETING: '这个空间正在删,它的思考档位表不能读写',
  },
})

export type ModelsContract = typeof modelsContract
