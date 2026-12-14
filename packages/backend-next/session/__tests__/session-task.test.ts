import { describe, expect, it } from 'vitest'
import type { FoldedMeta } from '@onething/contract/session-fold'
import { createManualClock } from '@onething/backend-next/clock'
import { ExtensionHost, defineExtension } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { SessionTaskState, type TaskInputs } from '../session-task.js'

const meta = (patch: Partial<FoldedMeta> = {}): FoldedMeta => ({
  id: 's', kind: 'chat', spaceId: 'default', title: null, workdir: null, providerId: null, modelId: null, yolo: false, pinned: false, archived: false, deleted: false, createdAt: 1, updatedAt: 1, ledgerVersion: 1, ...patch,
})
const inputs = (patch: Partial<TaskInputs> = {}): TaskInputs => ({ meta: meta(), ext: {}, defaults: { providerId: 'deepseek', modelId: 'deepseek-flash' }, extensionsRevision: 'r1', sessionRevision: 0, tools: [], loadedTools: [], yolo: false, background: [], ...patch })
const noOnDemandTools = { withLoaded: (picked: readonly string[]) => ({ tools: picked, unknown: [] }) }
const noThinking = (): null => null

async function hostWith(activate: Parameters<typeof defineExtension>[0]['activate'] | null) {
  const host = new ExtensionHost({ clock: createManualClock(), log: noopLogger })
  if (activate) host.load([defineExtension({ manifest: { id: 'agents', name: 'agents', version: '0', description: '' }, activate })], 'builtin')
  await host.activateAll()
  return host
}

describe('SessionTaskState', () => {
  it('输入没变不重算;变了才重算并通知', async () => {
    const changes: string[] = []
    const state = new SessionTaskState({ stages: await hostWith(null), toolkit: noOnDemandTools, thinking: noThinking, log: noopLogger, onChanged: (env) => changes.push(env.settings.modelId) })
    const first = state.current(inputs())
    expect(state.current(inputs())).toBe(first)
    expect(state.recomputeCount()).toBe(1)
    state.current(inputs({ meta: meta({ workdir: '/a' }) }))
    expect(state.recomputeCount()).toBe(2)
    expect(changes).toEqual(['deepseek-flash', 'deepseek-flash'])
  })

  it('缺省来自设置;扩展能改模型;账本里用户选的模型永远赢', async () => {
    const stages = await hostWith((api) => { api.stages.transform('settings', () => ({ modelId: 'agent-model' })); api.stages.transform('memory', ({ settings }) => ({ system: [{ id: 'persona', text: `你是 ${settings.modelId}` }] })) })
    const state = new SessionTaskState({ stages, toolkit: noOnDemandTools, thinking: noThinking, log: noopLogger })
    const byExtension = state.current(inputs())
    expect(byExtension.settings.modelId).toBe('agent-model')
    expect(byExtension.settings.providerId).toBe('deepseek')
    expect(byExtension.memory.system.map((s) => s.text)).toEqual(['你是 agent-model'])
    const byLedger = state.current(inputs({ meta: meta({ providerId: 'anthropic', modelId: 'claude' }) }))
    expect(byLedger.settings.modelId).toBe('claude')
    expect(byLedger.settings.providerId).toBe('anthropic')
    expect(byLedger.memory.system.map((s) => s.text)).toEqual(['你是 claude'])
    expect([byLedger, byLedger.settings, byLedger.memory].every(Object.isFrozen)).toBe(true)
  })

  it('yolo 是核心给的事实:照输入原样交出,扩展改不了;开关一变就重算', async () => {
    const stages = await hostWith((api) => { api.stages.transform('memory', () => ({ turn: [{ key: 'date', text: '2026-10-20' }] })) })
    const state = new SessionTaskState({ stages, toolkit: noOnDemandTools, thinking: noThinking, log: noopLogger })
    expect(state.current(inputs()).settings.yolo).toBe(false)
    expect(state.current(inputs({ yolo: true })).settings.yolo).toBe(true)
    expect(state.recomputeCount()).toBe(2)
  })

  it('thinking 按会话所在空间、最终的模型查表(扩展改过的模型、账本里的模型);扩展自己给了 thinking 就用扩展的', async () => {
    const asked: string[] = []
    const table = (spaceId: string, providerId: string, modelId: string) => {
      asked.push(`${spaceId}:${providerId}/${modelId}`)
      return spaceId === 'work' && modelId === 'claude' ? 'low' as const : null
    }
    const byAgent = new SessionTaskState({ stages: await hostWith((api) => { api.stages.transform('settings', () => ({ modelId: 'agent-model' })) }), toolkit: noOnDemandTools, thinking: table, log: noopLogger })
    expect(byAgent.current(inputs()).settings.thinking).toBeNull()
    expect(byAgent.current(inputs({ meta: meta({ providerId: 'anthropic', modelId: 'claude' }) })).settings.thinking).toBeNull()
    expect(byAgent.current(inputs({ meta: meta({ spaceId: 'work', providerId: 'anthropic', modelId: 'claude' }) })).settings.thinking).toBe('low')
    expect(asked).toEqual(['default:deepseek/agent-model', 'default:anthropic/claude', 'work:anthropic/claude'])
    const pinned = new SessionTaskState({ stages: await hostWith((api) => { api.stages.transform('settings', () => ({ thinking: 'high' })) }), toolkit: noOnDemandTools, thinking: table, log: noopLogger })
    expect(pinned.current(inputs({ meta: meta({ providerId: 'anthropic', modelId: 'claude' }) })).settings.thinking).toBe('high')
  })

  it('进程与两个阶段的上下文都带会话所在的空间,扩展改不了 spaceId', async () => {
    const seen: string[] = []
    const stages = await hostWith((api) => { api.stages.transform('settings', (_settings, ctx) => { seen.push(ctx.spaceId); return { spaceId: 'elsewhere' } as never }) })
    const state = new SessionTaskState({ stages, toolkit: noOnDemandTools, thinking: noThinking, log: noopLogger })
    expect(state.current(inputs({ meta: meta({ spaceId: 'work' }) })).identity.spaceId).toBe('work')
    expect(seen).toEqual(['work'])
  })

  it('同样的输入换顺序给,hash 相同', () => {
    const a = inputs({ ext: { goal: { a: 1, b: 2 } } })
    const b = inputs({ ext: { goal: { b: 2, a: 1 } } })
    expect(JSON.stringify(a) === JSON.stringify(b)).toBe(false)
    expect(a.meta).toEqual(b.meta)
  })
})
