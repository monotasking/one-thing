import { modelsContract, type ModelCard, type ProviderCard } from '@onething/contract/models'
import {
  toolCallContract,
  type ToolCallConsumer,
  type ToolCallSettingsFact,
  type ToolCallThinkingChoice,
} from '@onething/contract/tool-call'
import type { ThinkingLevel } from '@onething/contract/stages'
import { nextApi } from './next-connection'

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
