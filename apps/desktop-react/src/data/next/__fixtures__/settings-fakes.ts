import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { SettingsContract } from '@onething/contract/settings'
import type { NextReadyListener, NextSignalListener, NextStream } from '../next-stream'

/**
 * 测试用的两件假货(S4-c 设置页三处新后端实现的单测共用):一台只有 `settings` 契约的假后端(各节的值在内存里,`patch`
 * 照契约「给的顶层键整个覆盖」,每一发都记下来),一条假的全局流(信号与「接上了」由测试手动推)。
 */

export interface FakeSection {
  value: Record<string, unknown>
  scope?: 'global' | 'space'
  schema?: Record<string, unknown>
}

export function fakeSettings(sections: Record<string, FakeSection>) {
  const calls = { get: [] as unknown[], list: [] as unknown[], patch: [] as Array<{ id: string; patch: Record<string, unknown>; spaceId?: string }> }
  const rowOf = (id: string, spaceId?: string) => {
    const section = sections[id]
    if (!section) throw new ContractError('SETTINGS_UNKNOWN_SECTION', `没有这一节设置:${id}`)
    const scope = section.scope ?? 'global'
    return { id, version: 1, value: structuredClone(section.value), error: null, scope, spaceId: scope === 'space' ? (spaceId ?? 'default') : null }
  }
  const settings = {
    queries: {
      get: async (input: { id: string; spaceId?: string }) => {
        calls.get.push(input)
        return { ...rowOf(input.id, input.spaceId), schema: sections[input.id]?.schema ?? { type: 'object', properties: {} } }
      },
      list: async (input: { spaceId?: string }) => {
        calls.list.push(input)
        return Object.keys(sections).map((id) => rowOf(id, input.spaceId))
      },
    },
    commands: {
      patch: async (input: { id: string; patch: Record<string, unknown>; spaceId?: string }) => {
        calls.patch.push(input)
        const section = sections[input.id]
        if (!section) throw new ContractError('SETTINGS_UNKNOWN_SECTION', `没有这一节设置:${input.id}`)
        section.value = { ...section.value, ...structuredClone(input.patch) }
        return rowOf(input.id, input.spaceId)
      },
    },
  } as unknown as ContractClient<SettingsContract>
  return { sections, calls, settings }
}

export function fakeFeed() {
  const signals = new Map<string, Set<NextSignalListener>>()
  const readies = new Set<NextReadyListener>()
  const feed: Pick<NextStream, 'onSignal' | 'onReady'> = {
    onSignal(name, listener) {
      let set = signals.get(name)
      if (!set) {
        set = new Set()
        signals.set(name, set)
      }
      set.add(listener)
      return () => void set.delete(listener)
    },
    onReady(listener) {
      readies.add(listener)
      return () => void readies.delete(listener)
    },
  }
  return {
    feed,
    signal: (name: string, payload: unknown) => {
      for (const listener of signals.get(name) ?? []) listener(payload)
    },
    ready: (first: boolean) => {
      for (const listener of readies) listener({ first })
    },
    listeners: () => [...signals.values()].reduce((sum, set) => sum + set.size, 0) + readies.size,
  }
}

export const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
