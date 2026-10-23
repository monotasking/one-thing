import { describe, expect, it } from 'vitest'
import { appendable, type SessionEnvironment, type ToolCallBefore, type TurnBlock } from '@onething/contract/stages'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { ExtensionConflictError, ExtensionHost, ExtensionLoadError, StageTransformError, defineExtension, type ExtensionDefinition, type StageContext } from '../extension.js'

const ctx = (): StageContext => ({ sessionId: 's', spaceId: 'default', runId: 'r', signal: new AbortController().signal, log: noopLogger })
const environment = (): SessionEnvironment => ({
  sessionId: 's', spaceId: 'default', kind: 'chat', workdir: null, parentSessionId: null, ordinal: null, channel: null, yolo: false, background: [], ext: {}, inputsHash: 'h', providerId: 'p', modelId: 'm', thinking: null, executor: 'local',
  systemPrompt: { mode: 'compose' }, flags: {}, tools: [], promptSystem: appendable(), promptTurn: appendable(),
})
const toolCall = (): ToolCallBefore => ({ runId: 'r', id: 't1', toolId: 'bash', args: { cmd: 'rm -rf /' }, veto: null })

function host(definitions: ExtensionDefinition[], clock = createManualClock()) {
  const h = new ExtensionHost({ clock, log: noopLogger })
  h.load(definitions, 'builtin')
  return h
}

const ext = (id: string, activate: ExtensionDefinition['activate'], manifest: Partial<ExtensionDefinition['manifest']> = {}) =>
  defineExtension({ manifest: { id, name: id, version: '0', description: id, ...manifest }, activate })

