import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { SessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { SessionEnvironment } from '@onething/contract/stages'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useNotifyStore } from '../../services/notify-store'
import { fakeSettings, tick } from './__fixtures__/settings-fakes'
import { NextEnvironments, type NextStreamFeed } from './environment-next'
import type { NextReadyListener, NextRecordListener, NextSignalListener } from './next-stream'
import { NextPermissionMode, permissionModeOf, settleNewSessionPermission, useDraftPermissionMode } from './permission-mode-next'

/**
 * 权限药丸接新后端(10-26):读会话环境里的 `yolo`(线程读的是项目的、只能看)、草稿态读设置 `permissions.defaultYolo`
 * 或切过的那一档、切走 `session.setYolo`(乐观先翻、败了回滚 + 通知)、建会话时兑现草稿态切过的那一档。
 *
 * 反证(拆掉即红,10-26 逐条试过):`permissionModeOf` 线程不看 `parentSessionId` →「线程」那条红;乐观不连带线程 →
 * 「项目切了线程跟着翻」红;`environment-next` 不认 `session/yolo-changed` →「别处切了」红;草稿药丸下场不清 →
 * 「最后一颗下场作废」红;`settleNewSessionPermission` 不发 setYolo →「兑现」红。
 */

afterEach(() => {
  cleanup()
  useNotifyStore.setState({ items: [] })
  useDraftPermissionMode.setState({ direct: null })
})

/** 一台假的新后端:会话环境与 setYolo(项目 p 有两个线程 t1 / t2,c 是普通会话)。 */
function fakeSession() {
  const yolo = new Map<string, boolean>([['p', false], ['c', false]])
  const parents = new Map<string, string>([['t1', 'p'], ['t2', 'p']])
  const calls = { environment: [] as string[], setYolo: [] as Array<{ sessionId: string; yolo: boolean }> }
  const state = { fail: undefined as Error | undefined, hold: undefined as Promise<void> | undefined }
  const environmentOf = (sessionId: string): SessionEnvironment => {
    const parent = parents.get(sessionId) ?? null
    return { sessionId, parentSessionId: parent, yolo: yolo.get(parent ?? sessionId) ?? false } as unknown as SessionEnvironment
  }
  const session = {
    queries: {
      environment: async (input: { sessionId: string }) => {
        calls.environment.push(input.sessionId)
        return environmentOf(input.sessionId)
      },
    },
    commands: {
      setYolo: async (input: { sessionId: string; yolo: boolean }) => {
        calls.setYolo.push(input)
        await state.hold
        if (state.fail) throw state.fail
        if (parents.has(input.sessionId)) throw new ContractError('YOLO_FOLLOWS_PROJECT', '线程没有自己的 YOLO 开关')
        yolo.set(input.sessionId, input.yolo)
        return { yolo: input.yolo }
      },
    },
  } as unknown as ContractClient<SessionContract>
  return { yolo, calls, state, session }
}

/** 一条假的全局流:记录、信号、`ready` 由测试推。 */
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
    record: (sessionId: string, type: string, data: unknown = {}) => {
      for (const listener of records) listener(sessionId, { seq: 1, time: 1, type, data } as SealedSessionRecord)
    },
    signal: (name: string, payload: unknown) => {
      for (const listener of signals.get(name) ?? []) listener(payload)
    },
  }
}

function setup(defaultYolo = false) {
  const server = fakeSession()
  const store = fakeSettings({ permissions: { value: { defaultYolo, commandRules: {} } } })
  const feed = fakeFeed()
  const environments = new NextEnvironments(async () => server.session)
  const backend = new NextPermissionMode({
    session: async () => server.session,
    settings: async () => store.settings,
    stream: () => feed.feed,
    environments: () => environments,
  })
  return { server, store, feed, environments, backend }
}

describe('permissionModeOf(纯判据)', () => {
  it('草稿态:切过的那一档 ▷ 设置的缺省;都没有 = 不知道', () => {
    expect(permissionModeOf('', undefined, null, undefined)).toBeUndefined()
    expect(permissionModeOf('', undefined, null, true)).toEqual({ direct: true, followsProject: false })
    expect(permissionModeOf('', undefined, false, true)).toEqual({ direct: false, followsProject: false })
  })

  it('有会话:读环境;环境没到 = 不知道;线程跟着项目', () => {
    expect(permissionModeOf('c', undefined, true, true)).toBeUndefined()
    expect(permissionModeOf('c', { yolo: true, parentSessionId: null }, null, false)).toEqual({ direct: true, followsProject: false })
    expect(permissionModeOf('t1', { yolo: false, parentSessionId: 'p' }, null, true)).toEqual({ direct: false, followsProject: true })
  })
})

