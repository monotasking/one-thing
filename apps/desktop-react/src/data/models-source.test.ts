import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isProviderEnabledIn, providerFamilyLookupOf } from '@onething/backend-client/model/provider-model'
import type {
  OpenRouterModel,
  ProviderInfo,
  SpaceProviderSettings,
  ThinkingEffort,
} from '@shared/ipc/providers'
import { configureModelsPort } from './models-port'
import { servedProviderFacts } from './__fixtures__/providers'
import { configureProviderSettingsPort } from './provider-settings-port'
import { configureSpacesPort } from './spaces-port'
import {
  catalogModel,
  modelOption,
  openRouterModel as model,
  openRouterModel,
  providerModelPrefs,
  servedByBackend,
} from './__fixtures__/models'
import { fakeProviderPort } from '../providers/__tests__/fake-port'
import { catalogKey, catalogQuery } from '../providers/catalog-query'
import { useNotifyStore } from '../services/notify-store'
import { useWorkspaceStore } from '../workspace/store'
import type { ModelsPort } from './models-port'
import {
  buildProviderGroups,
  contextLengthOf,
  contextWindowOf,
  customProviderOptionsOf,
  defaultSelectionOf,
  ensureCatalog,
  ensureVisibleCatalogs,
  mergeProviderOptions,
  modelIdsOf,
  modelMutation,
  prefsQuery,
  readingsOf,
  providersQuery,
  resolveModelSelection,
  selectKey,
  thinkingStateOf,
  toCatalogModels,
  toProviderPrefs,
  UNKNOWN_MODEL_READINGS,
  useModelsSource,
} from './models-source'
import { useSessionsSource } from './sessions-source'
import { useProviderSettings } from '../providers/store'
import { buildFamilies, findFamily } from '../providers/families'
import { DEFAULT_SPACE_ID } from '../workspace/types'


function provider(id: string, name = id): ProviderInfo {
  const { family } = servedProviderFacts(id)
  return {
    id,
    name,
    description: '',
    defaultBaseUrl: '',
    defaultModel: '',
    icon: '',
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    ...(family ? { family } : {}),
  }
}

function settingsWith(
  providers: Record<
    string,
    {
      enabled?: boolean
      selectedModels?: string[]
      model?: string
      contextLengthByModel?: Record<string, number>
      maxOutputByModel?: Record<string, number>
    }
  >,
  defaultProvider = '',
): SpaceProviderSettings {
  return {
    provider: defaultProvider,
    providers: Object.fromEntries(
      Object.entries(providers).map(([id, config]) => [
        id,
        {
          model: config.model ?? '',
          selectedModels: config.selectedModels ?? [],
          enabled: config.enabled,
          ...(config.contextLengthByModel
            ? { contextLengthByModel: config.contextLengthByModel }
            : {}),
          ...(config.maxOutputByModel ? { maxOutputByModel: config.maxOutputByModel } : {}),
        },
      ]),
    ),
    customProviders: [],
  } as unknown as SpaceProviderSettings
}

interface FakeCalls {
  providers: number
  settings: number
  models: string[]
  updates: { sessionId: string; provider: string; model: string }[]
}

let calls: FakeCalls
let updateOk = true

function installPort(over: Partial<ModelsPort> = {}): void {
  configureModelsPort({
    ready: async () => undefined,
    listProviders: async () => {
      calls.providers += 1
      return { success: true, providers: [provider('xai', 'xAI'), provider('deepseek', 'DeepSeek')] }
    },
    readSettings: async () => ({
      success: true,
      settings: { storage: { spaceProviderSettingsMigratedAt: 1 } } as never,
    }),
    readProviderSettings: async () => {
      calls.settings += 1
      return {
        success: true,
        ai: settingsWith({
          xai: { selectedModels: ['grok-4'] },
          deepseek: { selectedModels: ['deepseek-chat'] },
        }),
      }
    },
    updateSessionModel: async (sessionId, providerId, model) => {
      calls.updates.push({ sessionId, provider: providerId, model })
      return updateOk ? { success: true } : { success: false, error: '后端拒绝了' }
    },
    ...over,
  })
}

function installCatalogPort(listModels?: ProviderSettingsPortListModels): void {
  configureProviderSettingsPort(
    fakeProviderPort({
      listModels:
        listModels ??
        (async (providerId: string) => {
          calls.models.push(providerId)
          return { success: true, models: [model('grok-4', 500_000)] }
        }),
    }),
  )
}

type ProviderSettingsPortListModels = (
  providerId: string,
  forceRefresh?: boolean,
) => Promise<{ success: boolean; models?: OpenRouterModel[]; error?: string }>

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

beforeEach(() => {
  calls = { providers: 0, settings: 0, models: [], updates: [] }
  updateOk = true
  useModelsSource.getState().reset()
  catalogQuery.reset()
  useSessionsSource.setState({ sessions: [] })
  useNotifyStore.setState({ items: [] })
  installPort()
  installCatalogPort()
})

