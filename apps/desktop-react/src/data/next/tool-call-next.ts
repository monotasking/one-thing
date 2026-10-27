import { modelsContract, type ModelCard, type ProviderCard } from '@onething/contract/models'
import {
  toolCallContract,
  type ToolCallConsumer,
  type ToolCallSettingsFact,
  type ToolCallThinkingChoice,
} from '@onething/contract/tool-call'
import type { ThinkingLevel } from '@onething/contract/stages'
import { nextApi } from './next-connection'

/**
 * 「工具调用模型」设置面的数据层(旧壳里唯一准引新世界契约的地方:`data/next/**`)。
 *
 * 取数两条:当前空间真实登记着的服务商与模型(`models.list`,含停用的,面板上标出来)+
 * 工具调用模型自己的配置与消费者(`toolCall.list`)。写两条:总配置、单个消费者的覆盖。
 * UI 只认这里的形状,不直接 import 契约。
 */
export type { ModelCard, ProviderCard, ThinkingLevel, ToolCallConsumer, ToolCallSettingsFact, ToolCallThinkingChoice }

export interface ToolCallFacts {
  readonly settings: ToolCallSettingsFact
  readonly consumers: ToolCallConsumer[]
  readonly providers: ProviderCard[]
  readonly models: ModelCard[]
}

export async function loadToolCallFacts(spaceId: string): Promise<ToolCallFacts> {
  const [modelsClient, toolCallClient] = await Promise.all([nextApi(modelsContract), nextApi(toolCallContract)])
  const [catalog, config] = await Promise.all([
    // 只列这个空间里**启用着**的服务商与它们的模型;停用的不出现。
    modelsClient.queries.list({ spaceId }),
    toolCallClient.queries.list({ spaceId }),
  ])
  const providers = catalog.providers.filter((provider) => provider.enabled)
  const enabled = new Set(providers.map((provider) => provider.id))
  return {
    ...config,
    providers,
    models: catalog.models.filter((model) => enabled.has(model.providerId)),
  }
}

export async function saveToolCallDefaults(spaceId: string, settings: ToolCallSettingsFact): Promise<ToolCallSettingsFact> {
  const client = await nextApi(toolCallContract)
  return client.commands.setDefaults({ spaceId, ...settings })
}

export async function saveToolCallConsumer(
  spaceId: string,
  consumer: ToolCallConsumer,
  patch: Partial<ToolCallConsumer['override']>,
): Promise<ToolCallConsumer> {
  const client = await nextApi(toolCallContract)
  return client.commands.setConsumer({ spaceId, consumerId: consumer.id, ...consumer.override, ...patch })
}
