import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'
import type { ExtensionSettingsSpec } from '@onething/contract/extension-manifest'
import { THINKING_LEVELS, type ThinkingLevel } from '@onething/contract/stages'
import type { Logger } from '@onething/backend-next/logging'
import { nearestThinkingLevel, type ModelInfo, type Provider } from '@onething/backend-next/provider'
import type { ProviderRegistry } from './provider-call-registry.js'

export const MODEL_SETTINGS_ID = 'models'

export const MODEL_SETTINGS: ExtensionSettingsSpec = {
  version: 1,
  scope: 'space',
  schema: z.object({
    thinking: z.record(z.string().min(1), z.record(z.string().min(1), z.string())).default({}),
  }),
}

export type ThinkingTable = Readonly<Record<string, Readonly<Record<string, string>>>>

export interface ModelSettings extends Record<string, unknown> {
  readonly thinking: ThinkingTable
}

export interface ModelSettingsAccess {
  get(spaceId: string): ModelSettings | null
  patch(spaceId: string, patch: Partial<ModelSettings>): Promise<unknown>
}

export interface ModelThinkingOptions {
  readonly providers: ProviderRegistry
  readonly settings: ModelSettingsAccess
  readonly log: Logger
}

export class ModelThinking {
  private readonly warned = new Set<string>()
  private writing: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: ModelThinkingOptions) {}

  levelFor(spaceId: string, providerId: string, modelId: string): ThinkingLevel | null {
    const stored = entryOf(entryOf(this.options.settings.get(spaceId)?.thinking ?? {}, providerId) ?? {}, modelId)
    if (stored === undefined) return null
    const declared = this.options.providers.info(spaceId, providerId, modelId)?.thinking.levels ?? []
    const wanted = THINKING_LEVELS.find((candidate) => candidate === stored)
    if (wanted !== undefined && declared.length > 1) return nearestThinkingLevel(declared, wanted)
    if (wanted !== undefined && declared.includes(wanted)) return wanted
    const key = JSON.stringify([spaceId, providerId, modelId, stored])
    if (!this.warned.has(key)) {
      this.warned.add(key)
      this.options.log.warn('thinking level in settings is not declared by the model, using its default', { spaceId, providerId, modelId, level: stored, declared })
    }
    return null
  }

  async set(spaceId: string, providerId: string, modelId: string, level: ThinkingLevel | null): Promise<{ provider: Provider; model: ModelInfo }> {
    const provider = this.options.providers.lookup(spaceId, providerId)
    const model = provider?.model(modelId) ?? null
    if (provider === null || model === null) throw new ContractError('MODEL_NOT_FOUND', `空间 ${spaceId} 的模型目录里没有 ${providerId}/${modelId}`)
    if (level !== null && !model.thinking.levels.includes(level)) {
      throw new ContractError('THINKING_LEVEL_NOT_DECLARED', `${providerId}/${modelId} 没有声明思考档 ${level},它声明的是 ${model.thinking.levels.join('、')}`, { levels: model.thinking.levels })
    }
    const write = this.writing.then(async () => {
      const table = this.options.settings.get(spaceId)?.thinking ?? {}
      const others = without(entryOf(table, providerId) ?? {}, modelId)
      const row = level === null ? others : { ...others, [modelId]: level }
      await this.options.settings.patch(spaceId, { thinking: Object.keys(row).length === 0 ? without(table, providerId) : { ...table, [providerId]: row } })
      return { provider, model }
    })
    this.writing = write.catch(() => undefined)
    return write
  }
}

function entryOf<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))
}