afterEach(() => {
  configureModelsPort(undefined)
  configureProviderSettingsPort(undefined)
  useModelsSource.getState().reset()
  catalogQuery.reset()
})

describe('设置的窄投影', () => {
  it('只投三格;ai 缺席 = 空投影(不是「全都可见」)', () => {
    const prefs = toProviderPrefs(settingsWith({ xai: { selectedModels: ['grok-4'] } }, 'xai'))
    expect(prefs.defaultProvider).toBe('xai')
    expect(prefs.configs.xai.selectedModels).toEqual(['grok-4'])
    expect(toProviderPrefs(undefined)).toEqual({ defaultProvider: '', configs: {} })
  })

  it('自定义 provider:名册与「那一个默认模型」都要认 —— 否则抽屉是空的', () => {
    const settings = {
      provider: '',
      providers: {},
      customProviders: [{ id: 'my-llm', name: '自建', model: 'qwen-max', selectedModels: [] }],
    } as unknown as SpaceProviderSettings
    expect(customProviderOptionsOf(settings)).toEqual([{ id: 'my-llm', name: '自建' }])
    const prefs = toProviderPrefs(settings)
    expect(prefs.configs['my-llm'].selectedModels).toEqual(['qwen-max'])
    expect(
      buildProviderGroups([{ id: 'my-llm', name: '自建' }], prefs, {}, null)[0].models,
    ).toEqual([modelOption('qwen-max', null)])
  })

  it('窄投影不带两张覆盖表(覆盖只由后端折进 effective)', () => {
    const prefs = toProviderPrefs(
      settingsWith({
        xai: {
          selectedModels: ['grok-4'],
          contextLengthByModel: { 'grok-4': 200_000 },
          maxOutputByModel: { 'grok-4': 32_000 },
        },
      }),
    )
    expect(prefs.configs.xai).not.toHaveProperty('contextLength')
    expect(prefs.configs.xai).not.toHaveProperty('maxOutput')
    expect(Object.keys(prefs.configs.xai).sort()).toEqual(
      ['enabled', 'model', 'selectedModels', 'thinking', 'thinkingEffort'],
    )
  })
})

describe('名册两半合流', () => {
  const builtin = [{ id: 'xai', name: 'xAI' }]

  it('没有自定义那一半时**原样交回**内置那张表(身份不换,律④)', () => {
    expect(mergeProviderOptions(builtin, [])).toBe(builtin)
    expect(mergeProviderOptions(builtin, [{ id: 'xai', name: '撞名的' }])).toBe(builtin)
  })

  it('内置在前、自定义在后;id 撞了以内置为准', () => {
    expect(mergeProviderOptions(builtin, [{ id: 'my-llm', name: '自建' }])).toEqual([
      { id: 'xai', name: 'xAI' },
      { id: 'my-llm', name: '自建' },
    ])
  })
})

describe('可见的家:两道闸', () => {
  const providers = [provider('xai', 'xAI'), provider('deepseek', 'DeepSeek')]

  it('关掉的家不出现', () => {
    const prefs = toProviderPrefs(
      settingsWith({
        xai: { selectedModels: ['grok-4'] },
        deepseek: { selectedModels: ['deepseek-chat'], enabled: false },
      }),
    )
    expect(buildProviderGroups(providers, prefs, {}, null).map((g) => g.id)).toEqual(['xai'])
  })

  it('一条模型都没勾的家不出现 —— 空组头等于让人点了个寂寞', () => {
    const prefs = toProviderPrefs(
      settingsWith({ xai: { selectedModels: [] }, deepseek: { selectedModels: ['deepseek-chat'] } }),
    )
    expect(buildProviderGroups(providers, prefs, {}, null).map((g) => g.id)).toEqual(['deepseek'])
  })

  it('开关缺席 = 开着(判据在契约层的 isProviderEnabledIn,这里只是套用)', () => {
    const prefs = toProviderPrefs(settingsWith({ xai: { selectedModels: ['grok-4'] } }))
    expect(buildProviderGroups(providers, prefs, {}, null)).toHaveLength(1)
  })

  it('家族派生:订阅成员自己关着,但 API 成员开着 → 仍然可见', () => {
    const prefs = toProviderPrefs(
      settingsWith({
        kimi: { selectedModels: [], enabled: true },
        'kimi-code': { selectedModels: ['kimi-k2'], enabled: false },
      }),
    )
    const groups = buildProviderGroups([provider('kimi-code', 'Kimi Code')], prefs, {}, null)
    expect(groups.map((g) => g.id)).toEqual(['kimi-code'])
  })

  it('家族派生:API 成员从没配过时,不替关着的订阅成员开门', () => {
    const prefs = toProviderPrefs(
      settingsWith({ 'claude-code': { selectedModels: ['claude-opus-4-20250514'], enabled: false } }),
    )
    const members = [provider('claude', 'Claude'), provider('claude-code', 'Claude Code')]
    expect(buildProviderGroups(members, prefs, {}, null)).toEqual([])
    expect(isProviderEnabledIn(prefs.configs, 'claude', providerFamilyLookupOf(members))).toBe(false)
    const on = toProviderPrefs(
      settingsWith({ 'claude-code': { selectedModels: ['claude-opus-4-20250514'] } }),
    )
    expect(buildProviderGroups(members, on, {}, null).map((g) => g.id)).toEqual(['claude-code'])
  })

  it('目录没到照样出组,只是窗口那一格是 null', () => {
    const prefs = toProviderPrefs(settingsWith({ xai: { selectedModels: ['grok-4'] } }))
    expect(buildProviderGroups(providers, prefs, {}, null)[0].models).toEqual([
      modelOption('grok-4', null),
    ])
    const withCatalog = buildProviderGroups(
      providers,
      prefs,
      { xai: [catalogModel('grok-4', 500_000)] },
      null,
    )
    expect(withCatalog[0].models[0].contextLength).toBe(500_000)
  })

  it('当前模型没被勾过也排在最前 —— 正在跑的那个不该在抽屉里找不到', () => {
    const prefs = toProviderPrefs(settingsWith({ xai: { selectedModels: ['grok-4'] } }))
    expect(modelIdsOf(prefs, 'xai', { provider: 'xai', model: 'grok-4-fast' })).toEqual([
      'grok-4-fast',
      'grok-4',
    ])
  })
})

