import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import { appendable, type SessionTask, type SettingsStage, type TaskIdentity, type TaskSettings, type Settle, type ToolCallAfter, type ToolCallBefore, type TurnBlock, type TurnSetup, type View } from '@onething/contract/stages'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { Storage } from '@onething/backend-next/storage'
import { ExtensionHost, StageTransformError, defineExtension, type ExtensionCollections, type ExtensionDefinition, type ExtensionTier, type StageContext } from '../extension.js'

const ctx = (): StageContext => ({ sessionId: 's', spaceId: 'default', runId: 'r', providerId: 'p', signal: new AbortController().signal, log: noopLogger })
const identity: TaskIdentity = { id: 's', parentId: null, spaceId: 'default', kind: 'chat', ordinal: null, channel: null }
const settings = (): SettingsStage => ({
  identity, ext: {}, own: {}, model: { providerId: 'p', modelId: 'm' }, executor: 'local', systemPrompt: { mode: 'compose' }, flags: {}, presets: {}, requiredTools: appendable(),
})
const taskSettings = (): TaskSettings => ({ workdir: null, yolo: false, providerId: 'p', modelId: 'm', thinking: null, executor: 'local', systemPrompt: { mode: 'compose' }, flags: {}, tools: [], toolNames: [], values: {} })
const task = (): SessionTask => ({ identity, settings: taskSettings(), open: { calls: [], names: [] }, memory: { system: [], turn: [] }, ext: {}, inputsHash: 'h' })
const setup = (): TurnSetup => ({
  runId: 'r', sessionId: 's', branchId: 'main', userMessage: { id: 'm', content: '', source: 'user' }, task: task(), isFirstInSession: true,
  override: {}, askPolicy: { wait: 'forever', unanswered: 'ask-again' }, reject: null, promptEphemeral: appendable<TurnBlock>(),
})
const settle = (): Settle => ({ runId: 'r', outcome: 'completed', lastAssistantText: null, usage: { inputTokens: 0, outputTokens: 0 }, requests: 1 })
const toolCall = (): ToolCallBefore => ({ runId: 'r', id: 't1', toolId: 'bash', args: {}, veto: null })
const view = (): View => ({ runId: 'r', messages: [], hide: appendable<string>(), replace: {} })

const ext = (id: string, activate: ExtensionDefinition['activate']) => defineExtension({ manifest: { id, name: id, version: '0', description: id }, activate })

interface HealthSignal { readonly id: string; readonly tier: ExtensionTier; readonly change: string; readonly surface: string | null; readonly until: number | null; readonly reason: string | null }

let root: string
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-ext-health-')) })
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

async function world(tier: ExtensionTier, definitions: ExtensionDefinition[], clock: ManualClock = createManualClock()) {
  const signals: HealthSignal[] = []
  const store = new Storage({ root, log: noopLogger })
  await store.ensureLayout()
  const host = new ExtensionHost({ clock, log: noopLogger, store, signals: { emit: (name, payload) => { if (name === 'extension.health') signals.push(payload as HealthSignal) } } })
  host.load(definitions, tier)
  await host.activateAll()
  return { host, signals, clock }
}

const healthBook = async (): Promise<unknown> => JSON.parse(await fs.readFile(path.join(root, 'extension-health.json'), 'utf8'))

