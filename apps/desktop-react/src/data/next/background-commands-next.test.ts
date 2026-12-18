import type { ContractClient } from '@onething/client-next/client-next-client'
import type { TaskContract, TaskRow } from '@onething/contract/task'
import { ContractError } from '@onething/contract/contract-define'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useNotifyStore } from '../../services/notify-store'
import { fakeStreamFeed } from './__fixtures__/stream-fakes'
import { NextBackgroundCommands } from './background-commands-next'

afterEach(() => {
  cleanup()
  useNotifyStore.setState({ items: [] })
})

const row = (number: number, state: 'running' | 'waiting' | 'ended', code: number | null = state === 'ended' ? 0 : null): TaskRow => ({
  id: `s#${number}`, program: 'call', parentId: 's', sessionId: 's', branchId: null, spaceId: 'default', label: `cmd ${number}`, state, doing: null,
  waitingOn: state === 'waiting' ? { kind: 'queue', label: '在排队', since: 1000 * number } : null,
  end: state === 'ended' ? { outcome: code === 0 ? 'completed' : 'failed', code, summary: null } : null,
  startedAt: 1000 * number, endedAt: state === 'ended' ? 9000 : null, output: `/tmp/out-${number}.log`,
})

const branchRow: TaskRow = { ...row(9, 'running'), id: 's/b1', program: 'session', output: null }

function setup() {
  const state = { rows: [row(1, 'running'), row(2, 'ended'), row(3, 'ended', 1), branchRow], fail: undefined as Error | undefined }
  const calls = { list: 0, stop: [] as unknown[], clear: [] as unknown[] }
  const client = {
    queries: {
      list: async (input: { parentId: string }) => {
        calls.list += 1
        return { items: state.rows.filter((r) => r.parentId === input.parentId) }
      },
    },
    commands: {
      stop: async (input: { id: string }) => {
        calls.stop.push(input)
        if (state.fail) throw state.fail
        state.rows = state.rows.map((r) => (r.id === input.id ? { ...r, state: 'ended' as const, end: { outcome: 'stopped' as const, code: null, summary: null }, endedAt: 9500 } : r))
        return { stopped: true, row: state.rows[0] }
      },
      clear: async (input: { parentId: string }) => {
        calls.clear.push(input)
        if (state.fail) throw state.fail
        state.rows = state.rows.filter((r) => r.state !== 'ended')
        return { removed: 2 }
      },
    },
  } as unknown as ContractClient<TaskContract>
  const feed = fakeStreamFeed()
  const backend = new NextBackgroundCommands({ tasks: async () => client, stream: () => feed.feed })
  const hook = renderHook(({ sessionId }) => backend.commands.useCommands(sessionId), { initialProps: { sessionId: 's' } })
  return { state, calls, feed, backend, hook }
}

describe('NextBackgroundCommands', () => {
  it('挂上就向进程表问一次这个会话的子进程,只取调用那几行,按号交出三行(在跑 / 已退出、退出码、输出文件);排队的也算在跑;草稿态(空串)不问、答 undefined', async () => {
    const { calls, hook } = setup()
    await waitFor(() => expect(hook.result.current).toHaveLength(3))
    expect(hook.result.current?.map((r) => [r.number, r.running, r.exitCode, r.outputFile])).toEqual([
      [1, true, null, '/tmp/out-1.log'], [2, false, 0, '/tmp/out-2.log'], [3, false, 1, '/tmp/out-3.log'],
    ])
    expect(calls.list).toBe(1)
    hook.rerender({ sessionId: '' })
    expect(hook.result.current).toBeUndefined()
    expect(calls.list).toBe(1)
  })

  it('这个会话变了(新起一条、一条结束)、一轮收场、流重连:都重读;别的会话变了不重读', async () => {
    const { state, calls, feed, hook } = setup()
    await waitFor(() => expect(hook.result.current).toHaveLength(3))
    state.rows = [...state.rows, row(4, 'waiting')]
    act(() => feed.signal('task.changed', { id: 's' }))
    await waitFor(() => expect(hook.result.current).toHaveLength(4))
    expect(hook.result.current?.[3].running).toBe(true)
    const before = calls.list
    act(() => feed.signal('task.changed', { id: 'other' }))
    expect(calls.list).toBe(before)
    act(() => feed.record('s', 'run/end'))
    await waitFor(() => expect(calls.list).toBe(before + 1))
    act(() => feed.ready(false))
    await waitFor(() => expect(calls.list).toBe(before + 2))
  })

  it('停一条:忙态格子是「会话#编号」,成了重读、那一条变成已退出;后端不认弹一条通知', async () => {
    const { state, calls, backend, hook } = setup()
    await waitFor(() => expect(hook.result.current).toHaveLength(3))
    const run = backend.commands.stop.run({ sessionId: 's', number: 1 })
    expect(backend.commands.stop.isPending('s#1')).toBe(true)
    await act(async () => { await run })
    expect(calls.stop).toEqual([{ id: 's#1' }])
    await waitFor(() => expect(hook.result.current?.[0].running).toBe(false))
    state.fail = new ContractError('TASK_NOT_FOUND', '没有这个进程')
    await act(async () => { await backend.commands.stop.run({ sessionId: 's', number: 9 }) })
    expect(useNotifyStore.getState().items.map((item) => item.body)).toEqual(['没有这个进程'])
  })

  it('清掉已经退出的:经进程表清这个会话结束了的调用,当场少两行;后端不认回滚并通知', async () => {
    const { state, calls, backend, hook } = setup()
    await waitFor(() => expect(hook.result.current).toHaveLength(3))
    state.fail = new Error('断了')
    await act(async () => { await backend.commands.clearExited.run({ sessionId: 's' }) })
    expect(hook.result.current).toHaveLength(3)
    expect(useNotifyStore.getState().items).toHaveLength(1)
    state.fail = undefined
    let pending: Promise<unknown> = Promise.resolve()
    act(() => { pending = backend.commands.clearExited.run({ sessionId: 's' }) })
    expect(hook.result.current?.map((r) => r.number)).toEqual([1])
    await act(async () => { await pending })
    expect(calls.clear.at(-1)).toEqual({ parentId: 's' })
    await waitFor(() => expect(hook.result.current?.map((r) => r.number)).toEqual([1]))
  })

  it('close:退订推送、整族归零', async () => {
    const { feed, backend, hook } = setup()
    await waitFor(() => expect(hook.result.current).toHaveLength(3))
    expect(feed.listeners()).toBe(3)
    backend.close()
    expect(feed.listeners()).toBe(0)
  })
})