describe('窗口大小', () => {
  it('context_length 优先,缺席回落 top_provider,两处都没有 = 不知道', () => {
    const base = {
      id: 'm',
      name: 'm',
      architecture: { modality: '', input_modalities: [], output_modalities: [], tokenizer: '' },
      pricing: { prompt: '0', completion: '0', request: '0', image: '0' },
      supported_parameters: [],
    }
    expect(
      contextLengthOf({
        ...base,
        context_length: 128_000,
        top_provider: { context_length: 64_000, max_completion_tokens: 0, is_moderated: false },
      }),
    ).toBe(128_000)
    expect(
      contextLengthOf({
        ...base,
        context_length: 0,
        top_provider: { context_length: 64_000, max_completion_tokens: 0, is_moderated: false },
      }),
    ).toBe(64_000)
    expect(
      contextLengthOf({
        ...base,
        context_length: 0,
        top_provider: { context_length: 0, max_completion_tokens: 0, is_moderated: false },
      }),
    ).toBeNull()
  })

  it('查不到的选择读作不知道(不知道是哪家 / 目录里没有这一条)', () => {
    const catalog = { xai: [catalogModel('grok-4', 500_000)] }
    expect(contextWindowOf(catalog, { provider: 'xai', model: 'grok-4' })).toBe(500_000)
    expect(contextWindowOf(catalog, { provider: '', model: 'grok-4' })).toBeNull()
    expect(contextWindowOf(catalog, { provider: 'xai', model: '别的' })).toBeNull()
    expect(contextWindowOf(catalog, null)).toBeNull()
  })

  it('用户覆盖压过目录 —— 窗口是后端折好的 effective,壳不再另折', () => {
    const catalog = {
      xai: toCatalogModels(
        servedByBackend([openRouterModel('grok-4', 500_000), openRouterModel('grok-4-fast', 128_000)], {
          contextLengthByModel: { 'grok-4': 200_000 },
        }),
      ),
    }
    expect(contextWindowOf(catalog, { provider: 'xai', model: 'grok-4' })).toBe(200_000)
    expect(contextWindowOf(catalog, { provider: 'xai', model: 'grok-4-fast' })).toBe(128_000)
  })

  it('手填条目(目录只知道 id),但用户说过窗口 → 就是那个数(09-10 事故形状)', () => {
    const manual = { id: 'qwen-max', name: 'qwen-max', source: 'manual' } as OpenRouterModel
    const catalog = {
      'my-llm': toCatalogModels(
        servedByBackend([manual], { contextLengthByModel: { 'qwen-max': 262_144 } }),
      ),
    }
    expect(contextWindowOf(catalog, { provider: 'my-llm', model: 'qwen-max' })).toBe(262_144)
  })

  it('覆盖那把尺:0 / 负数 / 非有限数 = 这一格没填 → 照旧读目录,不是「盖成不知道」', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const catalog = {
        xai: toCatalogModels(
          servedByBackend([openRouterModel('grok-4', 500_000)], {
            contextLengthByModel: { 'grok-4': bad },
          }),
        ),
      }
      expect(contextWindowOf(catalog, { provider: 'xai', model: 'grok-4' })).toBe(500_000)
    }
  })

  it('`effective` 在场时一律读它 —— 哪怕旧信封上的目录原值不同', () => {
    const [served] = servedByBackend([openRouterModel('grok-4', 500_000)], {
      contextLengthByModel: { 'grok-4': 64_000 },
    })
    expect(served.context_length).toBe(500_000)
    expect(contextLengthOf(served)).toBe(64_000)
  })
})