describe('熔断账:builtin', () => {
  it('同一阶段连败 3 次 → 那一面短路 60 秒(第 4 次不调用、保持原值)→ 到点半开、成了清账;进出短路各一条 extension.health', async () => {
    const calls = { count: 0, failing: true }
    const { host, signals, clock } = await world('builtin', [ext('flaky', (api) => {
      api.stages.transform('turnSetup', () => {
        calls.count += 1
        if (calls.failing) throw new Error('坏了')
        return { askPolicy: { wait: 1, unanswered: 'reject' as const } }
      })
    })])
    for (let i = 0; i < 3; i++) await host.transform('turnSetup', setup(), ctx())
    expect(host.list()[0]).toMatchObject({ status: 'active', health: { state: 'degraded', surfaces: [{ surface: 'transform:turnSetup', failures: 3, openUntil: 60_000 }], reason: expect.stringMatching(/连续失败 3 次.*坏了/) } })
    expect((await host.transform('turnSetup', setup(), ctx())).askPolicy).toEqual(setup().askPolicy)
    expect(calls.count).toBe(3)
    clock.advance(60_000)
    calls.failing = false
    expect((await host.transform('turnSetup', setup(), ctx())).askPolicy).toEqual({ wait: 1, unanswered: 'reject' })
    expect(calls.count).toBe(4)
    expect(host.list()[0]).toMatchObject({ status: 'active', health: { state: 'ok', surfaces: [], reason: null }, replacedBy: null })
    expect(signals).toEqual([
      { id: 'flaky', tier: 'builtin', change: 'shorted', surface: 'transform:turnSetup', until: 60_000, reason: expect.stringMatching(/坏了/) },
      { id: 'flaky', tier: 'builtin', change: 'recovered', surface: 'transform:turnSetup', until: null, reason: null },
    ])
  })

  it('半开那一次又败 → 当场再短路 60 秒;连败中间成功一次就清零;败多少次都不停用', async () => {
    const plan: boolean[] = [false, false, true, false, false, false, false]
    const calls = { count: 0 }
    const { host, signals, clock } = await world('builtin', [ext('flaky', (api) => {
      api.stages.observe('settle', () => {
        const ok = plan[calls.count] ?? false
        calls.count += 1
        if (!ok) throw new Error(`第 ${calls.count} 次`)
      })
    })])
    for (let i = 0; i < 5; i++) host.observe('settle', settle(), ctx())
    await host.settled()
    expect(calls.count).toBe(5)
    expect(host.list()[0]?.health).toMatchObject({ state: 'ok', surfaces: [{ surface: 'observe:settle', failures: 2, openUntil: null }] })
    host.observe('settle', settle(), ctx())
    host.observe('settle', settle(), ctx())
    await host.settled()
    expect(calls.count).toBe(6)
    expect(host.list()[0]?.health.surfaces).toEqual([{ surface: 'observe:settle', failures: 3, openUntil: 60_000 }])
    clock.advance(60_000)
    host.observe('settle', settle(), ctx())
    await host.settled()
    expect(calls.count).toBe(7)
    expect(host.list()[0]).toMatchObject({ status: 'active', health: { state: 'degraded', surfaces: [{ surface: 'observe:settle', failures: 4, openUntil: 120_000 }] } })
    expect(signals.map((s) => [s.change, s.until])).toEqual([['shorted', 60_000], ['shorted', 120_000]])
  })

  it('短路时的行为与阶段的 onFail 一致:toolCall.before 照样否决(不调用),view 照样整次失败', async () => {
    const calls = { review: 0, view: 0 }
    const { host } = await world('builtin', [
      ext('reviewer', (api) => { api.stages.transform('toolCall.before', () => { calls.review += 1; throw new Error('审不了') }) }),
      ext('viewer', (api) => { api.stages.transform('view', () => { calls.view += 1; throw new Error('看不了') }) }),
    ])
    for (let i = 0; i < 3; i++) {
      expect((await host.transform('toolCall.before', toolCall(), ctx())).veto?.reason).toMatch(/审不了/)
      await expect(host.transform('view', view(), ctx())).rejects.toBeInstanceOf(StageTransformError)
    }
    expect((await host.transform('toolCall.before', toolCall(), ctx())).veto).toEqual({ by: 'reviewer', reason: '审查没有放行:扩展 reviewer 的 transform:toolCall.before 在熔断中' })
    await expect(host.transform('view', view(), ctx())).rejects.toThrow(/viewer.*在熔断中/)
    expect(calls).toEqual({ review: 3, view: 3 })
  })

  it('超预算算失败:settings 的同步变换超 50ms 三次就短路', async () => {
    const clock = createManualClock()
    const { host } = await world('builtin', [ext('slow', (api) => { api.stages.transform('settings', () => { clock.advance(51); return { flags: { slow: true } } }) })], clock)
    for (let i = 0; i < 3; i++) expect(host.transformSync('settings', settings(), ctx()).flags).toEqual({})
    expect(host.list()[0]?.health).toMatchObject({ state: 'degraded', surfaces: [{ surface: 'transform:settings', failures: 3 }], reason: expect.stringMatching(/超过预算 50ms/) })
  })
})