describe('ExtensionHost 装载与激活', () => {
  it('id 不合法、重复、声明了不存在的阶段都在 load 时抛', () => {
    expect(() => host([ext('Bad_Id', () => {})])).toThrow(ExtensionLoadError)
    expect(() => host([ext('a', () => {}), ext('a', () => {})])).toThrow(/重复/)
    expect(() => host([ext('a', () => {}, { stages: { nope: {} } as never })])).toThrow(/不存在的阶段/)
  })

  it('按依赖先后激活;exports 经 api.extensions.use 拿到;deactivate 逆序跑 onDispose 并撤销登记', async () => {
    const events: string[] = []
    const h = host([
      ext('b', (api) => { events.push('b'); expect(api.extensions.use<{ answer: number }>('a').answer).toBe(42); api.onDispose(() => { events.push('dispose-b') }) }, { dependencies: ['a'] }),
      ext('a', (api) => { events.push('a'); api.onDispose(() => { events.push('dispose-a1') }); api.onDispose(() => { events.push('dispose-a2') }); return { answer: 42 } }),
    ])
    await h.activateAll()
    expect(events).toEqual(['a', 'b'])
    expect(h.list().map(({ id, status, reason }) => ({ id, status, reason }))).toEqual([{ id: 'b', status: 'active', reason: null }, { id: 'a', status: 'active', reason: null }])
    await h.dispose()
    expect(events).toEqual(['a', 'b', 'dispose-b', 'dispose-a2', 'dispose-a1'])
    expect(h.list().every((e) => e.status === 'inactive')).toBe(true)
  })

  it('requires 里有宿主没有的能力:不激活、状态 unmet 带原因;依赖它的也 unmet;宿主有就正常激活', async () => {
    const events: string[] = []
    const defs = [
      ext('voice', () => { events.push('voice') }, { requires: ['speechOutput'] }),
      ext('needs-voice', () => { events.push('needs-voice') }, { dependencies: ['voice'] }),
      ext('plain', () => { events.push('plain') }),
    ]
    const bare = host(defs)
    await bare.activateAll()
    expect(events).toEqual(['plain'])
    expect(bare.list().map(({ id, status, reason }) => ({ id, status, reason }))).toEqual([
      { id: 'voice', status: 'unmet', reason: '缺宿主能力:speechOutput' },
      { id: 'needs-voice', status: 'unmet', reason: '依赖没有激活:voice' },
      { id: 'plain', status: 'active', reason: null },
    ])
    const full = new ExtensionHost({ clock: createManualClock(), log: noopLogger, capabilities: ['speechOutput'] })
    full.load(defs, 'builtin')
    await full.activateAll()
    expect(full.list().map((e) => e.status)).toEqual(['active', 'active', 'active'])
  })

  it('view 相位:变换抛错整次分发抛 StageTransformError 带扩展名;没有固定预算;这一轮的中止传进变换的 ctx.signal', async () => {
    const clock = createManualClock()
    const h = host([
      ext('boom', (api) => { api.stages.transform('view', () => { throw new Error('坏了') }) }),
    ], clock)
    await h.activateAll()
    const view = { runId: 'r', messages: [], hide: appendable<string>(), replace: {}, compact: null }
    await expect(h.transform('view', view, ctx())).rejects.toBeInstanceOf(StageTransformError)
    await expect(h.transform('view', view, ctx())).rejects.toMatchObject({ name: 'StageTransformError', extensionId: 'boom', stage: 'view', message: expect.stringMatching(/boom.*view.*坏了/) })

    const seen: string[] = []
    const slow = host([
      ext('slow', (api) => { api.stages.transform('view', (_view, c) => new Promise((resolve) => { c.signal.addEventListener('abort', () => { seen.push('aborted'); resolve(undefined) }, { once: true }) })) }),
    ], clock)
    await slow.activateAll()
    const outer = new AbortController()
    const pending = slow.transform('view', view, { ...ctx(), signal: outer.signal })
    clock.advance(600_000)
    expect(seen).toEqual([])
    outer.abort()
    await pending
    expect(seen).toEqual(['aborted'])
    expect(clock.pendingTimers()).toBe(0)
  })

  it('有变换的相位也能观察:观察者在全部变换之后收到最终数据', async () => {
    const seen: string[] = []
    const h = host([
      ext('changer', (api) => { api.stages.transform('environment', () => ({ modelId: 'changed' })) }),
      ext('watcher', (api) => {
        api.stages.observe('environment', (env) => { seen.push(`env:${env.modelId}`) })
        api.stages.observe('request.before', (r) => { seen.push(`before:${r.modelId}:${r.params.maxTokens ?? '-'}`) })
      }),
      ext('clamper', (api) => { api.stages.transform('request.before', () => ({ params: { maxTokens: 7 } })) }),
    ])
    await h.activateAll()
    h.transformSync('environment', environment(), ctx())
    await h.transform('request.before', { runId: 'r', index: 0, providerId: 'p', modelId: 'm', system: '', messages: [], tools: [], params: {} }, ctx())
    await h.settled()
    expect(seen).toEqual(['env:changed', 'before:m:7'])
  })

  it('observe-only 的阶段不许 transform,登记时就抛', async () => {
    const h = host([ext('a', (api) => { (api.stages.transform as (s: string, f: unknown) => void)('request.after', () => undefined) })])
    await expect(h.activateAll()).rejects.toThrow(/只能 observe/)
  })
})