describe('一份读数', () => {
  it('目录条目缺席 → 交回那个恒等常量本体(身份不换,律④)', () => {
    expect(readingsOf(undefined)).toBe(UNKNOWN_MODEL_READINGS)
  })

  it('目录条目在场 → 逐格照搬,窗口就是那一行的生效值', () => {
    const entry = catalogModel('grok-4', 200_000, {
      pricing: { input: 3, output: 15 },
      thinkingLevels: ['low', 'high'],
      thinkingToggleable: true,
      thinkingDefaultOn: true,
      thinkingDefaultLevel: 'low',
    })
    expect(readingsOf(entry)).toEqual({
      contextLength: 200_000,
      pricing: { input: 3, output: 15 },
      thinkingLevels: ['low', 'high'],
      thinkingToggleable: true,
      thinkingDefaultOn: true,
      thinkingDefaultLevel: 'low',
    })
  })

  it('抽屉分组列表:手填 id 带覆盖时,行尾那一格「窗口」有数(来自后端那一行的 effective)', () => {
    const prefs = toProviderPrefs(settingsWith({ 'my-llm': { selectedModels: ['qwen-max'] } }))
    const manual = { id: 'qwen-max', name: 'qwen-max', source: 'manual' } as OpenRouterModel
    const catalog = {
      'my-llm': toCatalogModels(
        servedByBackend([manual], { contextLengthByModel: { 'qwen-max': 262_144 } }),
      ),
    }
    const models = buildProviderGroups([{ id: 'my-llm', name: '自建' }], prefs, catalog, null)[0].models
    expect(models).toMatchObject([modelOption('qwen-max', 262_144)])
  })
})

describe('当前模型:三层事实', () => {
  const prefs = toProviderPrefs(settingsWith({ xai: { model: 'grok-4', selectedModels: [] } }, 'xai'))

  it('刚选完那块牌盖过会话事实', () => {
    expect(
      resolveModelSelection(
        { s1: { provider: 'deepseek', model: 'deepseek-chat' } },
        's1',
        { provider: 'xai', model: 'grok-4' },
        null,
        prefs,
      ),
    ).toEqual({ provider: 'deepseek', model: 'deepseek-chat' })
  })

  it('会话事实盖过全局默认;provider 缺席也认(只是查不到窗口)', () => {
    expect(resolveModelSelection({}, 's1', { provider: null, model: 'claude-opus-5' }, null, prefs)).toEqual(
      { provider: '', model: 'claude-opus-5' },
    )
  })

  it('没有会话时读草稿态那一格', () => {
    expect(
      resolveModelSelection({}, null, undefined, { provider: 'deepseek', model: 'deepseek-chat' }, prefs),
    ).toEqual({ provider: 'deepseek', model: 'deepseek-chat' })
  })

  it('三层都答不上来 = null —— 不拿目录第一条去顶', () => {
    expect(defaultSelectionOf(prefs)).toEqual({ provider: 'xai', model: 'grok-4' })
    const blank = toProviderPrefs(settingsWith({}))
    expect(resolveModelSelection({}, 's1', undefined, null, blank)).toBeNull()
  })
})

describe('取数:设置热,名册与目录都冷', () => {
  it('start 只拉设置 —— **名册一发都不发**(它在后端那侧会连 models.dev)', async () => {
    await useModelsSource.getState().start()
    expect(calls.settings).toBe(1)
    expect(calls.providers).toBe(0)
    expect(calls.models).toEqual([])
  })

  it('名册在 ensure 之后才发第一发,而且只发一次', async () => {
    await useModelsSource.getState().start()
    expect(calls.providers).toBe(0)
    await Promise.all([providersQuery.ensure(), providersQuery.ensure()])
    await providersQuery.ensure()
    expect(calls.providers).toBe(1)
    expect((providersQuery.get().data ?? []).map((p) => p.id)).toEqual(['xai', 'deepseek'])
  })

  it('同一家的目录只拉一次(键控缓存 + 并发折叠)', async () => {
    await useModelsSource.getState().start()
    await Promise.all([ensureCatalog('xai'), ensureCatalog('xai')])
    await ensureCatalog('xai')
    expect(calls.models).toEqual(['xai'])
    expect(toCatalogModels(catalogQuery.get(catalogKey('xai')).get().data ?? [])).toMatchObject([
      catalogModel('grok-4', 500_000),
    ])
  })

  it('目录重拉期间**旧目录还在屏上**(律②:keep-previous)', async () => {
    await ensureCatalog('xai')
    const hold = deferred<{ success: boolean; models?: OpenRouterModel[] }>()
    installCatalogPort(async (providerId) => {
      calls.models.push(providerId)
      return hold.promise
    })
    const q = catalogQuery.get(catalogKey('xai'))
    const running = q.refetch()
    expect(q.get().inflight).toBe(true)
    expect(q.get().phase).toBe('ready')
    expect((q.get().data ?? []).map((m) => m.id)).toEqual(['grok-4'])
    hold.resolve({ success: true, models: [model('grok-4-fast', 128_000)] })
    await running
    expect((q.get().data ?? []).map((m) => m.id)).toEqual(['grok-4-fast'])
  })

  it('抽屉打开:名册 + **可见**那几家的目录一起到位', async () => {
    await useModelsSource.getState().start()
    prefsQuery.get('default').patch({
      prefs: toProviderPrefs(
        settingsWith({
          xai: { selectedModels: ['grok-4'] },
          deepseek: { selectedModels: ['deepseek-chat'], enabled: false },
        }),
      ),
      custom: [],
    })
    await ensureVisibleCatalogs(null)
    expect(calls.providers).toBe(1)
    expect(calls.models).toEqual(['xai'])
  })

  it('设置拿不到 = 空投影(抽屉一家都不列),不是「列全部」', async () => {
    installPort({ readProviderSettings: async () => ({ success: false, error: '答不上话' }) })
    await useModelsSource.getState().start()
    expect(prefsQuery.get('default').get().data?.prefs).toEqual({ defaultProvider: '', configs: {} })
  })
})


