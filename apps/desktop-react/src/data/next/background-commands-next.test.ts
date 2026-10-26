import type { ContractClient } from '@onething/client-next/client-next-client'
import type { BackgroundCommand, BackgroundContract } from '@onething/contract/background'
import { ContractError } from '@onething/contract/contract-define'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useNotifyStore } from '../../services/notify-store'
import { fakeStreamFeed } from './__fixtures__/stream-fakes'
import { NextBackgroundCommands } from './background-commands-next'

/**
 * 后台命令接新后端(10-26):`background.list` 读、`stop` 停一条、`clear(exitedOnly)` 清掉已经退出的;环境变了 / 一轮收场 /
 * 手里没有的编号来了输出 / 流重连都重读。
 *
 * 反证(拆掉即红,10-26 逐条试过):不认 `session.environment-changed` →「新起一条」红;清掉不乐观 →「清掉当场少两行」红;
 * clear 不带 exitedOnly →「只清已退出的」红;stop 不标脏 →「停了变已退出」红。
 */

afterEach(() => {
  cleanup()
  useNotifyStore.setState({ items: [] })
})

const row = (number: number, status: 'running' | 'exited', extra: Partial<BackgroundCommand> = {}): BackgroundCommand => ({
  sessionId: 's', number, command: `cmd ${number}`, pid: 100 + number, outputFile: `/tmp/out-${number}.log`, startedAt: 1000 * number,
  status, exitCode: status === 'exited' ? 0 : null, signal: null, endedAt: status === 'exited' ? 9000 : null, ...extra,
})

function setup() {
  const state = { rows: [row(1, 'running'), row(2, 'exited'), row(3, 'exited', { exitCode: 1 })], fail: undefined as Error | undefined }
  const calls = { list: 0, stop: [] as unknown[], clear: [] as unknown[] }
  const client = {
    queries: {
      list: async () => {
        calls.list += 1
        return { items: state.rows }
      },
    },
    commands: {
      stop: async (input: { sessionId: string; number: number }) => {
        calls.stop.push(input)
        if (state.fail) throw state.fail
        state.rows = state.rows.map((r) => (r.number === input.number ? { ...r, status: 'exited' as const, signal: 'SIGKILL' } : r))
        return { stopped: true, command: state.rows[0] }
      },
      clear: async (input: { sessionId: string; exitedOnly?: boolean }) => {
        calls.clear.push(input)
        if (state.fail) throw state.fail
        state.rows = state.rows.filter((r) => r.status === 'running')
        return { stopped: 0, removed: 2 }
      },
    },
  } as unknown as ContractClient<BackgroundContract>
  const feed = fakeStreamFeed()
  const backend = new NextBackgroundCommands({ background: async () => client, stream: () => feed.feed })
  const hook = renderHook(({ sessionId }) => backend.commands.useCommands(sessionId), { initialProps: { sessionId: 's' } })
  return { state, calls, feed, backend, hook }
}

describe('NextBackgroundCommands', () => {
  it('挂上就问一次,按编号交出三行(在跑 / 已退出、退出码、输出文件);草稿态(空串)不问、答 undefined', async () => {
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

  it('环境变了(新起一条)、手里没有的编号来了输出、一轮收场、流重连:都重读;别的会话的、手里有的编号的输出不重读', async () => {
    const { state, calls, feed, hook } = setup()
    await waitFor(() => expect(hook.result.current).toHaveLength(3))
    state.rows = [...state.rows, row(4, 'running')]
    act(() => feed.signal('session.environment-changed', { sessionId: 's' }))
    await waitFor(() => expect(hook.result.current).toHaveLength(4))
    const before = calls.list
    act(() => {
      feed.signal('session.environment-changed', { sessionId: 'other' })
      feed.signal('background.output', { sessionId: 's', number: 4, seq: 1, text: 'x' })
    })
    expect(calls.list).toBe(before)
    act(() => feed.signal('background.output', { sessionId: 's', number: 5, seq: 1, text: 'x' }))
    await waitFor(() => expect(calls.list).toBe(before + 1))
    act(() => feed.record('s', 'run/end'))
    await waitFor(() => expect(calls.list).toBe(before + 2))
    act(() => feed.ready(false))
    await waitFor(() => expect(calls.list).toBe(before + 3))
  })

  it('停一条:忙态格子是「会话#编号」,成了重读、那一条变成已退出;后端不认弹一条通知', async () => {
    const { state, calls, backend, hook } = setup()
    await waitFor(() => expect(hook.result.current).toHaveLength(3))
    const run = backend.commands.stop.run({ sessionId: 's', number: 1 })
    expect(backend.commands.stop.isPending('s#1')).toBe(true)
    await act(async () => { await run })
    expect(calls.stop).toEqual([{ sessionId: 's', number: 1 }])
    await waitFor(() => expect(hook.result.current?.[0].running).toBe(false))
    state.fail = new ContractError('BACKGROUND_NOT_FOUND', '这个会话没有这个编号的后台命令')
    await act(async () => { await backend.commands.stop.run({ sessionId: 's', number: 9 }) })
    expect(useNotifyStore.getState().items.map((item) => item.body)).toEqual(['这个会话没有这个编号的后台命令'])
  })

  it('清掉已经退出的:只发 exitedOnly,当场少两行;后端不认回滚并通知', async () => {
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
    expect(calls.clear.at(-1)).toEqual({ sessionId: 's', exitedOnly: true })
    await waitFor(() => expect(hook.result.current?.map((r) => r.number)).toEqual([1]))
  })

  it('close:退订推送、整族归零', async () => {
    const { feed, backend, hook } = setup()
    await waitFor(() => expect(hook.result.current).toHaveLength(3))
    expect(feed.listeners()).toBe(4)
    backend.close()
    expect(feed.listeners()).toBe(0)
  })
})