describe('NextPermissionMode', () => {
  it('有会话:读环境里的 yolo;切 = 乐观先翻、发 setYolo、对账', async () => {
    const { server, backend } = setup()
    const { result } = renderHook(() => backend.mode.useMode('c'))
    await waitFor(() => expect(result.current).toEqual({ direct: false, followsProject: false }))
    let running!: Promise<unknown>
    act(() => {
      running = backend.mode.set.run({ sessionId: 'c', direct: true })
    })
    expect(result.current?.direct).toBe(true)
    expect(backend.mode.set.isPending('c')).toBe(true)
    await act(async () => {
      await running
    })
    expect(server.calls.setYolo).toEqual([{ sessionId: 'c', yolo: true }])
    await waitFor(() => expect(server.calls.environment.filter((id) => id === 'c').length).toBeGreaterThanOrEqual(2))
    expect(result.current?.direct).toBe(true)
  })

  it('切不成:回滚 + 一条通知(后端原话)', async () => {
    const { server, backend } = setup()
    const { result } = renderHook(() => backend.mode.useMode('c'))
    await waitFor(() => expect(result.current?.direct).toBe(false))
    server.state.fail = new Error('后端不认')
    await act(async () => {
      await backend.mode.set.run({ sessionId: 'c', direct: true })
    })
    expect(result.current?.direct).toBe(false)
    const note = useNotifyStore.getState().items.at(-1)
    expect(note?.level).toBe('warn')
    expect(note?.body).toBe('后端不认')
  })

  it('线程跟着项目:项目切了,手里记着的线程跟着翻(乐观),线程自己切被拒时说那句人话', async () => {
    const { server, backend } = setup()
    const project = renderHook(() => backend.mode.useMode('p'))
    const thread = renderHook(() => backend.mode.useMode('t1'))
    await waitFor(() => expect(thread.result.current).toEqual({ direct: false, followsProject: true }))
    await waitFor(() => expect(project.result.current?.direct).toBe(false))
    server.state.hold = new Promise(() => undefined)
    act(() => {
      void backend.mode.set.run({ sessionId: 'p', direct: true })
    })
    expect(project.result.current?.direct).toBe(true)
    expect(thread.result.current).toEqual({ direct: true, followsProject: true })

    const fresh = setup()
    const own = renderHook(() => fresh.backend.mode.useMode('t2'))
    await waitFor(() => expect(own.result.current?.followsProject).toBe(true))
    await act(async () => {
      await fresh.backend.mode.set.run({ sessionId: 't2', direct: true })
    })
    expect(own.result.current?.direct).toBe(false)
    expect(useNotifyStore.getState().items.at(-1)?.body).toMatch(/跟着项目|Follows the project/)
  })

  it('别处切了(另一扇窗、CLI):账本里那条 session/yolo-changed 让项目与它的线程重读', async () => {
    const { server, feed, backend } = setup()
    const thread = renderHook(() => backend.mode.useMode('t1'))
    await waitFor(() => expect(thread.result.current?.direct).toBe(false))
    server.yolo.set('p', true)
    act(() => feed.record('p', 'session/yolo-changed', { yolo: true }))
    await waitFor(() => expect(thread.result.current?.direct).toBe(true))
  })

  it('草稿态:读设置的缺省;切只记在本机、不发请求;设置变了跟着变', async () => {
    const { server, store, feed, backend } = setup(true)
    const { result } = renderHook(() => backend.mode.useMode(''))
    await waitFor(() => expect(result.current).toEqual({ direct: true, followsProject: false }))
    await act(async () => {
      await backend.mode.set.run({ sessionId: '', direct: false })
    })
    expect(result.current?.direct).toBe(false)
    expect(server.calls.setYolo).toEqual([])
    expect(useDraftPermissionMode.getState().direct).toBe(false)

    act(() => useDraftPermissionMode.setState({ direct: null }))
    store.sections.permissions!.value = { ...store.sections.permissions!.value, defaultYolo: false }
    act(() => feed.signal('settings.changed', { id: 'permissions' }))
    await waitFor(() => expect(result.current?.direct).toBe(false))
  })

  it('草稿态切过的那一档寿命是草稿那块输入框:最后一颗草稿药丸下场就作废', async () => {
    const { backend } = setup()
    const first = renderHook(() => backend.mode.useMode(''))
    const second = renderHook(() => backend.mode.useMode(''))
    await waitFor(() => expect(first.result.current).toBeDefined())
    await act(async () => {
      await backend.mode.set.run({ sessionId: '', direct: true })
    })
    first.unmount()
    expect(useDraftPermissionMode.getState().direct).toBe(true)
    second.unmount()
    expect(useDraftPermissionMode.getState().direct).toBeNull()
  })
})

describe('settleNewSessionPermission(建会话那一下)', () => {
  it('草稿态切过:兑现到新会话上,并把它的环境先问好', async () => {
    const { server, environments } = setup()
    useDraftPermissionMode.setState({ direct: true })
    await settleNewSessionPermission('c', { session: async () => server.session, environments: () => environments })
    expect(server.calls.setYolo).toEqual([{ sessionId: 'c', yolo: true }])
    expect(environments.query.get('c').get().data?.yolo).toBe(true)
  })

  it('没切过:不发 setYolo(后端照设置的缺省建),环境照样先问好;兑现不成只说一句、不抛', async () => {
    const { server, environments } = setup()
    await settleNewSessionPermission('c', { session: async () => server.session, environments: () => environments })
    expect(server.calls.setYolo).toEqual([])
    expect(environments.query.get('c').get().data).toBeDefined()

    useDraftPermissionMode.setState({ direct: true })
    server.state.fail = new Error('后端不认')
    await expect(settleNewSessionPermission('c', { session: async () => server.session, environments: () => environments })).resolves.toBeUndefined()
    await tick()
    expect(useNotifyStore.getState().items.at(-1)?.body).toBe('后端不认')
  })
})
