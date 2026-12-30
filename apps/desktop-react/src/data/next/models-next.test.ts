import type { ContractClient } from '@onething/client-next/client-next-client'
import type { ModelCard, ModelsContract, ProviderCard } from '@onething/contract/models'
import type { SessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { ThinkingLevel } from '@onething/contract/stages'
import type { TaskContract, TaskDescription } from '@onething/contract/task'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { settleBackendKind } from '../../platform/backend-kind'
import { useNotifyStore } from '../../services/notify-store'
import { buildProviderGroups, defaultSelectionOf, thinkingStateOf } from '../models-view'
import { useCurrentModelSelection, useModelsSource, useModelWindow, useThinkingState } from '../models-source'
import { NextSessionTasks, type NextStreamFeed } from './session-task-next'
import { catalogModelOf, modelsFactsOf, NextModelsBackend, providerOptionsOf, takenOverOf, withModelThinking, withNewSessionDefault } from './models-next'
import { useNewSessionModels } from './model-defaults-next'
import { connectNext, resetNextConnection } from './next-connection'
import type { NextReadyListener, NextRecordListener, NextSignalListener } from './next-stream'


const tick = () => new Promise((resolve) => setTimeout(resolve, 0))


const FAKE_LEVELS: ThinkingLevel[] = ['off', 'low', 'medium', 'high']

function cardsOf(configured: (modelId: string) => ThinkingLevel | null): ModelCard[] {
  const base = { providerId: 'fake', maxOutputTokens: 1_000, tokenizer: null, source: 'builtin' as const, estimated: [] }
  return [
    {
      ...base, id: 'fake-1', contextWindow: 8_000, pricePerMillionTokens: { input: 0, output: 0 },
      thinking: { levels: [], default: 'off', configured: null }, inputs: { image: false, document: false }, tools: true, imageOutput: false,
    },
    {
      ...base, id: 'fake-counted', contextWindow: 16_000, pricePerMillionTokens: { input: 3, output: 6 },
      thinking: { levels: FAKE_LEVELS, default: 'off', configured: configured('fake-counted') }, inputs: { image: true, document: true }, tools: true, imageOutput: false,
    },
  ]
}

const PROVIDERS: ProviderCard[] = [{ id: 'fake', name: '假服务商', family: 'fake', balance: false, billing: 'metered', settings: null, capabilities: { tools: true, reasoning: true, imageOutput: false }, enabled: true }]

interface SettingsSet { model?: { providerId: string; modelId: string }; thinking?: ThinkingLevel }

function fakeServer() {
  const state = {
    configured: new Map<string, ThinkingLevel | null>(),
    env: new Map<string, { providerId: string; modelId: string; spaceId: string; thinking?: ThinkingLevel }>([
      ['s1', { providerId: 'fake', modelId: 'fake-1', spaceId: 's2' }],
    ]),
    thinkingError: undefined as string | undefined,
    holdThinking: undefined as Promise<void> | undefined,
  }
  const calls = {
    list: [] as Array<{ spaceId?: string }>,
    setThinking: [] as Array<{ providerId: string; modelId: string; level: ThinkingLevel | null; spaceId?: string }>,
    configure: [] as Array<{ sessionId: string; set: SettingsSet }>,
    describe: [] as string[],
  }
  const listOf = (spaceId = 'default') => ({ providers: PROVIDERS, models: cardsOf((id) => state.configured.get(`${spaceId}/${id}`) ?? null) })
  const describe = (id: string): TaskDescription => {
    const env = state.env.get(id)
    if (!env) throw new Error(`没有这个会话:${id}`)
    const { spaceId, ...settings } = env
    return { row: { id, spaceId, parentId: null }, settings: { thinking: null, ...settings } } as unknown as TaskDescription
  }
  const handlers: Record<string, (input: never) => unknown> = {
    'models/list': (input: { spaceId?: string }) => {
      calls.list.push(input)
      return listOf(input.spaceId)
    },
    'providerOptions/list': () => ({ providers: [] }),
    'models/setThinking': async (input: { providerId: string; modelId: string; level: ThinkingLevel | null; spaceId?: string }) => {
      calls.setThinking.push(input)
      await state.holdThinking
      if (state.thinkingError) throw new Error(state.thinkingError)
      state.configured.set(`${input.spaceId ?? 'default'}/${input.modelId}`, input.level)
      return listOf(input.spaceId).models.find((card) => card.id === input.modelId)
    },
    'session/configure': async (input: { sessionId: string; set: SettingsSet }) => {
      calls.configure.push(input)
      if (input.set.thinking !== undefined) await state.holdThinking
      if (input.set.thinking !== undefined && state.thinkingError) throw new Error(state.thinkingError)
      const env = state.env.get(input.sessionId)
      const { model, thinking } = input.set
      if (env) state.env.set(input.sessionId, { ...env, ...model, ...(thinking === undefined ? {} : { thinking }) })
      return { settingRows: [] }
    },
    'task/describe': (input: { id: string }) => {
      calls.describe.push(input.id)
      return describe(input.id)
    },
  }
  const call = async (path: string, input: unknown): Promise<unknown> => {
    const handler = handlers[path]
    if (!handler) throw new Error(`假后端不认识 ${path}`)
    return handler(input as never)
  }
  const models = {
    queries: { list: (input: unknown) => call('models/list', input) },
    commands: { setThinking: (input: unknown) => call('models/setThinking', input) },
  } as unknown as ContractClient<ModelsContract>
  const session = {
    commands: { configure: (input: unknown) => call('session/configure', input) },
  } as unknown as ContractClient<SessionContract>
  const tasks = { queries: { describe: (input: unknown) => call('task/describe', input) } } as unknown as ContractClient<TaskContract>
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const path = String(url).replace(/^.*\/api\//, '')
    try {
      const body = await call(path, JSON.parse(String(init?.body ?? '{}')))
      return new Response(JSON.stringify(body), { status: 200 })
    } catch (error) {
      return new Response(JSON.stringify({ error: { code: 'TEST', message: (error as Error).message } }), { status: 400 })
    }
  }
  return { state, calls, models, session, tasks, fetch }
}

function fakeFeed() {
  const records = new Set<NextRecordListener>()
  const signals = new Map<string, Set<NextSignalListener>>()
  const readies = new Set<NextReadyListener>()
  const feed: NextStreamFeed = {
    onRecord: (listener) => {
      records.add(listener)
      return () => void records.delete(listener)
    },
    onSignal: (name, listener) => {
      const set = signals.get(name) ?? new Set<NextSignalListener>()
      set.add(listener)
      signals.set(name, set)
      return () => void set.delete(listener)
    },
    onReady: (listener) => {
      readies.add(listener)
      return () => void readies.delete(listener)
    },
  }
  return {
    feed,
    record: (sessionId: string, type: string) => {
      for (const listener of records) listener(sessionId, { seq: 1, time: 1, type, data: {} } as SealedSessionRecord)
    },
    signal: (name: string, payload: unknown) => {
      for (const listener of signals.get(name) ?? []) listener(payload)
    },
    ready: (first: boolean) => {
      for (const listener of readies) listener({ first })
    },
  }
}

function backendOver(server: ReturnType<typeof fakeServer>, feed = fakeFeed()) {
  const backend = new NextModelsBackend({ models: async () => server.models, session: async () => server.session, stream: () => feed.feed, tasks: () => new NextSessionTasks(async () => server.tasks) })
  return { backend, feed }
}


describe('modelsFactsOf —— models.list 换成抽屉认的形', () => {
  it('名册、每家列它全部的模型、目录读数与思考阶梯;组头写服务商卡上的名字', () => {
    const facts = modelsFactsOf({ providers: PROVIDERS, models: cardsOf(() => null) })
    expect(facts.providers).toEqual([{ id: 'fake', name: '假服务商' }])
    expect(facts.prefs.defaultProvider).toBe('')
    expect(facts.prefs.configs.fake).toEqual({ enabled: true, selectedModels: ['fake-1', 'fake-counted'], model: '', thinking: {}, thinkingEffort: {} })
    expect(facts.catalog.fake).toEqual([
      {
        id: 'fake-1', contextLength: 8_000, pricing: { input: 0, output: 0 }, free: true,
        capabilities: { vision: false, tools: null, reasoning: null, imageOutput: null, fileInput: false, embedding: null },
        thinkingLevels: null, thinkingToggleable: false, thinkingDefaultOn: false, thinkingDefaultLevel: null,
      },
      {
        id: 'fake-counted', contextLength: 16_000, pricing: { input: 3, output: 6 },
        capabilities: { vision: true, tools: null, reasoning: null, imageOutput: null, fileInput: true, embedding: null },
        thinkingLevels: ['low', 'medium', 'high'], thinkingToggleable: true, thinkingDefaultOn: false, thinkingDefaultLevel: null,
      },
    ])
    const groups = buildProviderGroups(facts.providers, facts.prefs, facts.catalog, null)
    expect(groups.map((g) => [g.id, g.provider, g.models.map((m) => m.model)])).toEqual([['fake', '假服务商', ['fake-1', 'fake-counted']]])
  })

  it('只有按量付费又明确标价 0 的才算免费:套餐内、自定义端点没填价、价格不知道的都不算', () => {
    const card = (price: number, estimated: ModelCard['estimated'] = []): ModelCard => ({ providerId: 'p', id: 'm', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: price, output: price }, tokenizer: null, thinking: { levels: ['off'], default: 'off', configured: null }, inputs: { image: false, document: false }, tools: true, imageOutput: false, source: 'builtin', estimated })
    const read = (...args: Parameters<typeof catalogModelOf>) => { const { pricing, free } = catalogModelOf(...args); return { pricing, free } }
    expect(read(card(0), 'metered')).toEqual({ pricing: { input: 0, output: 0 }, free: true })
    expect(read(card(2), 'metered')).toEqual({ pricing: { input: 2, output: 2 } })
    expect(read(card(0, ['price']), 'metered')).toEqual({ pricing: null })
    expect(read(card(0), 'plan')).toEqual({ pricing: null })
    expect(read(card(0), 'unpriced')).toEqual({ pricing: null })
    expect(read(card(2), 'unpriced')).toEqual({ pricing: { input: 2, output: 2 } })
  })

  it('同一家的几种接法(family 相同)挨着、共一个组头写家名,主业以外那几位的行上挂它自己的名字;家名取 id 就是家名的那一位', () => {
    const card = (id: string, name: string, family: string): ProviderCard => ({ id, name, family, balance: false, billing: 'metered', settings: null, capabilities: { tools: true, reasoning: true, imageOutput: false }, enabled: true })
    const providers = [card('plan', '某某订阅', 'acme'), card('solo', '单家', 'solo'), card('acme', 'Acme', 'acme')]
    expect(providerOptionsOf(providers)).toEqual([
      { id: 'acme', name: 'Acme', section: 'acme' },
      { id: 'plan', name: 'Acme', section: 'acme', tag: '某某订阅' },
      { id: 'solo', name: '单家' },
    ])
    expect(providerOptionsOf([card('plan', '某某订阅', 'acme')])).toEqual([{ id: 'plan', name: '某某订阅' }])
    const model = (providerId: string, id: string): ModelCard => ({ ...cardsOf(() => null)[0]!, providerId, id })
    const facts = modelsFactsOf({ providers, models: [model('plan', 'p1'), model('acme', 'a1'), model('solo', 's1')] })
    const groups = buildProviderGroups(facts.providers, facts.prefs, facts.catalog, null)
    expect(groups.map((g) => [g.id, g.provider, g.section ?? null, g.tag ?? null])).toEqual([
      ['acme', 'Acme', 'acme', null],
      ['plan', 'Acme', 'acme', '某某订阅'],
      ['solo', '单家', null, null],
    ])
  })

  it('这个工作区记着的新会话那一型补成「默认那一家」;目录里没有那一型就当没记', () => {
    const facts = modelsFactsOf({ providers: PROVIDERS, models: cardsOf(() => null) })
    expect(withNewSessionDefault(facts.prefs, undefined)).toBe(facts.prefs)
    const chosen = withNewSessionDefault(facts.prefs, { providerId: 'fake', modelId: 'fake-counted' })
    expect(defaultSelectionOf(chosen)).toEqual({ provider: 'fake', model: 'fake-counted' })
    expect(withNewSessionDefault(facts.prefs, { providerId: 'fake', modelId: 'gone' })).toBe(facts.prefs)
    expect(withNewSessionDefault(facts.prefs, { providerId: 'nobody', modelId: 'x' })).toBe(facts.prefs)
  })

  it('后端说了勾哪些:只列勾上的、记着的那一型没勾就用这一家的默认;没钥匙的那一家不列,但会话正在用的那一型照旧在;老后端没这几格就照旧全列', () => {
    const row = { providerId: 'fake', enabled: true, listed: null, baseUrl: null, configured: true, ready: true, models: ['fake-counted'], defaultModel: 'fake-counted' }
    const list = { providers: PROVIDERS, models: cardsOf(() => null) }
    const facts = modelsFactsOf(list, [row])
    const shownIn = (one: typeof facts, current: { provider: string; model: string } | null = null) => buildProviderGroups(one.providers, one.prefs, one.catalog, current).map((g) => [g.id, g.models.map((m) => m.model)])
    expect(shownIn(facts)).toEqual([['fake', ['fake-counted']]])
    expect(facts.catalog.fake).toHaveLength(2)
    expect(defaultSelectionOf(withNewSessionDefault(facts.prefs, { providerId: 'fake', modelId: 'fake-1' }))).toEqual({ provider: 'fake', model: 'fake-counted' })
    const noKey = modelsFactsOf(list, [{ ...row, ready: false }])
    expect(shownIn(noKey)).toEqual([])
    expect(shownIn(noKey, { provider: 'fake', model: 'fake-1' })).toEqual([['fake', ['fake-1']]])
    const older = { providerId: 'fake', enabled: true, baseUrl: null } as unknown as typeof row
    expect(shownIn(modelsFactsOf(list, [older]))).toEqual([['fake', ['fake-1', 'fake-counted']]])
  })

  it('这个空间给它配的档进窄投影,思考态照它写:没配 = 模型缺省(关),配了「高」= 开着、高、用户设过', () => {
    const plain = modelsFactsOf({ providers: PROVIDERS, models: cardsOf(() => null) })
    const counted = plain.catalog.fake[1]
    expect(thinkingStateOf(counted, plain.prefs.configs.fake, 'fake-counted')).toMatchObject({ supported: true, on: false, level: null, explicit: false, levels: ['low', 'medium', 'high'], toggleable: true })
    expect(thinkingStateOf(plain.catalog.fake[0], plain.prefs.configs.fake, 'fake-1').supported).toBe(false)

    const high = modelsFactsOf({ providers: PROVIDERS, models: cardsOf((id) => (id === 'fake-counted' ? 'high' : null)) })
    expect(high.prefs.configs.fake.thinking).toEqual({ 'fake-counted': true })
    expect(high.prefs.configs.fake.thinkingEffort).toEqual({ 'fake-counted': 'high' })
    expect(thinkingStateOf(counted, high.prefs.configs.fake, 'fake-counted')).toMatchObject({ on: true, level: 'high', explicit: true })

    const off = withModelThinking(high, 'fake', 'fake-counted', 'off')
    expect(thinkingStateOf(counted, off.prefs.configs.fake, 'fake-counted')).toMatchObject({ on: false, level: null, explicit: true })
    expect(withModelThinking(high, 'fake', 'fake-counted', null).prefs.configs.fake).toMatchObject({ thinking: {}, thinkingEffort: {} })
    expect(withModelThinking(high, 'nobody', 'x', 'high')).toBe(high)
  })

  it('厂商的档名原样进阶梯;只有开关的模型画开 / 关,配了「开」= 开着、不带强度', () => {
    const cards = (levels: ThinkingLevel[], fallback: ThinkingLevel, configured: ThinkingLevel | null) =>
      cardsOf(() => configured).map((card) => (card.id === 'fake-counted' ? { ...card, thinking: { levels, default: fallback, configured } } : card))
    const stateOf = (levels: ThinkingLevel[], fallback: ThinkingLevel, configured: ThinkingLevel | null) => {
      const facts = modelsFactsOf({ providers: PROVIDERS, models: cards(levels, fallback, configured) })
      return thinkingStateOf(facts.catalog.fake[1], facts.prefs.configs.fake, 'fake-counted')
    }
    expect(stateOf(['off', 'low', 'high', 'max'], 'high', 'max')).toMatchObject({ supported: true, on: true, level: 'max', levels: ['low', 'high', 'max'], toggleable: true })
    expect(stateOf(['minimal', 'low', 'high', 'xhigh'], 'high', null)).toMatchObject({ on: true, level: 'high', levels: ['minimal', 'low', 'high', 'xhigh'], toggleable: false })
    expect(stateOf(['off', 'on'], 'on', null)).toMatchObject({ supported: true, on: true, level: null, explicit: false, levels: [], toggleable: true })
    expect(stateOf(['off', 'on'], 'on', 'on')).toMatchObject({ on: true, level: null, explicit: true })
    expect(stateOf(['off', 'on'], 'on', 'off')).toMatchObject({ on: false, explicit: true })
  })
})