describe('目录投影:价格与思考四格', () => {
  it('价格走 priceOf 的单位口径(目录给的就是每百万,一次换算都不做);两格缺一即 null', () => {
    const paid = model('m', 1000, {
      pricing: { prompt: '2.5', completion: '10', request: '0', image: '0' },
    })
    expect(toCatalogModels([paid])[0].pricing).toEqual({ input: 2.5, output: 10 })
    expect(toCatalogModels([model('m', 1000)])[0].pricing).toBeNull()
  })

  it('后端投过的四格原样带上来', () => {
    const row = model('deepseek-v4-pro', 128_000, {
      thinkingLevels: ['high', 'max'],
      thinkingToggleable: true,
      thinkingDefaultOn: true,
      thinkingDefaultLevel: 'high',
    })
    expect(toCatalogModels([row])[0]).toMatchObject({
      thinkingLevels: ['high', 'max'],
      thinkingToggleable: true,
      thinkingDefaultOn: true,
      thinkingDefaultLevel: 'high',
    })
  })

  it('**没投过**(旧缓存 / 别的产地)与「这一型不思考」在屏幕上是同一件事:不写档', () => {
    expect(toCatalogModels([model('m', 1000)])[0]).toMatchObject({
      thinkingLevels: null,
      thinkingToggleable: false,
      thinkingDefaultOn: false,
      thinkingDefaultLevel: null,
    })
  })

  it('设置的窄投影带上两张思考表(药丸要靠它答「此刻是哪一档」)', () => {
    const ai = {
      provider: 'xai',
      providers: {
        xai: {
          model: 'grok-4',
          selectedModels: ['grok-4'],
          thinkingByModel: { 'grok-4': true },
          thinkingEffortByModel: { 'grok-4': 'max' },
        },
      },
      customProviders: [],
    } as unknown as SpaceProviderSettings
    const config = toProviderPrefs(ai).configs.xai
    expect(config.thinking).toEqual({ 'grok-4': true })
    expect(config.thinkingEffort).toEqual({ 'grok-4': 'max' })
  })
})

describe('思考态:屏幕与发送链是同一句话', () => {
  const claude = {
    thinkingLevels: ['low', 'medium', 'high', 'max'] as ThinkingEffort[],
    thinkingToggleable: true,
    thinkingDefaultOn: false,
    thinkingDefaultLevel: 'high' as ThinkingEffort,
  }
  const gpt5 = {
    thinkingLevels: ['minimal', 'low', 'medium', 'high'] as ThinkingEffort[],
    thinkingToggleable: false,
    thinkingDefaultOn: true,
    thinkingDefaultLevel: 'medium' as ThinkingEffort,
  }
  const qwen = {
    thinkingLevels: [] as ThinkingEffort[],
    thinkingToggleable: true,
    thinkingDefaultOn: true,
    thinkingDefaultLevel: 'high' as ThinkingEffort,
  }

  it('不思考的型:四格全按不思考答,不编档', () => {
    expect(thinkingStateOf(UNKNOWN_MODEL_READINGS, undefined, 'm')).toMatchObject({
      supported: false,
      on: false,
      level: null,
    })
  })

  it('明确关掉 → 关,而且**不写一个档**(关着的时候没有深浅)', () => {
    const state = thinkingStateOf(
      claude,
      providerModelPrefs({ thinking: { m: false }, thinkingEffort: { m: 'max' } }),
      'm',
    )
    expect(state).toMatchObject({ supported: true, on: false, level: null, explicit: true })
  })

  it('明确开着 + 明确档 → 那一档', () => {
    const state = thinkingStateOf(
      claude,
      providerModelPrefs({ thinking: { m: true }, thinkingEffort: { m: 'max' } }),
      'm',
    )
    expect(state).toMatchObject({ on: true, level: 'max', explicit: true })
  })

  it('不可关闭模型显示声明的兼容等级，旧档按发送层规则映射到邻近档', () => {
    const grok = {
      thinkingLevels: ['low', 'medium', 'high', 'xhigh'] as ThinkingEffort[],
      thinkingToggleable: false,
      thinkingDefaultOn: true,
      thinkingDefaultLevel: 'high' as ThinkingEffort,
      thinkingDisabledLevel: 'low' as ThinkingEffort,
      thinkingLevelLabels: { low: '快速' },
    }
    expect(thinkingStateOf(grok, providerModelPrefs({ thinking: { m: false } }), 'm'))
      .toMatchObject({ on: true, level: 'low', toggleable: false, levelLabels: { low: '快速' } })
    expect(thinkingStateOf(grok, providerModelPrefs({ thinking: { m: true }, thinkingEffort: { m: 'max' } }), 'm'))
      .toMatchObject({ on: true, level: 'xhigh' })
  })

  it('没设过 → 读 profile 的缺省:claude 缺省不想,gpt-5 缺省想「中」', () => {
    expect(thinkingStateOf(claude, undefined, 'm')).toMatchObject({ on: false, explicit: false })
    expect(thinkingStateOf(gpt5, undefined, 'm')).toMatchObject({ on: true, level: 'medium' })
  })

  it('一档都没有的型:开着也没有档 —— 屏幕不写一个这一型根本不接受的字', () => {
    const state = thinkingStateOf(
      qwen,
      providerModelPrefs({ thinking: { m: true }, thinkingEffort: { m: 'max' } }),
      'm',
    )
    expect(state).toMatchObject({ on: true, level: null, levels: [] })
  })
})


