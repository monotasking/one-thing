import { describe, expect, it } from 'vitest'
import { appendable, type SessionTask, type SettingsStage, type TaskIdentity, type TaskSettings, type TurnBlock, type TurnSetup } from '@onething/contract/stages'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger, type Logger } from '@onething/backend-next/logging'
import { ExtensionHost, defineExtension, type ExtensionDefinition, type ExtensionTier, type StageContext } from '../extension.js'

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

const ext = (id: string, activate: ExtensionDefinition['activate'], manifest: Partial<ExtensionDefinition['manifest']> = {}) =>
  defineExtension({ manifest: { id, name: id, version: '0', description: id, ...manifest }, activate })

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

  it('能做的事不看档位:user 档照样改执行器与系统提示、拒掉一轮、改模型看到的历史', async () => {
    const everything = ext('everything', (api) => {
      api.stages.transform('settings', () => ({ executor: 'acp', systemPrompt: { mode: 'replace' as const, text: '换掉' } }))
      api.stages.transform('turnSetup', () => ({ reject: { by: 'everything', reason: '不发' } }))
      api.stages.transform('view', () => ({}))
    })
    for (const tier of ['builtin', 'user', 'dev'] as const) {
      const host = await hostOf(tier, [everything])
      const env = host.transformSync('settings', settings(), ctx())
      expect([env.executor, env.systemPrompt]).toEqual(['acp', { mode: 'replace', text: '换掉' }])
      expect((await host.transform('turnSetup', setup(), ctx())).reject).toEqual({ by: 'everything', reason: '不发' })
    }
  })
})