describe('熔断账:user / dev', () => {
  it('user:每轮都跑的面三振 → 整只停用(登记撤销、onDispose 跑过)并落盘;新起一个宿主读账,这只直接 inactive 带原因', async () => {
    const disposed: string[] = []
    const plugin = ext('plugin', (api) => {
      api.stages.transform('settings', () => { throw new Error('坏了') })
      api.onDispose(() => { disposed.push('plugin') })
    })
    const { host, signals } = await world('user', [plugin])
    for (let i = 0; i < 4; i++) host.transformSync('settings', settings(), ctx())
    await host.settled()
    const reason = expect.stringMatching(/transform:settings 连续失败 3 次.*坏了/)
    expect(host.list()[0]).toMatchObject({ tier: 'user', status: 'inactive', reason, health: { state: 'disabled', reason } })
    expect(disposed).toEqual(['plugin'])
    expect(signals.map((s) => [s.change, s.surface])).toEqual([['disabled', 'transform:settings']])
    expect(await healthBook()).toEqual({ version: 1, disabled: { plugin: { reason, at: 0 } } })

    const restarted = await world('user', [plugin])
    expect(restarted.host.list()[0]).toMatchObject({ status: 'inactive', reason, health: { state: 'disabled', reason } })
    expect(disposed).toEqual(['plugin'])
    expect(restarted.host.transformSync('settings', settings(), ctx()).executor).toBe('local')
  })

  it.each(['toolCall.before', 'toolCall.after'] as const)('user:%s 三振只歇 60 秒,不停用整只;到点又能用', async (stage) => {
    const calls = { before: 0, broken: true }
    const { host, clock } = await world('user', [ext('guard', (api) => {
      api.stages.transform(stage, () => {
        calls.before += 1
        if (calls.broken) throw new Error('坏了')
        return undefined
      })
    })])
    const after: ToolCallAfter = { runId: 'r', id: 't1', toolId: 'bash', args: {}, effects: [], decision: 'allow', result: { text: '好' }, ok: true, notes: appendable() }
    const pass = () => (stage === 'toolCall.before' ? host.transform(stage, toolCall(), ctx()) : host.transform(stage, after, ctx()))
    for (let i = 0; i < 4; i++) await pass()
    expect(calls.before).toBe(3)
    expect(host.list()[0]).toMatchObject({ status: 'active', health: { state: 'degraded' } })
    if (stage === 'toolCall.before') expect((await host.transform(stage, toolCall(), ctx())).veto).toMatchObject({ by: 'guard' })
    calls.broken = false
    await clock.advance(60_000)
    const passed = await pass()
    expect(calls.before).toBe(4)
    if ('veto' in passed) expect(passed.veto).toBeNull()
    expect(host.list()[0]).toMatchObject({ status: 'active', health: { state: 'ok' } })
  })

  it('user:契约路由答 5xx 三振只短路路由(答 EXTENSION_UNAVAILABLE、不进路由),别的面照跑;60 秒后半开照常进路由', async () => {
    const calls = { route: 0 }
    const mounted: Hono[] = []
    const clock = createManualClock()
    const store = new Storage({ root, log: noopLogger })
    const host = new ExtensionHost({ clock, log: noopLogger, store })
    host.bindCollections({ http: { mount: (routes: Hono) => { mounted.push(routes) } } } as unknown as ExtensionCollections)
    host.load([ext('plugin', (api) => {
      const routes = new Hono()
      routes.post('/api/plugin/boom', () => { calls.route += 1; throw new Error('炸了') })
      api.http.mount(routes)
      api.stages.transform('settings', () => ({ flags: { plugin: true } }))
    })], 'user')
    await host.activateAll()
    const app = new Hono()
    app.onError((err, c) => (err instanceof ContractError ? c.json({ error: { code: err.code } }, 400) : c.json({ error: { code: 'INTERNAL' } }, 500)))
    for (const routes of mounted) app.route('/', routes)
    const post = () => app.request('/api/plugin/boom', { method: 'POST' })
    for (let i = 0; i < 3; i++) expect((await post()).status).toBe(500)
    const shorted = await post()
    expect([shorted.status, await shorted.json()]).toEqual([400, { error: { code: 'EXTENSION_UNAVAILABLE' } }])
    expect(calls.route).toBe(3)
    expect(host.list()[0]).toMatchObject({ status: 'active', health: { state: 'degraded', surfaces: [{ surface: 'http', failures: 3, openUntil: 60_000 }] } })
    expect(host.transformSync('settings', settings(), ctx()).flags).toEqual({ plugin: true })
    clock.advance(60_000)
    expect((await post()).status).toBe(500)
    expect(calls.route).toBe(4)
  })

  it('enable 清掉熔断账、删掉落盘那一行、重新激活;内置扩展答 EXTENSION_NOT_DISABLED,没有的答 EXTENSION_NOT_FOUND', async () => {
    const state = { failing: true, seen: 0 }
    const { host, signals } = await world('user', [ext('plugin', (api) => {
      api.stages.observe('settle', () => {
        if (state.failing) throw new Error('坏了')
        state.seen += 1
      })
    })])
    host.load([ext('core-thing', () => {})], 'builtin')
    await host.activateAll()
    for (let i = 0; i < 3; i++) host.observe('settle', settle(), ctx())
    await host.settled()
    expect(host.list()[0]?.status).toBe('inactive')
    state.failing = false
    expect(await host.enable('plugin')).toEqual({ id: 'plugin', name: 'plugin', provider: false, tier: 'user', status: 'active', reason: null, health: { state: 'ok', surfaces: [], reason: null }, replacedBy: null })
    expect(await healthBook()).toEqual({ version: 1, disabled: {} })
    host.observe('settle', settle(), ctx())
    await host.settled()
    expect(state.seen).toBe(1)
    expect(signals.map((s) => s.change)).toEqual(['disabled', 'enabled'])
    await expect(host.enable('core-thing')).rejects.toMatchObject({ code: 'EXTENSION_NOT_DISABLED', message: expect.stringMatching(/内置扩展从不被熔断停用/) })
    await expect(host.enable('plugin')).rejects.toMatchObject({ code: 'EXTENSION_NOT_DISABLED' })
    await expect(host.enable('ghost')).rejects.toMatchObject({ code: 'EXTENSION_NOT_FOUND' })
  })

  it('user:超预算算失败 —— turnSetup 的变换挂住超过 2 秒三次,整只停用', async () => {
    const clock = createManualClock()
    const { host } = await world('user', [ext('hang', (api) => { api.stages.transform('turnSetup', () => new Promise(() => {})) })], clock)
    for (let i = 0; i < 3; i++) {
      const pending = host.transform('turnSetup', setup(), ctx())
      clock.advance(2_001)
      await pending
    }
    await host.settled()
    expect(host.list()[0]).toMatchObject({ status: 'inactive', health: { state: 'disabled', reason: expect.stringMatching(/transform:turnSetup.*超过预算 2000ms/) } })
  })

  it('dev:同 user 三振整只停用,但不落盘;重起宿主照常激活', async () => {
    const plugin = ext('plugin', (api) => { api.stages.observe('request.after', () => { throw new Error('坏了') }) })
    const { host } = await world('dev', [plugin])
    const after = { runId: 'r', index: 0, providerId: 'p', modelId: 'm', purpose: 'turn', params: {}, usage: { inputTokens: 0, outputTokens: 0 }, finish: 'stop' as const, error: null }
    for (let i = 0; i < 3; i++) host.observe('request.after', after, ctx())
    await host.settled()
    expect(host.list()[0]).toMatchObject({ tier: 'dev', status: 'inactive', health: { state: 'disabled' } })
    await expect(fs.access(path.join(root, 'extension-health.json'))).rejects.toThrow()
    const restarted = await world('dev', [plugin])
    expect(restarted.host.list()[0]).toMatchObject({ status: 'active', health: { state: 'ok' } })
  })

  it('落盘的账坏了:当作空账,扩展照常激活', async () => {
    await fs.writeFile(path.join(root, 'extension-health.json'), '{"version": 9}')
    const { host } = await world('user', [ext('plugin', () => {})])
    expect(host.list()[0]?.status).toBe('active')
  })
})