describe('目录只有一个产地', () => {
  it('同模型只改变思考等级或名称，目录也发布新读数', async () => {
    let levels: ThinkingEffort[] = ['high']
    installCatalogPort(async () => ({ success: true, models: [{
      ...model('grok-4.6', 500_000), thinkingLevels: levels,
      thinkingToggleable: false, thinkingDefaultOn: true, thinkingDefaultLevel: 'high',
      thinkingLevelLabels: { low: '快速' }, thinkingDisabledLevel: 'low',
    }] }))
    const q = catalogQuery.get(catalogKey('xai'))
    await q.ensure()
    const rev = q.get().dataRev
    levels = ['low', 'high']
    await q.refetch()
    expect(q.get().dataRev).toBeGreaterThan(rev)
    expect(toCatalogModels(q.get().data ?? [])[0]).toMatchObject({
      thinkingLevels: ['low', 'high'], thinkingLevelLabels: { low: '快速' }, thinkingDisabledLevel: 'low',
    })
  })

  it('设置面拉过之后,模型侧**不再发第二发**;两边读到的 id 集合逐字相同', async () => {
    await catalogQuery.get(catalogKey('xai')).ensure()
    expect(calls.models).toEqual(['xai'])

    await ensureCatalog('xai')
    expect(calls.models).toEqual(['xai'])

    const raw = catalogQuery.get(catalogKey('xai')).get().data ?? []
    expect(toCatalogModels(raw).map((m) => m.id)).toEqual(raw.map((m) => m.id))
    expect(raw.map((m) => m.id)).toEqual(['grok-4'])
  })
})

describe('选中一个模型:三态', () => {
  it('有会话 → 上行,并立牌顶着直到 listMeta 追认', async () => {
    await useModelsSource.getState().selectModel('s1', 'xai', 'grok-4')
    expect(calls.updates).toEqual([{ sessionId: 's1', provider: 'xai', model: 'grok-4' }])
    expect(useModelsSource.getState().optimistic).toEqual({})
  })

  it('上行失败 → 撤牌 + notify(warn) 带后端原话,本地不动', async () => {
    updateOk = false
    await useModelsSource.getState().selectModel('s1', 'xai', 'grok-4')
    expect(calls.updates).toHaveLength(1)
    expect(useModelsSource.getState().optimistic).toEqual({})
    expect(useModelsSource.getState().pending).toBeNull()
    const items = useNotifyStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0].level).toBe('warn')
    expect(items[0].body).toBe('后端拒绝了')
  })

  it('撤牌排在**重拉之后** —— 中间那一段仍由牌顶着,药丸不闪回旧模型', async () => {
    const seen: Array<Record<string, unknown>> = []
    const original = useSessionsSource.getState().refresh
    useSessionsSource.setState({
      refresh: async () => {
        seen.push({ ...useModelsSource.getState().optimistic })
      },
    })
    try {
      await useModelsSource.getState().selectModel('s1', 'xai', 'grok-4')
    } finally {
      useSessionsSource.setState({ refresh: original })
    }
    expect(seen).toEqual([{ s1: { provider: 'xai', model: 'grok-4' } }])
    expect(useModelsSource.getState().optimistic).toEqual({})
  })

  it('同一条会话上已经有一发在飞:第二下**不发**(律③的另一半)', async () => {
    const hold = deferred<{ success: boolean }>()
    installPort({
      updateSessionModel: async (sessionId, providerId, model) => {
        calls.updates.push({ sessionId, provider: providerId, model })
        return hold.promise
      },
    })
    const first = useModelsSource.getState().selectModel('s1', 'xai', 'grok-4')
    expect(modelMutation.isPending(selectKey('s1'))).toBe(true)
    await useModelsSource.getState().selectModel('s1', 'deepseek', 'deepseek-chat')
    expect(calls.updates).toHaveLength(1)
    hold.resolve({ success: true })
    await first
    expect(modelMutation.isPending(selectKey('s1'))).toBe(false)
  })

  it('草稿态 → 只记账不发请求;建会话时兑现一次并清空', async () => {
    await useModelsSource.getState().selectModel(null, 'xai', 'grok-4')
    expect(calls.updates).toEqual([])
    expect(useModelsSource.getState().pending).toEqual({ provider: 'xai', model: 'grok-4' })

    await useModelsSource.getState().applyPendingModel('new-1')
    expect(calls.updates).toEqual([{ sessionId: 'new-1', provider: 'xai', model: 'grok-4' }])
    expect(useModelsSource.getState().pending).toBeNull()
  })

  it('兑现失败也清账 —— 下下条会话不该莫名其妙地也用那个模型', async () => {
    updateOk = false
    await useModelsSource.getState().selectModel(null, 'xai', 'grok-4')
    await useModelsSource.getState().applyPendingModel('new-1')
    expect(useModelsSource.getState().pending).toBeNull()
    expect(useModelsSource.getState().optimistic).toEqual({})
    expect(useNotifyStore.getState().items).toHaveLength(1)
  })

  it('没有预选时兑现是恒等,不发请求', async () => {
    await useModelsSource.getState().applyPendingModel('new-1')
    expect(calls.updates).toEqual([])
  })
})


