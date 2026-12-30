import { z } from 'zod'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { ContractError } from '@onething/contract/contract-define'
import { thinkingLevelSchema } from '@onething/contract/models'
import type { ModelMessage, RequestParams, ThinkingLevel } from '@onething/contract/stages'
import { defineExtension, invalidInput, type Completion } from '@onething/backend-next/extension'
import {
  toolCallContract,
  toolCallThinkingChoiceSchema,
  type ToolCallConsumer as ToolCallConsumerRow,
  type ToolCallConsumerOverride,
  type ToolCallSettingsFact,
  type ToolCallThinkingChoice,
} from '@onething/contract/tool-call'

/**
 * 工具调用模型(旧 `settings.tools.toolCallModel` 的新后端等价物)。
 *
 * 它是**消费者的集中登记处**:任何走 `api.models.complete` 的辅助调用(标题、工具前审查……)
 * 调它时必须在 `consumer` 里报上自己的 id 与名字 —— 这一格是类型上的必填,漏了就没法调。
 * 谁用了它、叫什么,由这里记着(`register` 在消费者激活时登记,第一次调用时再兜一次);
 * provider / model / 思考档也由这里统一决定:
 *
 *  · 总的配置 = 所有消费者的缺省;
 *  · 每个消费者可以在 `consumers.<id>` 里单独覆盖,留空 / inherit = 跟总的;
 *  · 两个都留空 = 跟会话模型,思考档仍按这里那一个作用于会话模型。
 *
 * 它**不**改主对话那一轮用哪个模型(那一轮归会话 / agent / 模型选择器)。
 */
const consumerOverrideSchema = z.object({
  providerId: z.string().default(''),
  modelId: z.string().default(''),
  thinking: toolCallThinkingChoiceSchema.default('inherit'),
})

export const toolCallSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  providerId: z.string().default(''),
  modelId: z.string().default(''),
  thinking: thinkingLevelSchema.default('off'),
  /** 按消费者 id 的覆盖;面板按登记表逐个画,调用方也可以直接写这里。 */
  consumers: z.record(z.string(), consumerOverrideSchema).default({}),
})

export type ToolCallSettings = z.infer<typeof toolCallSettingsSchema>

export interface ToolCallConsumerDescriptor {
  readonly id: string
  readonly label: string
  readonly description?: string
}

export interface ToolCallCompletionRequest {
  /** 必填:用了这只扩展的消费者必须报上自己是谁。 */
  readonly consumer: ToolCallConsumerDescriptor
  readonly sessionId?: string
  readonly spaceId?: string
  readonly purpose: string
  readonly system: string
  readonly messages: readonly ModelMessage[]
  readonly params?: RequestParams
  readonly signal?: AbortSignal
}

export interface ToolCallModelExports extends Record<string, unknown> {
  /** 消费者激活时登记自己;返回退订。第一次不带登记直接调用也认,但面板会晚一步看到它。 */
  register(consumer: ToolCallConsumerDescriptor): () => void
  complete(input: ToolCallCompletionRequest, options?: { readonly signal?: AbortSignal }): Promise<Completion>
  /** 这个空间给某个消费者定下的 provider / model / 思考档(空串 = 跟会话模型)。 */
  effective(spaceId: string, consumerId: string): { readonly providerId: string; readonly modelId: string; readonly thinking: ThinkingLevel }
}

interface EffectiveModel {
  readonly providerId: string
  readonly modelId: string
  readonly thinking: ThinkingLevel
}

const EMPTY_OVERRIDE: ToolCallConsumerOverride = { providerId: '', modelId: '', thinking: 'inherit' }

export function effectiveToolCallModel(settings: ToolCallSettings, consumerId: string): EffectiveModel {
  const override = { ...EMPTY_OVERRIDE, ...(settings.consumers[consumerId] ?? {}) }
  return effectiveFrom(settings, override)
}

function effectiveFrom(settings: ToolCallSettings, override: ToolCallConsumerOverride): EffectiveModel {
  return {
    providerId: override.providerId.trim() || settings.providerId.trim(),
    modelId: override.modelId.trim() || settings.modelId.trim(),
    thinking: override.thinking === 'inherit' ? settings.thinking : override.thinking,
  }
}

function sourceFrom(settings: ToolCallSettings, override: ToolCallConsumerOverride, effective: EffectiveModel): ToolCallConsumerRow['effective']['source'] {
  if (effective.providerId.length === 0 || effective.modelId.length === 0) return 'session'
  return override.providerId.trim() !== '' || override.modelId.trim() !== '' || override.thinking !== 'inherit' ? 'consumer' : 'default'
}