describe('NextModelsBackend', () => {
  beforeEach(() => {
    useNotifyStore.setState({ items: [] })
  })

  it('切模型:session.configure 带这条会话与那一对;对账 = 把环境再问一次', async () => {
    const server = fakeServer()
    const { backend } = backendOver(server)
    await backend.tasks.query.get('s1').ensure()
    expect(backend.tasks.query.get('s1').get().data?.settings?.modelId).toBe('fake-1')

    await backend.setSessionModel('s1', 'fake', 'fake-counted')
    expect(server.calls.configure).toEqual([{ sessionId: 's1', set: { model: { providerId: 'fake', modelId: 'fake-counted' } } }])
    await backend.confirmSessionModel('s1')
    expect(backend.tasks.query.get('s1').get().data?.settings?.modelId).toBe('fake-counted')
    expect(server.calls.describe).toEqual(['s1', 's1'])
  })

  it('切档位:models.setThinking 写会话所在的空间、按模型记;乐观补丁当场上屏,成了换成后端答的那张卡', async () => {
    const server = fakeServer()
    const { backend } = backendOver(server)
    await backend.lists.get('s2').ensure()
    let release!: () => void
    server.state.holdThinking = new Promise<void>((resolve) => (release = resolve))

    const writing = backend.setThinking({ provider: 'fake', model: 'fake-counted', spaceId: 's2' }, 'high', '')
    await tick()
    expect(server.calls.setThinking).toEqual([{ providerId: 'fake', modelId: 'fake-counted', level: 'high', spaceId: 's2' }])
    expect(backend.thinkingMutation.isPending('s2\u0000fake\u0000fake-counted')).toBe(true)
    expect(backend.lists.get('s2').get().data?.prefs.configs.fake.thinkingEffort).toEqual({ 'fake-counted': 'high' })
    release()
    await writing
    expect(backend.thinkingMutation.isPending('s2\u0000fake\u0000fake-counted')).toBe(false)
    expect(backend.lists.get('s2').get().data?.prefs.configs.fake).toMatchObject({ thinking: { 'fake-counted': true }, thinkingEffort: { 'fake-counted': 'high' } })
    await backend.lists.get('default').ensure()
    expect(backend.lists.get('default').get().data?.prefs.configs.fake.thinking).toEqual({})
  })

  it('切档位被拒:回滚到原来那一档 + 通知带后端原话;厂商的档名原样发(只有开关的发 on)', async () => {
    const server = fakeServer()
    const { backend } = backendOver(server)
    await backend.lists.get('s2').ensure()
    server.state.thinkingError = '这个模型没有声明这一档思考'
    await backend.setThinking({ provider: 'fake', model: 'fake-counted', spaceId: 's2' }, 'medium', '')
    expect(backend.lists.get('s2').get().data?.prefs.configs.fake.thinking).toEqual({})
    const items = useNotifyStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ level: 'warn', body: '这个模型没有声明这一档思考' })

    await backend.setThinking({ provider: 'fake', model: 'fake-counted', spaceId: 's2' }, 'on', '')
    expect(server.calls.setThinking.map((call) => call.level)).toEqual(['medium', 'on'])
  })

  it('设置变了重读:信号 task.changed 与记录 session/configured 都让有人在看的那一格后台补拉;别的会话不建格', async () => {
    const server = fakeServer()
    const { backend, feed } = backendOver(server)
    await backend.start()
    const env = backend.tasks.query.get('s1')
    const off = env.subscribe(() => undefined)
    await env.ensure()
    expect(env.get().data?.settings?.modelId).toBe('fake-1')

    server.state.env.set('s1', { providerId: 'fake', modelId: 'fake-counted', spaceId: 's2' })
    feed.signal('task.changed', { id: 's1' })
    await waitFor(() => expect(env.get().data?.settings?.modelId).toBe('fake-counted'))

    server.state.env.set('s1', { providerId: 'fake', modelId: 'fake-1', spaceId: 's2' })
    feed.record('s1', 'session/configured')
    await waitFor(() => expect(env.get().data?.settings?.modelId).toBe('fake-1'))

    feed.signal('task.changed', { id: 'other' })
    feed.record('other', 'session/configured')
    expect(backend.tasks.query.keys()).toEqual(['s1'])
    off()
    backend.reset()
  })

  it('settings.changed 让那个空间的目录标脏重拉;流断过又接上整族标脏', async () => {
    const server = fakeServer()
    const { backend, feed } = backendOver(server)
    await backend.start()
    const list = backend.lists.get('s2')
    const off = list.subscribe(() => undefined)
    await list.ensure()
    const before = server.calls.list.length

    server.state.configured.set('s2/fake-counted', 'low')
    feed.signal('settings.changed', { id: 'models', keys: ['thinking'], spaceId: 's2' })
    await waitFor(() => expect(list.get().data?.prefs.configs.fake.thinkingEffort).toEqual({ 'fake-counted': 'low' }))
    expect(server.calls.list.length).toBe(before + 1)

    feed.ready(false)
    await waitFor(() => expect(server.calls.list.length).toBe(before + 2))
    off()
    backend.reset()
  })
})