describe('模型表跟着当前工作区走', () => {
  const BY_SPACE: Record<string, SpaceProviderSettings> = {
    default: settingsWith({ xai: { selectedModels: ['grok-4'] } }, 'xai'),
    'ws-work': settingsWith({ deepseek: { selectedModels: ['deepseek-chat'] } }, 'deepseek'),
  }

  async function seedSpaces(): Promise<void> {
    configureSpacesPort({
      ready: async () => undefined,
      list: async () => ({
        success: true,
        spaces: [
          { id: 'default', name: '默认', createdAt: 0 },
          { id: 'ws-work', name: '工作', createdAt: 100 },
        ],
      }),
      create: async () => ({ success: false, error: 'not stubbed' }),
      update: async () => ({ success: true }),
      remove: async () => ({ success: true, removed: true }),
    })
    await useWorkspaceStore.getState().load()
  }

  beforeEach(() => {
    useWorkspaceStore.getState().reset()
    installPort({
      readProviderSettings: async (spaceId: string) => {
        calls.settings += 1
        return { success: true, ai: BY_SPACE[spaceId] ?? BY_SPACE.default }
      },
    })
  })

  afterEach(() => {
    useWorkspaceStore.getState().reset()
  })

  it('读的是当前空间那一份 —— 两个空间的默认模型不是同一个', async () => {
    await seedSpaces()
    useWorkspaceStore.getState().switchTo('ws-work')
    await useModelsSource.getState().start()
    const prefs = prefsQuery.get('ws-work').get().data?.prefs
    expect(prefs?.defaultProvider).toBe('deepseek')
    expect(prefs?.configs.deepseek.selectedModels).toEqual(['deepseek-chat'])
    expect(prefs?.configs.xai).toBeUndefined()
  })

  it('切过去**当场真发一发**换一格;**名册不重拉**(它是机器级的事实)', async () => {
    await seedSpaces()
    await useModelsSource.getState().start()
    await providersQuery.ensure()
    expect(prefsQuery.get('default').get().data?.prefs.defaultProvider).toBe('xai')
    expect(calls.settings).toBe(1)
    expect(calls.providers).toBe(1)

    useWorkspaceStore.getState().switchTo('ws-work')
    await vi.waitFor(() =>
      expect(prefsQuery.get('ws-work').get().data?.prefs.defaultProvider).toBe('deepseek'),
    )
    expect(calls.settings).toBe(2)
    expect(calls.providers).toBe(1)
  })

  it('**换键不串**:两格各存各的;回去那一格重读,而重读期间旧答案在屏上(律②)', async () => {
    await seedSpaces()
    await useModelsSource.getState().start()
    useWorkspaceStore.getState().switchTo('ws-work')
    await vi.waitFor(() => expect(prefsQuery.keys()).toContain('ws-work'))
    await vi.waitFor(() =>
      expect(prefsQuery.get('ws-work').get().data?.prefs.defaultProvider).toBe('deepseek'),
    )
    expect(calls.settings).toBe(2)

    expect(prefsQuery.get('default').get().data?.prefs.defaultProvider).toBe('xai')
    expect(prefsQuery.get('ws-work').get().data?.prefs.defaultProvider).toBe('deepseek')

    const hold = deferred<{ success: boolean; ai: SpaceProviderSettings }>()
    installPort({
      readProviderSettings: async (spaceId: string) => {
        calls.settings += 1
        return spaceId === 'default' ? hold.promise : { success: true, ai: BY_SPACE[spaceId] }
      },
    })
    useWorkspaceStore.getState().switchTo('default')
    await vi.waitFor(() => expect(prefsQuery.get('default').get().inflight).toBe(true))
    expect(calls.settings).toBe(3)
    expect(prefsQuery.get('default').get().phase).toBe('ready')
    expect(prefsQuery.get('default').get().data?.prefs.defaultProvider).toBe('xai')

    hold.resolve({ success: true, ai: BY_SPACE.default })
    await vi.waitFor(() => expect(prefsQuery.get('default').get().inflight).toBe(false))
    expect(prefsQuery.get('default').get().data?.prefs.defaultProvider).toBe('xai')
  })
})


