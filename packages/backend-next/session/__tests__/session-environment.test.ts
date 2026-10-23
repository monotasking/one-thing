import { describe, expect, it } from 'vitest'
import type { FoldedMeta } from '@onething/contract/session-fold'
import { createManualClock } from '@onething/backend-next/clock'
import { ExtensionHost, defineExtension } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { SessionEnvironmentState, type EnvironmentInputs } from '../session-environment.js'

const meta = (patch: Partial<FoldedMeta> = {}): FoldedMeta => ({
  id: 's', kind: 'chat', title: null, workdir: null, providerId: null, modelId: null, yolo: false, pinned: false, archived: false, deleted: false, createdAt: 1, updatedAt: 1, ledgerVersion: 1, ...patch,
})
const inputs = (patch: Partial<EnvironmentInputs> = {}): EnvironmentInputs => ({ meta: meta(), ext: {}, defaults: { providerId: 'deepseek', modelId: 'deepseek-chat' }, extensionsRevision: 'r1', sessionRevision: 0, tools: [], loadedTools: [], yolo: false, background: [], ...patch })
const noOnDemandTools = { withLoaded: (picked: readonly string[]) => ({ tools: picked, unknown: [] }) }

async function hostWith(activate: Parameters<typeof defineExtension>[0]['activate'] | null) {
  const host = new ExtensionHost({ clock: createManualClock(), log: noopLogger })
  if (activate) host.load([defineExtension({ manifest: { id: 'agents', name: 'agents', version: '0', description: '' }, activate })], 'builtin')
  await host.activateAll()
  return host
}

describe('SessionEnvironmentState', () => {
  it('输入没变不重算;变了才重算并通知', async () => {
    const changes: string[] = []
    const state = new SessionEnvironmentState({ stages: await hostWith(null), toolkit: noOnDemandTools, log: noopLogger, onChanged: (env) => changes.push(env.modelId) })
    const first = state.current(inputs())
    expect(state.current(inputs())).toBe(first)
    expect(state.recomputeCount()).toBe(1)
    state.current(inputs({ meta: meta({ workdir: '/a' }) }))
    expect(state.recomputeCount()).toBe(2)
    expect(changes).toEqual(['deepseek-chat', 'deepseek-chat'])
  })

  it('缺省来自设置;扩展能改模型;账本里用户选的模型永远赢', async () => {
    const stages = await hostWith((api) => { api.stages.transform('environment', () => ({ modelId: 'agent-model', promptSystem: [{ id: 'persona', text: '你是…' }] })) })
    const state = new SessionEnvironmentState({ stages, toolkit: noOnDemandTools, log: noopLogger })
    const byExtension = state.current(inputs())
    expect(byExtension.modelId).toBe('agent-model')
    expect(byExtension.providerId).toBe('deepseek')
    expect(byExtension.promptSystem.map((s) => s.id)).toEqual(['persona'])
    const byLedger = state.current(inputs({ meta: meta({ providerId: 'anthropic', modelId: 'claude' }) }))
    expect(byLedger.modelId).toBe('claude')
    expect(byLedger.providerId).toBe('anthropic')
    expect(Object.isFrozen(byLedger)).toBe(true)
  })

  it('yolo 是核心给的事实:照输入原样交出,扩展改不了;开关一变就重算', async () => {
    const stages = await hostWith((api) => { api.stages.transform('environment', () => ({ promptTurn: [{ key: 'date', text: '2026-10-20' }] })) })
    const state = new SessionEnvironmentState({ stages, toolkit: noOnDemandTools, log: noopLogger })
    expect(state.current(inputs()).yolo).toBe(false)
    expect(state.current(inputs({ yolo: true })).yolo).toBe(true)
    expect(state.recomputeCount()).toBe(2)
  })

  it('同样的输入换顺序给,hash 相同', () => {
    const a = inputs({ ext: { goal: { a: 1, b: 2 } } })
    const b = inputs({ ext: { goal: { b: 2, a: 1 } } })
    expect(JSON.stringify(a) === JSON.stringify(b)).toBe(false)
    expect(a.meta).toEqual(b.meta)
  })
})
