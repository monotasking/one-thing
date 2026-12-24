import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { ContractError } from '@onething/contract/contract-define'
import { thinkingLevelSchema } from '@onething/contract/models'
import type { ModelChoice, ThinkingLevel } from '@onething/contract/stages'
import type { SessionSetting, SettingPlace } from '@onething/backend-next/extension'
import type { ModelInfo } from '@onething/backend-next/provider'
import type { ToolSelection } from '@onething/backend-next/toolkit'

export interface SettingsChange {
  readonly set?: Readonly<Record<string, unknown>>
  readonly clear?: readonly string[]
}

export class SessionSettings {
  private readonly registered = new Map<string, SessionSetting>()

  register<Value>(setting: SessionSetting<Value>): () => void {
    if (this.registered.has(setting.key)) throw new Error(`设置的格子 ${setting.key} 已经登记过了`)
    const entry = setting as SessionSetting
    this.registered.set(setting.key, entry)
    return () => { if (this.registered.get(setting.key) === entry) this.registered.delete(setting.key) }
  }

  list(): readonly SessionSetting[] {
    return [...this.registered.values()]
  }

  keptByFork(own: Readonly<Record<string, unknown>>, given: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const [before, after] = [own.model, given.model] as readonly (ModelChoice | undefined)[]
    const newModel = after !== undefined && (after.providerId !== before?.providerId || after.modelId !== before.modelId)
    return Object.fromEntries(Object.entries(own).filter(([key]) => this.registered.get(key)?.keptByFork === true && !(newModel && key === 'thinking')))
  }

  async checked(set: Readonly<Record<string, unknown>>, place: SettingPlace): Promise<Record<string, unknown>> {
    const accepted: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(set)) accepted[key] = await this.require(key).check(value, place)
    return accepted
  }

  requireClearable(keys: readonly string[], own: Readonly<Record<string, unknown>>): void {
    for (const key of keys) {
      const setting = Object.hasOwn(own, key) ? this.registered.get(key) : this.require(key)
      if (setting?.required === true) throw new ContractError('SETTING_REQUIRED', `${setting.label}(${key})不能清掉,只能换成别的`)
    }
  }

  private require(key: string): SessionSetting {
    const setting = this.registered.get(key)
    if (setting === undefined) throw new ContractError('SETTING_UNKNOWN', `没有 ${key} 这一格设置;现在有:${[...this.registered.keys()].join('、')}`)
    return setting
  }
}

export interface CoreSettingSources {
  info(spaceId: string, providerId: string, modelId: string): ModelInfo | null
  resolveTools(selection: readonly string[]): ToolSelection
}

const modelSchema = z.strictObject({ providerId: z.string().min(1), modelId: z.string().min(1) })
const toolsSchema = z.array(z.string().min(1))

export const THINKING_NAMES: Readonly<Record<ThinkingLevel, string>> = { off: '关', on: '开', minimal: '最少', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大' }

export function registerCoreSettings(settings: SessionSettings, sources: CoreSettingSources): void {
  settings.register<ModelChoice>({
    key: 'model', label: '模型', keptByFork: true,
    check: (value, { identity }) => {
      const model = parsed('model', '模型', modelSchema, value)
      if (sources.info(identity.spaceId, model.providerId, model.modelId) === null) throw new ContractError('MODEL_NOT_FOUND', `空间 ${identity.spaceId} 的模型列表里没有 ${model.providerId}/${model.modelId}`)
      return model
    },
    summary: ({ providerId, modelId }) => `${providerId}/${modelId}`,
  })
  settings.register<ThinkingLevel>({
    key: 'thinking', label: '思考等级', keptByFork: true,
    check: (value, { identity, model }) => {
      const level = parsed('thinking', '思考等级', thinkingLevelSchema, value)
      const levels = model === null ? undefined : sources.info(identity.spaceId, model.providerId, model.modelId)?.thinking.levels
      if (model !== null && levels !== undefined && !levels.includes(level)) {
        throw new ContractError('THINKING_LEVEL_NOT_DECLARED', `${model.providerId}/${model.modelId} 没有声明思考档 ${level},它声明的是 ${levels.join('、')}`, { levels })
      }
      return level
    },
    summary: (level) => THINKING_NAMES[level],
  })
  settings.register<boolean>({
    key: 'yolo', label: '权限',
    check: (value, { identity }) => {
      if (identity.parentId !== null) throw new ContractError('YOLO_FOLLOWS_PROJECT', `会话 ${identity.id} 是会话 ${identity.parentId} 的线程,没有自己的 YOLO 开关,跟父会话走;要切就切父会话`)
      return parsed('yolo', '权限', z.boolean(), value)
    },
    summary: (yolo) => (yolo ? '直接动手' : '先问'),
  })
  settings.register<string>({
    key: 'workdir', label: '工作目录', required: true,
    check: async (value, { identity }) => {
      if (identity.parentId !== null) throw new ContractError('WORKDIR_FOLLOWS_PROJECT', `会话 ${identity.id} 是会话 ${identity.parentId} 的线程,工作目录跟父会话走,不能单独换`)
      if (identity.kind === 'chat') throw new ContractError('CHAT_WITH_WORKDIR', `会话 ${identity.id} 是 chat 会话,不带工作目录;要工作目录就建 coding 会话`)
      const workdir = parsed('workdir', '工作目录', z.string(), value)
      await requireWorkdir(workdir)
      return workdir
    },
    summary: (workdir) => workdir,
  })
  settings.register<readonly string[]>({
    key: 'tools', label: '工具',
    check: (value) => {
      const picked = [...new Set(parsed('tools', '工具', toolsSchema, value))]
      const { unknown } = sources.resolveTools(picked)
      if (unknown.length > 0) throw new ContractError('TOOL_NOT_FOUND', `登记表里没有这些工具或工具集合:${unknown.join(', ')}`)
      return picked
    },
    summary: (tools) => (tools.length === 0 ? '不带工具' : tools.join('、')),
  })
}

function parsed<Value>(key: string, label: string, schema: z.ZodType<Value>, value: unknown): Value {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  throw new ContractError('SETTING_INVALID', `${label}(${key})的值不合法:${result.error.issues.map((issue) => [issue.path.join('.'), issue.message].filter((text) => text !== '').join(' ')).join(';')}`)
}

export async function requireWorkdir(workdir: string): Promise<void> {
  if (!path.isAbsolute(workdir)) throw new ContractError('WORKDIR_NOT_ABSOLUTE', `工作目录 ${workdir} 不是绝对路径;相对路径由客户端按自己的当前目录解析后再发`)
  const isDirectory = await fs.stat(workdir).then((stat) => stat.isDirectory(), () => false)
  if (!isDirectory) throw new ContractError('WORKDIR_NOT_FOUND', `工作目录 ${workdir} 不存在或不是目录`)
}