describe('设置面写完 provider 设置 → 名册这一格作废', () => {
  let disk: SpaceProviderSettings
  const ROSTER = [provider('xai', 'xAI'), provider('deepseek', 'DeepSeek')]
  const XAI = findFamily(buildFamilies(ROSTER), 'xai')!

  function drawerGroups(current: { provider: string; model: string } | null = null) {
    const prefs = prefsQuery.get(DEFAULT_SPACE_ID).get().data?.prefs
    return buildProviderGroups(
      ROSTER.map((info) => ({ id: info.id, name: info.name })),
      prefs ?? { defaultProvider: '', configs: {} },
      {},
      current,
    )
  }

  beforeEach(() => {
    disk = settingsWith(
      {
        xai: { selectedModels: ['grok-4', 'grok-4-fast'] },
        deepseek: { selectedModels: ['deepseek-chat'] },
      },
      'xai',
    )
    useProviderSettings.getState().reset()
    installPort({
      readProviderSettings: async () => {
        calls.settings += 1
        return { success: true, ai: disk }
      },
    })
    configureProviderSettingsPort(
      fakeProviderPort({
        listProviders: async () => ({ success: true, providers: ROSTER }),
        listModels: async (providerId: string) => {
          calls.models.push(providerId)
          return { success: true, models: [] }
        },
        readSettings: async () => ({
          success: true,
          settings: { ai: {}, storage: { spaceProviderSettingsMigratedAt: 1 } } as never,
        }),
        readProviderSettings: async () => ({ success: true, ai: disk }),
        writeProviderSettings: async (request) => {
          disk = request.ai as SpaceProviderSettings
          return { success: true, ai: disk }
        },
      }),
    )
  })

  afterEach(() => {
    useProviderSettings.getState().reset()
  })

  it('禁用一家 → 抽屉开着时后台补拉,那一组整个消失', async () => {
    await useModelsSource.getState().start()
    expect(drawerGroups().map((group) => group.id)).toEqual(['xai', 'deepseek'])

    const off = prefsQuery.get(DEFAULT_SPACE_ID).subscribe(() => {})
    try {
      await useProviderSettings.getState().start()
      await useProviderSettings.getState().setFamilyEnabled(XAI, false)

      await vi.waitFor(() =>
        expect(prefsQuery.get(DEFAULT_SPACE_ID).get().data?.prefs.configs.xai?.enabled).toBe(false),
      )
      expect(drawerGroups().map((group) => group.id)).toEqual(['deepseek'])
    } finally {
      off()
    }
  })

  it('作废是标脏不是重拉:没人在看时一发都不发,下一次 ensure 才问', async () => {
    await useModelsSource.getState().start()
    const before = calls.settings

    await useProviderSettings.getState().start()
    await useProviderSettings.getState().setFamilyEnabled(XAI, false)
    expect(calls.settings).toBe(before)
    expect(prefsQuery.get(DEFAULT_SPACE_ID).get().data?.prefs.configs.xai?.enabled).toBeUndefined()

    await prefsQuery.get(DEFAULT_SPACE_ID).ensure()
    expect(calls.settings).toBe(before + 1)
    expect(drawerGroups().map((group) => group.id)).toEqual(['deepseek'])
  })

  it('取消勾选一个模型 → 抽屉里那一行消失;正在用的那一个例外,仍然置顶', async () => {
    await useModelsSource.getState().start()
    const off = prefsQuery.get(DEFAULT_SPACE_ID).subscribe(() => {})
    try {
      await useProviderSettings.getState().start()
      await useProviderSettings.getState().toggleModel('xai', 'grok-4-fast', false)
      await vi.waitFor(() =>
        expect(
          prefsQuery.get(DEFAULT_SPACE_ID).get().data?.prefs.configs.xai?.selectedModels,
        ).toEqual(['grok-4']),
      )

      expect(drawerGroups()[0].models.map((entry) => entry.model)).toEqual(['grok-4'])
      const withCurrent = drawerGroups({ provider: 'xai', model: 'grok-4-fast' })
      expect(withCurrent[0].models.map((entry) => entry.model)).toEqual(['grok-4-fast', 'grok-4'])
    } finally {
      off()
    }
  })
})