function settingsFact(settings: ToolCallSettings): ToolCallSettingsFact {
  return { enabled: settings.enabled, providerId: settings.providerId, modelId: settings.modelId, thinking: settings.thinking }
}

export const toolCallExtension = defineExtension({
  manifest: {
    id: 'tool-call',
    name: '工具调用模型',
    version: '0.0.0',
    description: '辅助模型调用的集中管理:任何走 api.models.complete 的消费者(标题、工具前审查……)必须在调用里报上自己的 id 与名字,由这里统一决定 provider / model / 思考档。总的配置是所有消费者的缺省;每个消费者可以在本扩展设置里单独覆盖(留空 / inherit = 跟总的),两个都留空 = 跟当前会话的模型。思考:off = 不思考,on 与 minimal 到 max = 开思考(给不给强度看档名);服务商与模型从当前空间真实登记着的那一份里选,思考档从模型自己声明的 levels 里选。配了但在这个空间找不到服务商或模型时退回会话模型(记一行 warn,不挡这次调用),思考档仍按这里那一个作用于会话模型。按空间各配一份。',
    settings: { version: 1, scope: 'space', schema: toolCallSettingsSchema },
  },
  activate(api): ToolCallModelExports {
    const warned = new Set<string>()
    /** 用过 / 登记过这只扩展的消费者;面板按它逐个画。 */
    const consumers = new Map<string, ToolCallConsumerDescriptor>()

    const register = (consumer: ToolCallConsumerDescriptor): (() => void) => {
      const existing = consumers.get(consumer.id)
      if (existing === undefined) api.log.info('tool-call consumer registered', { id: consumer.id, label: consumer.label })
      consumers.set(consumer.id, consumer)
      return () => {
        if (consumers.get(consumer.id) === consumer) consumers.delete(consumer.id)
      }
    }

    const warnOnce = (key: string, message: string, fields: Record<string, unknown>): void => {
      if (warned.has(key)) return
      warned.add(key)
      api.log.warn(message, fields)
    }

    const usable = (spaceId: string, providerId: string, modelId: string): boolean => {
      const provider = api.providers.inSpace(spaceId).find((entry) => entry.provider.id === providerId && entry.enabled)
      if (provider === undefined) {
        warnOnce(`provider:${spaceId}:${providerId}`, 'tool-call provider is not registered in this space; falling back to the session model', { spaceId, providerId })
        return false
      }
      if (api.models.info(providerId, modelId, { spaceId }) === null) {
        warnOnce(`model:${spaceId}:${providerId}:${modelId}`, 'tool-call model is not registered in this space; falling back to the session model', { spaceId, providerId, modelId })
        return false
      }
      return true
    }

    /** 这个空间里此刻真的能用的服务商 / 模型(只认启用着的服务商)。 */
    const registered = (spaceId: string, providerId: string, modelId: string): boolean =>
      providerId.length > 0
      && modelId.length > 0
      && api.providers.inSpace(spaceId).some((entry) => entry.provider.id === providerId && entry.enabled)
      && api.models.info(providerId, modelId, { spaceId }) !== null

    /**
     * 读出来的配置指向已停用 / 不存在的服务商或模型时,直接当成「跟会话模型」:
     * provider / model 两格清空(思考档保留),消费者那里就是「跟默认」。设置文件里那两格
     * 不必等到下一次写才被看见 —— list 先按能用的那一份答,面板上就是 Follow the session model。
     */
    const normalizeSettings = (spaceId: string, settings: ToolCallSettings): ToolCallSettings => {
      const providerId = settings.providerId.trim()
      const modelId = settings.modelId.trim()
      if (!registered(spaceId, providerId, modelId)) return { ...settings, providerId: '', modelId: '' }
      return { ...settings, providerId, modelId }
    }

    const normalizeOverride = (spaceId: string, settings: ToolCallSettings, override: ToolCallConsumerOverride): ToolCallConsumerOverride => {
      const providerId = override.providerId.trim()
      const modelId = override.modelId.trim()
      if (providerId !== '') {
        if (!registered(spaceId, providerId, modelId)) return { providerId: '', modelId: '', thinking: override.thinking }
        return { providerId, modelId, thinking: override.thinking }
      }
      if (modelId !== '') {
        if (!registered(spaceId, settings.providerId, modelId)) return { providerId: '', modelId: '', thinking: override.thinking }
        return { providerId: '', modelId, thinking: override.thinking }
      }
      return { providerId: '', modelId: '', thinking: override.thinking }
    }

    const consumerRow = (settings: ToolCallSettings, consumer: ToolCallConsumerDescriptor, spaceId: string): ToolCallConsumerRow => {
      const override = normalizeOverride(spaceId, settings, { ...EMPTY_OVERRIDE, ...(settings.consumers[consumer.id] ?? {}) })
      const effective = effectiveFrom(settings, override)
      return {
        id: consumer.id,
        label: consumer.label,
        description: consumer.description ?? null,
        override,
        effective: { ...effective, source: sourceFrom(settings, override, effective) },
      }
    }

    const listFor = (spaceId: string): { settings: ToolCallSettingsFact; consumers: ToolCallConsumerRow[] } => {
      const settings = normalizeSettings(spaceId, api.settings.in(spaceId).get<ToolCallSettings>())
      return {
        settings: settingsFact(settings),
        consumers: [...consumers.values()]
          .map((consumer) => consumerRow(settings, consumer, spaceId))
          .sort((a, b) => a.label.localeCompare(b.label)),
      }
    }

    const routes = new Hono()
    routes.post('/api/toolCall/list', zValidator('json', toolCallContract.queries.list.input, invalidInput), (c) => {
      const spaceId = c.req.valid('json').spaceId ?? DEFAULT_SPACE_ID
      return c.json(listFor(spaceId))
    })
    routes.post('/api/toolCall/setDefaults', zValidator('json', toolCallContract.commands.setDefaults.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      const spaceId = input.spaceId ?? DEFAULT_SPACE_ID
      await api.settings.in(spaceId).patch({
        enabled: input.enabled,
        providerId: input.providerId,
        modelId: input.modelId,
        thinking: input.thinking,
      })
      return c.json(settingsFact(normalizeSettings(spaceId, api.settings.in(spaceId).get<ToolCallSettings>())))
    })
    routes.post('/api/toolCall/setConsumer', zValidator('json', toolCallContract.commands.setConsumer.input, invalidInput), async (c) => {
      const input = c.req.valid('json')
      const spaceId = input.spaceId ?? DEFAULT_SPACE_ID
      const descriptor = consumers.get(input.consumerId)
      if (descriptor === undefined) {
        throw new ContractError('TOOL_CALL_CONSUMER_NOT_FOUND', `没有 ${input.consumerId} 这个消费者:它没有登记过工具调用模型`)
      }
      const settings = api.settings.in(spaceId).get<ToolCallSettings>()
      const next = { ...settings.consumers }
      if (input.providerId.trim() === '' && input.modelId.trim() === '' && input.thinking === 'inherit') delete next[input.consumerId]
      else next[input.consumerId] = { providerId: input.providerId, modelId: input.modelId, thinking: input.thinking satisfies ToolCallThinkingChoice }
      await api.settings.in(spaceId).patch({ consumers: next })
      return c.json(consumerRow(normalizeSettings(spaceId, api.settings.in(spaceId).get<ToolCallSettings>()), descriptor, spaceId))
    })
    api.http.mount(routes, [toolCallContract])

    return {
      register,
      effective: (spaceId: string, consumerId: string) => {
        const settings = api.settings.in(spaceId).get<ToolCallSettings>()
        return settings.enabled ? effectiveToolCallModel(settings, consumerId) : { providerId: '', modelId: '', thinking: settings.thinking }
      },
      complete: async (request: ToolCallCompletionRequest, options: { readonly signal?: AbortSignal } = {}): Promise<Completion> => {
        const input = { ...request, signal: request.signal ?? options.signal }
        // 「必须告诉 tool call」:类型上必填,运行期也挡一道,免得 JS 调用方悄悄绕过。
        if (input.consumer === undefined || input.consumer.id.trim().length === 0) {
          throw new Error('工具调用模型:调用方没有告诉自己是哪个插件(consumer.id 为空),拒绝这次辅助模型调用')
        }
        register(input.consumer)

        const spaceId = input.spaceId ?? (input.sessionId === undefined ? undefined : api.sessions.spaceOf(input.sessionId))
        if (spaceId === undefined) return api.models.complete(input)
        const settings = api.settings.in(spaceId).get<ToolCallSettings>()
        if (!settings.enabled) return api.models.complete(input)
        const effective = effectiveToolCallModel(settings, input.consumer.id)
        // 思考档对「跟会话模型」同样生效:provider / model 留空只是不换模型,不是不设思考。
        const params = { ...(input.params ?? {}), thinking: effective.thinking }
        if (effective.providerId.length === 0 || effective.modelId.length === 0) return api.models.complete({ ...input, params })
        if (!usable(spaceId, effective.providerId, effective.modelId)) return api.models.complete({ ...input, params })
        return api.models.complete({
          ...input,
          providerId: effective.providerId,
          modelId: effective.modelId,
          params,
        })
      },
    }
  },
})
