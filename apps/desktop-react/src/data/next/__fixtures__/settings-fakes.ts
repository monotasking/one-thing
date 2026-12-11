import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { SettingsContract } from '@onething/contract/settings'
import type { NextReadyListener, NextSignalListener, NextStream } from '../next-stream'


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
