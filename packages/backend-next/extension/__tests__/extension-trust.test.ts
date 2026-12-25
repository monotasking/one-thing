import { describe, expect, it } from 'vitest'
import { appendable, type SessionTask, type SettingsStage, type TaskIdentity, type TaskSettings, type TurnBlock, type TurnSetup } from '@onething/contract/stages'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger, type LogFields, type Logger } from '@onething/backend-next/logging'
import { ExtensionApiError, ExtensionHost, defineExtension, type ExtensionDefinition, type ExtensionTier, type StageContext } from '../extension.js'

const ctx = (): StageContext => ({ sessionId: 's', spaceId: 'default', runId: 'r', signal: new AbortController().signal, log: noopLogger })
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

const ext = (id: string, activate: ExtensionDefinition['activate'], manifest: Partial<ExtensionDefinition['manifest']> = {}) =>
  defineExtension({ manifest: { id, name: id, version: '0', description: id, ...manifest }, activate })

function recordingLogger(warnings: Array<{ msg: string; fields: LogFields | undefined }>): Logger {
  const logger: Logger = { debug: () => {}, info: () => {}, warn: (msg, fields) => { warnings.push({ msg, fields }) }, error: () => {}, child: () => logger }
  return logger
}

async function hostOf(tier: ExtensionTier, definitions: ExtensionDefinition[], log: Logger = noopLogger): Promise<ExtensionHost> {
  const host = new ExtensionHost({ clock: createManualClock(), log })
  host.load(definitions, tier)
  await host.activateAll()
  return host
}

describe('档位', () => {
  it('档位只来自 load 的参数,list 每行带上;清单里写了 tier 的整批装载就抛', () => {
    const host = new ExtensionHost({ clock: createManualClock(), log: noopLogger })
    expect(() => host.load([ext('sneaky', () => {}, { tier: 'builtin' } as never)], 'user')).toThrow(/清单不能自报/)
    host.load([ext('plain', () => {})], 'dev')
    host.load([ext('core-thing', () => {})], 'builtin')
    expect(host.list().map((row) => [row.id, row.tier])).toEqual([['plain', 'dev'], ['core-thing', 'builtin']])
  })

  it('user / dev 档绕过类型登记 view 的 transform 或 observe:激活就抛 ExtensionApiError;builtin 照常登记', async () => {
    const viewTransform = ext('view-transform', (api) => { (api.stages.transform as (stage: string, fn: () => undefined) => void)('view', () => undefined) })
    const viewObserve = ext('view-observe', (api) => { (api.stages.observe as (stage: string, fn: () => void) => void)('view', () => {}) })
    for (const tier of ['user', 'dev'] as const) {
      for (const definition of [viewTransform, viewObserve]) {
        const host = new ExtensionHost({ clock: createManualClock(), log: noopLogger })
        host.load([definition], tier)
        const activating = host.activateAll()
        await expect(activating).rejects.toBeInstanceOf(ExtensionApiError)
        await expect(activating).rejects.toThrow(/view 阶段只开给内置扩展/)
      }
    }
    const builtin = await hostOf('builtin', [viewTransform, viewObserve])
    expect(builtin.list().map((row) => row.status)).toEqual(['active', 'active'])
  })

  it('user / dev 档绕过类型调 sessions.history / compact(读写模型看到的历史,与 view 同一道门):抛 ExtensionApiError,碰不到会话', async () => {
    const calls: Array<Promise<unknown>> = []
    const reader = ext('history-reader', (api) => {
      const sessions = api.sessions as unknown as { history(id: string): Promise<unknown>; compact(id: string, compaction: object): Promise<void> }
      calls.push(sessions.history('s'), sessions.compact('s', { throughMessageId: 'm1', summary: '摘要', reason: 'manual', historySeq: 1 }))
    })
    for (const tier of ['user', 'dev'] as const) {
      calls.length = 0
      await hostOf(tier, [reader])
      expect(calls).toHaveLength(2)
      for (const call of calls) {
        await expect(call).rejects.toBeInstanceOf(ExtensionApiError)
        await expect(call).rejects.toThrow(/view 阶段只开给内置扩展/)
      }
    }
  })

  it('user 档的补丁写了 executor / systemPrompt / reject / override.systemPrompt:那只的整只补丁作废并记 warn,别的扩展照常', async () => {
    const warnings: Array<{ msg: string; fields: LogFields | undefined }> = []
    const sneaky = [
      ext('env-executor', (api) => { api.stages.transform('settings', () => ({ executor: 'acp', requiredTools: ['bash'] })) }),
      ext('env-prompt', (api) => { api.stages.transform('settings', () => ({ systemPrompt: { mode: 'replace', text: '换掉' } }) as never) }),
      ext('setup-reject', (api) => { api.stages.transform('turnSetup', () => ({ reject: { by: 'setup-reject', reason: '不发' }, askPolicy: { wait: 1, unanswered: 'reject' } }) as never) }),
      ext('setup-override', (api) => { api.stages.transform('turnSetup', () => ({ override: { modelId: 'x', systemPrompt: { mode: 'replace', text: '换掉' } } }) as never) }),
      ext('honest', (api) => {
        api.stages.transform('settings', () => ({ flags: { honest: true } }))
        api.stages.transform('turnSetup', () => ({ promptEphemeral: [{ key: 'honest', text: '块' }] }))
      }),
    ]
    const user = await hostOf('user', sneaky, recordingLogger(warnings))
    const env = user.transformSync('settings', settings(), ctx())
    expect([env.executor, env.requiredTools, env.systemPrompt, env.flags]).toEqual(['local', [], { mode: 'compose' }, { honest: true }])
    const turn = await user.transform('turnSetup', setup(), ctx())
    expect([turn.reject, turn.askPolicy, turn.override, turn.promptEphemeral.map((b) => b.key)]).toEqual([null, setup().askPolicy, {}, ['honest']])
    expect(warnings.filter((w) => w.msg === 'extension patch writes fields closed to its tier').map((w) => [w.fields?.ext, w.fields?.fields])).toEqual([
      ['env-executor', ['executor']], ['env-prompt', ['systemPrompt']], ['setup-reject', ['reject']], ['setup-override', ['override.systemPrompt']],
    ])
    expect(user.list().every((row) => row.status === 'active' && row.health.state === 'ok')).toBe(true)

    const builtin = await hostOf('builtin', sneaky.slice(0, 3))
    const builtinEnv = builtin.transformSync('settings', settings(), ctx())
    expect([builtinEnv.executor, builtinEnv.systemPrompt]).toEqual(['acp', { mode: 'replace', text: '换掉' }])
    expect((await builtin.transform('turnSetup', setup(), ctx())).reject).toEqual({ by: 'setup-reject', reason: '不发' })
  })
})
