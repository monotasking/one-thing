import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { thinkingLevelSchema } from './models.js'
import { THINKING_LEVELS } from './stages.js'

/**
 * 工具调用模型:辅助模型调用(标题、工具前审查这类走 `api.models.complete` 的旁路请求)
 * 的集中配置。
 *
 *  · 总的 provider / model / 思考是所有消费者的缺省;
 *  · 每个消费者(用了这只扩展的插件,调用时自报 id 与名字)可以单独覆盖,留空 /
 *    `inherit` = 跟总的;
 *  · 消费者必须登记过才会出现在这里 —— 登记发生在它激活时与第一次调用时。
 *
 * provider / model 取的是**当前空间真实登记着的那一份**(models.list),思考档取的是
 * 模型自己声明过的档(模型卡的 `thinking.levels`),所以这里不写死任何一家。
 */
export const toolCallThinkingChoiceSchema = z.enum(['inherit', ...THINKING_LEVELS])
export type ToolCallThinkingChoice = z.infer<typeof toolCallThinkingChoiceSchema>

export const toolCallConsumerOverrideSchema = z.object({
  providerId: z.string(),
  modelId: z.string(),
  thinking: toolCallThinkingChoiceSchema,
})
export type ToolCallConsumerOverride = z.infer<typeof toolCallConsumerOverrideSchema>

export const toolCallSettingsFactSchema = z.object({
  enabled: z.boolean(),
  providerId: z.string(),
  modelId: z.string(),
  thinking: thinkingLevelSchema,
})
export type ToolCallSettingsFact = z.infer<typeof toolCallSettingsFactSchema>

export const toolCallConsumerSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().nullable(),
  override: toolCallConsumerOverrideSchema,
  effective: z.object({
    providerId: z.string(),
    modelId: z.string(),
    thinking: thinkingLevelSchema,
    source: z.enum(['consumer', 'default', 'session']),
  }),
})
export type ToolCallConsumer = z.infer<typeof toolCallConsumerSchema>

export const toolCallContract = defineContract('toolCall', '工具调用模型:辅助模型调用(标题、工具前审查这类)的集中配置。总的服务商 / 模型 / 思考是缺省;每个用了它的消费者(插件调用时自报 id 与名字)可以单独覆盖,留空或 inherit = 跟总的;两个都留空 = 跟当前会话的模型,思考档仍按这里的设置对会话模型生效。服务商与模型来自 models.list(当前空间真实登记着的那一份),思考档来自模型卡自己声明的 levels。', {
  commands: {
    setDefaults: {
      description: '改总配置:enabled、provider / model、思考档。按空间的节改的是 spaceId 那个空间的(不给是 default);改完所有没单独覆盖的消费者立刻用这一组。',
      input: z.object({
        spaceId: z.string().min(1).optional(),
        enabled: z.boolean(),
        providerId: z.string(),
        modelId: z.string(),
        thinking: thinkingLevelSchema,
      }),
      output: toolCallSettingsFactSchema,
    },
    setConsumer: {
      description: '改一个消费者的覆盖:provider / model 留空、thinking 选 inherit = 删掉覆盖、回到总的。消费者必须已经登记过(它激活或调用过工具调用模型),否则答 TOOL_CALL_CONSUMER_NOT_FOUND。',
      input: z.object({
        spaceId: z.string().min(1).optional(),
        consumerId: z.string().min(1),
        providerId: z.string(),
        modelId: z.string(),
        thinking: toolCallThinkingChoiceSchema,
      }),
      output: toolCallConsumerSchema,
    },
  },
  queries: {
    list: {
      description: '这个空间(不给是 default)的工具调用配置:总的 enabled / provider / model / thinking,以及登记过的消费者(谁用了它、各自覆盖与生效的那一组);生效值里 source=consumer 表示消费者自己覆盖过,default 表示跟总的,session 表示服务商 / 模型留空、跟会话模型(思考档仍是这里那一个)。',
      input: z.object({ spaceId: z.string().min(1).optional() }),
      output: z.object({
        settings: toolCallSettingsFactSchema,
        consumers: z.array(toolCallConsumerSchema),
      }),
    },
  },
  signals: {},
  errors: {
    TOOL_CALL_CONSUMER_NOT_FOUND: '没有这个消费者:它没有登记过工具调用模型(还没激活或还没调用过)',
  },
})

export type ToolCallContract = typeof toolCallContract