describe('models-source 在新后端下', () => {
  let server: ReturnType<typeof fakeServer>

  beforeEach(() => {
    server = fakeServer()
    useNotifyStore.setState({ items: [] })
    connectNext({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch: server.fetch, follow: null })
    settleBackendKind('next')
  })

  afterEach(() => {
    cleanup()
    useModelsSource.getState().reset()
    settleBackendKind('legacy')
    resetNextConnection()
  })

  it('药丸读会话的环境:卡片上没记模型也写得出后端的缺省那一对,选择对象带上会话所在的空间;窗口取那个空间的模型卡', async () => {
    const { result } = renderHook(() => {
      const selection = useCurrentModelSelection('s1')
      return { selection, window: useModelWindow(selection) }
    })
    await waitFor(() => expect(result.current.selection).toEqual({ provider: 'fake', model: 'fake-1', spaceId: 's2' }))
    await waitFor(() => expect(result.current.window).toBe(8_000))
    expect(server.calls.list).toContainEqual({ spaceId: 's2' })
  })

  it('切模型:立牌 → session.configure → 环境追上 → 撤牌,药丸不闪回旧模型', async () => {
    const { result } = renderHook(() => useCurrentModelSelection('s1'))
    await waitFor(() => expect(result.current?.model).toBe('fake-1'))
    const seen: string[] = []
    const off = useModelsSource.subscribe((state) => {
      seen.push(state.optimistic.s1?.model ?? '-')
    })
    await act(async () => {
      await useModelsSource.getState().selectModel('s1', 'fake', 'fake-counted')
    })
    off()
    expect(server.calls.configure).toEqual([{ sessionId: 's1', set: { model: { providerId: 'fake', modelId: 'fake-counted' } } }])
    expect(seen).toEqual(['fake-counted', '-'])
    expect(result.current).toEqual({ provider: 'fake', model: 'fake-counted', spaceId: 's2' })
    expect(useModelsSource.getState().optimistic).toEqual({})
  })

  it('会话里切档位:只改这个会话、不动模型的缺省,药丸上的档跟着换(高);没成就退回去', async () => {
    server.state.env.set('s1', { providerId: 'fake', modelId: 'fake-counted', spaceId: 's2' })
    server.state.env.set('other', { providerId: 'fake', modelId: 'fake-counted', spaceId: 's2' })
    const { result } = renderHook(() => {
      const selection = useCurrentModelSelection('s1')
      return { selection, thinking: useThinkingState(selection), other: useThinkingState(useCurrentModelSelection('other')) }
    })
    await waitFor(() => expect(result.current.thinking).toMatchObject({ supported: true, on: false }))
    await act(async () => {
      await useModelsSource.getState().setThinking(result.current.selection!, 'high', 's1')
    })
    expect(server.calls.configure).toEqual([{ sessionId: 's1', set: { thinking: 'high' } }])
    expect(server.calls.setThinking).toEqual([])
    expect(result.current.thinking).toMatchObject({ on: true, level: 'high', explicit: true })
    expect(result.current.other).toMatchObject({ on: false })
    server.state.thinkingError = '坏了'
    await act(async () => {
      await useModelsSource.getState().setThinking(result.current.selection!, 'low', 's1')
    })
    expect(result.current.thinking).toMatchObject({ level: 'high' })
  })

  it('还没建会话的草稿里切档位:写这个模型在当前空间的缺省', async () => {
    await useModelsSource.getState().setThinking({ provider: 'fake', model: 'fake-counted', spaceId: 's2' }, 'high')
    expect(server.calls.setThinking).toEqual([{ providerId: 'fake', modelId: 'fake-counted', level: 'high', spaceId: 's2' }])
    expect(server.calls.configure).toEqual([])
  })

  it('选中即默认:记进本机这个工作区那一格(不发请求);草稿态的药丸随之写这一型', async () => {
    useNewSessionModels.setState({ bySpace: {} })
    const { result } = renderHook(() => useCurrentModelSelection(''))
    await waitFor(() => expect(server.calls.list.length).toBeGreaterThan(0))
    await act(async () => {
      await useModelsSource.getState().rememberDefault('fake', 'fake-counted')
    })
    expect(server.calls.configure).toEqual([])
    expect(useNotifyStore.getState().items).toEqual([])
    expect(useNewSessionModels.getState().bySpace.default).toEqual({ providerId: 'fake', modelId: 'fake-counted' })
    await waitFor(() => expect(result.current).toMatchObject({ provider: 'fake', model: 'fake-counted' }))
    useNewSessionModels.setState({ bySpace: {} })
  })
})

describe('扩展换了这个会话的模型', () => {
  const row = (key: string, kind: string, label: string, note: string | null) => ({ key, label: key, value: null, summary: '', source: { kind, label }, note })

  it('设置行说是扩展换的才算;用户亲手选过的写出选的是哪个', () => {
    expect(takenOverOf([row('model', 'extension', '省钱', '你选的是 贵的'), row('thinking', 'model', '模型的', null)], '贵的')).toEqual({ takenOver: { model: { by: '省钱', picked: '贵的' } } })
    expect(takenOverOf([row('model', 'extension', '省钱', null), row('thinking', 'extension', '省钱', null)], '缺省的')).toEqual({ takenOver: { model: { by: '省钱', picked: null }, thinking: { by: '省钱' } } })
    expect(takenOverOf([row('model', 'own', '会话自己填的', null)], '贵的')).toEqual({})
    expect(takenOverOf(null, null)).toEqual({})
  })
})
