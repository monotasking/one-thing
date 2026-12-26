import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useComposerSend } from './useComposerSend'
import { configureComposerSink } from './sink'
import { hasComposerDraft, resetComposerDrafts, saveComposerDraft } from './drafts'
import { useCommandsSource } from '../data/commands-source'
import { useSessionOpenMode } from '../data/session-open-mode'
import '../content/kinds'
import { enterSessionInWorkbench } from '../content/session-open'
import { CENTER_REGION } from '../workbench/regions'
import { useWorkbenchStore } from '../workbench/store'
import { leavesOf, previewIndexOf } from '../workbench/tree'
import type { ComposerInputHandle } from './components/ComposerInput'


function fakeInput(): { ref: { current: ComposerInputHandle | null }; clears: () => number } {
  let clears = 0
  const handle: ComposerInputHandle = {
    element: () => null,
    insert: () => {},
    appendReference: () => {},
    segments: () => [],
    text: () => '',
    clear: () => void (clears += 1),
    html: () => '',
    restore: () => {},
  }
  return { ref: { current: handle }, clears: () => clears }
}

const UNKNOWN = '/zzz-not-a-real-command'

describe('发送的第二把闸:命令在飞时的第二下', () => {
  let releasePluginPull: () => void
  let pulls = 0

  beforeEach(() => {
    useCommandsSource.getState().reset()
    pulls = 0
    releasePluginPull = () => {}
    useCommandsSource.setState({
      pluginCommands: [],
      ensurePluginCommands: () =>
        new Promise<void>((resolve) => {
          pulls += 1
          releasePluginPull = resolve
        }),
    })
  })

  afterEach(() => {
    useCommandsSource.getState().reset()
    configureComposerSink(undefined)
    resetComposerDrafts()
  })

  it('在飞时后来的那一下当没按:补拉只发一次,话也只交出去一次', async () => {
    const input = fakeInput()
    const sent: string[] = []
    const { result } = renderHook(() =>
      useComposerSend({
        allCommands: [],
        sessionId: 's1',
        inputRef: input.ref,
        openAsk: () => {},
        closeDrawer: () => {},
        send: (text) => {
          sent.push(text)
          return true
        },
      }),
    )

    act(() => result.current(UNKNOWN))
    expect(pulls).toBe(1)
    expect(sent).toHaveLength(0)

    act(() => result.current(UNKNOWN))
    expect(pulls).toBe(1)

    await act(async () => {
      releasePluginPull()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(sent).toEqual([UNKNOWN])
    expect(input.clears()).toBe(1)
  })

  it('空白页首次发送:兑现成功顺手丢掉保留键上的稿,下次新建不复活;没发出去稿留着', async () => {
    saveComposerDraft('', { html: '<p>第一句话</p>', attachments: [], attOpen: false })
    const input = fakeInput()
    const sent: (string | undefined)[] = []
    configureComposerSink({
      send: () => false,
      notice: () => {},
      abort: () => {},
      startSession: async () => 'created-1',
    })
    const { result } = renderHook(() =>
      useComposerSend({
        allCommands: [],
        sessionId: '',
        inputRef: input.ref,
        openAsk: () => {},
        closeDrawer: () => {},
        send: (_text, toSession) => {
          sent.push(toSession)
          return toSession === 'created-1'
        },
      }),
    )

    await act(async () => {
      result.current('第一句话')
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(sent).toEqual([undefined, 'created-1'])
    expect(input.clears()).toBe(1)
    expect(hasComposerDraft('')).toBe(false)
  })

  it('兑现没发出去(后端拒了那句话):草稿留着,人可以接着改', async () => {
    saveComposerDraft('', { html: '<p>第一句话</p>', attachments: [], attOpen: false })
    const input = fakeInput()
    configureComposerSink({
      send: () => false,
      notice: () => {},
      abort: () => {},
      startSession: async () => 'created-1',
    })
    const { result } = renderHook(() =>
      useComposerSend({
        allCommands: [],
        sessionId: '',
        inputRef: input.ref,
        openAsk: () => {},
        closeDrawer: () => {},
        send: () => false,
      }),
    )

    await act(async () => {
      result.current('第一句话')
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(input.clears()).toBe(0)
    expect(hasComposerDraft('')).toBe(true)
  })

  it('这一发落定之后闸就拆了:下一次照常进得去', async () => {
    const input = fakeInput()
    const sent: string[] = []
    const { result } = renderHook(() =>
      useComposerSend({
        allCommands: [],
        sessionId: 's1',
        inputRef: input.ref,
        openAsk: () => {},
        closeDrawer: () => {},
        send: (text) => {
          sent.push(text)
          return true
        },
      }),
    )

    act(() => result.current(UNKNOWN))
    await act(async () => {
      releasePluginPull()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(sent).toHaveLength(1)

    act(() => result.current(UNKNOWN))
    expect(pulls).toBe(2)
    await act(async () => {
      releasePluginPull()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(sent).toHaveLength(2)
  })
})

describe('发一句话 → 预览格转正', () => {
  const A = 'os-expose'
  const leaf = () => leavesOf(useWorkbenchStore.getState().regions[CENTER_REGION])[0]

  beforeEach(() => {
    useSessionOpenMode.setState({ mode: 'preview', byWorkspace: {} })
    useWorkbenchStore.getState().reset()
    useWorkbenchStore.getState().seed()
  })

  it('`send` 答 true 的那一下就转正;答 false(空话)一个字都不动', () => {
    const input = fakeInput()
    let accept = false
    enterSessionInWorkbench(A)
    expect(previewIndexOf(leaf())).toBe(0)

    const { result } = renderHook(() =>
      useComposerSend({
        allCommands: [],
        sessionId: A,
        inputRef: input.ref,
        openAsk: () => {},
        closeDrawer: () => {},
        send: () => accept,
      }),
    )

    act(() => result.current('   '))
    expect(previewIndexOf(leaf())).toBe(0)

    accept = true
    act(() => result.current('真的发出去了'))
    expect(previewIndexOf(leaf())).toBeUndefined()
  })
})