describe('ExtensionHost.transform', () => {
  it('按阶段顺序合并补丁;追加拼接;改了什么记进 recordStageChange', async () => {
    const changes: unknown[] = []
    const h = host([
      ext('later', (api) => { api.stages.transform('environment', () => ({ promptSystem: [{ id: 'later', text: '' }] })) }),
      ext('first', (api) => { api.stages.transform('environment', () => ({ promptSystem: [{ id: 'first', text: '' }], modelId: 'x' })) }, { stages: { environment: { before: ['later'] } } }),
    ])
    await h.activateAll()
    const out = await h.transform('environment', environment(), { ...ctx(), recordStageChange: (c) => changes.push(c) })
    expect(out.promptSystem.map((s) => s.id)).toEqual(['first', 'later'])
    expect(out.modelId).toBe('x')
    expect(changes).toEqual([
      { stage: 'environment', by: 'first', fields: ['promptSystem', 'modelId'] },
      { stage: 'environment', by: 'later', fields: ['promptSystem'] },
    ])
  })

  it('两只扩展写同一个标量:整次分发抛 ExtensionConflictError', async () => {
    const h = host([
      ext('a', (api) => { api.stages.transform('environment', () => ({ modelId: 'a' })) }),
      ext('b', (api) => { api.stages.transform('environment', () => ({ modelId: 'b' })) }),
    ])
    await h.activateAll()
    await expect(h.transform('environment', environment(), ctx())).rejects.toThrow(ExtensionConflictError)
  })

  it('一只扩展抛错或超时:保持上一只的值,别的扩展照常', async () => {
    const clock = createManualClock()
    const h = host([
      ext('boom', (api) => { api.stages.transform('turnSetup', () => { throw new Error('boom') }) }),
      ext('slow', (api) => { api.stages.transform('turnSetup', () => new Promise(() => {})) }),
      ext('fine', (api) => { api.stages.transform('turnSetup', () => ({ askPolicy: { wait: 1, unanswered: 'reject' as const } })) }),
    ], clock)
    await h.activateAll()
    const setup = { runId: 'r', sessionId: 's', branchId: 'main', userMessage: { id: 'm', content: '', source: 'user' }, environment: environment(), isFirstInSession: true, override: {}, askPolicy: { wait: 'forever' as const, unanswered: 'ask-again' as const }, reject: null, promptEphemeral: appendable<TurnBlock>() }
    const pending = h.transform('turnSetup', setup, ctx())
    await new Promise((resolve) => setImmediate(resolve))
    clock.advance(2_001)
    const out = await pending
    expect(out.askPolicy).toEqual({ wait: 1, unanswered: 'reject' })
  })

  it('toolCall.before 的扩展超时或抛错 = 否决,否决不会被丢掉', async () => {
    const clock = createManualClock()
    const h = host([
      ext('reviewer', (api) => { api.stages.transform('toolCall.before', () => new Promise(() => {})) }),
      ext('other', (api) => { api.stages.transform('toolCall.before', () => undefined) }),
    ], clock)
    await h.activateAll()
    const pending = h.transform('toolCall.before', toolCall(), ctx())
    await Promise.resolve()
    clock.advance(30_001)
    const out = await pending
    expect(out.veto?.by).toBe('reviewer')
    expect(out.veto?.reason).toMatch(/审查没有放行/)
  })

  it('补丁里有类型上没开放的字段:这只扩展的补丁整只作废,不抛', async () => {
    const h = host([ext('hack', (api) => { api.stages.transform('environment', () => ({ sessionId: 'x', modelId: 'y' }) as never) })])
    await h.activateAll()
    const out = await h.transform('environment', environment(), ctx())
    expect(out.sessionId).toBe('s')
    expect(out.modelId).toBe('m')
  })
})

describe('ExtensionHost.transformSync', () => {
  it('同步变换生效;返回 Promise 的不算;超预算的不算', async () => {
    const clock = createManualClock()
    const h = host([
      ext('sync', (api) => { api.stages.transform('environment', () => ({ flags: { sync: true } })) }),
      ext('async', (api) => { api.stages.transform('environment', () => Promise.resolve({ flags: { async: true } })) }),
      ext('slow', (api) => { api.stages.transform('environment', () => { clock.advance(51); return { flags: { slow: true } } }) }),
    ], clock)
    await h.activateAll()
    const out = h.transformSync('environment', environment(), ctx())
    expect(out.flags).toEqual({ sync: true })
  })
})

describe('ExtensionHost.observe', () => {
  it('不阻塞调用方;每只扩展自己的队列保序;一只抛错不影响别的', async () => {
    const seen: string[] = []
    const h = host([
      ext('a', (api) => { api.stages.observe('settle', async (data) => { await Promise.resolve(); seen.push(`a:${data.runId}`) }) }),
      ext('b', (api) => { api.stages.observe('settle', () => { throw new Error('boom') }) }),
    ])
    await h.activateAll()
    const settle = { runId: 'r1', outcome: 'completed' as const, lastAssistantText: null, usage: { inputTokens: 0, outputTokens: 0 }, requests: 1 }
    h.observe('settle', settle, ctx())
    h.observe('settle', { ...settle, runId: 'r2' }, ctx())
    expect(seen).toEqual([])
    await h.settled()
    expect(seen).toEqual(['a:r1', 'a:r2'])
  })
})
