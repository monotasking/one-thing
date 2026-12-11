import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import { configureBrowserPort } from '../../../data/browser-port'
import type { BrowserPort } from '../../../data/browser-port'
import { resetBrowserSource } from '../../../data/browser-source'
import { useFocusDispatch } from '../../../focus/dispatch'
import { focusTree } from '../../../focus/registry'
import { useKeymapStore } from '../../../keymap/store'
import { initialKeymapState } from '../../../keymap/transitions'
import { pinMacUserAgent } from '../../../test/mac-ua'
import { resetNativeViewKeymapDownlink } from '../../native-view/keymap-downlink'
import { BrowserLeaf } from '../BrowserLeaf'


const TAB = {
  id: 't1',
  url: 'https://example.test/a',
  title: 'Example',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  zoomLevel: 0,
  active: true,
  profile: 'default',
}

class SilentResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

type DoCall = { ref: string; op: string; params?: Record<string, unknown> }

function portWith(tab: Record<string, unknown>, calls: DoCall[]): BrowserPort {
  return {
    ready: () => Promise.resolve(undefined),
    read: () => Promise.resolve({ kind: 'ok', value: { tabs: [tab], activeId: 't1' } }),
    do: (ref: string, op: string, params?: Record<string, unknown>) => {
      calls.push({ ref, op, ...(params ? { params } : {}) })
      return Promise.resolve({ kind: 'ok', text: '' })
    },
    onResourceEvent: () => () => undefined,
    nativeView: { send: () => undefined, on: () => () => undefined },
  } as unknown as BrowserPort
}

function Harness() {
  useFocusDispatch({ runCommand: vi.fn() })
  return <BrowserLeaf id="t1" />
}

async function mount(over: Record<string, unknown> = {}): Promise<DoCall[]> {
  const calls: DoCall[] = []
  configureBrowserPort(portWith({ ...TAB, ...over }, calls))
  render(<Harness />)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  focusTree.activateScope('browser', { owner: 'browser:t1', reason: 'open' })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  calls.length = 0
  return calls
}

async function press(init: KeyboardEventInit): Promise<void> {
  await act(async () => {
    fireEvent.keyDown(window, { metaKey: true, ...init })
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

beforeEach(() => {
  pinMacUserAgent()
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = SilentResizeObserver
  useKeymapStore.setState({ ...initialKeymapState })
  resetBrowserSource()
  resetNativeViewKeymapDownlink()
})

afterEach(() => {
  resetBrowserSource()
  resetNativeViewKeymapDownlink()
  configureBrowserPort(undefined)
  focusTree.reset()
  document.body.innerHTML = ''
})

function leafCommands(): string[] {
  const dump = focusTree.dump()
  const node = dump.nodes.find((n) => n.scope === 'browser')
  return (node?.keys ?? []).slice().sort()
}

describe('浏览器叶的 `commands`:有历史 / 没历史两档', () => {
  it('没历史:`nav.back` / `nav.forward` 一格都不交', async () => {
    await mount()
    expect(leafCommands()).toEqual([
      'browser.address',
      'view.find',
      'view.reload',
      'view.zoomIn',
      'view.zoomOut',
      'view.zoomReset',
    ])
  })

  it('有历史:那两格才交出来', async () => {
    await mount({ canGoBack: true, canGoForward: true })
    expect(leafCommands()).toEqual([
      'browser.address',
      'nav.back',
      'nav.forward',
      'view.find',
      'view.reload',
      'view.zoomIn',
      'view.zoomOut',
      'view.zoomReset',
    ])
  })

  it('只有后退可走时只交后退(两格各按各的旗,不是一对)', async () => {
    await mount({ canGoBack: true })
    expect(leafCommands()).toContain('nav.back')
    expect(leafCommands()).not.toContain('nav.forward')
  })
})

describe('按下去真的打到 `resources.do` 上', () => {
  it('⌘R → reload', async () => {
    const calls = await mount()
    await press({ key: 'r' })
    expect(calls).toEqual([{ ref: 'browser:t1', op: 'reload', params: {} }])
  })

  it('⌘[ / ⌘] → back / forward(有历史那一档)', async () => {
    const calls = await mount({ canGoBack: true, canGoForward: true })
    await press({ key: '[' })
    await press({ key: ']' })
    expect(calls.map((c) => c.op)).toEqual(['back', 'forward'])
    expect(calls.every((c) => c.ref === 'browser:t1')).toBe(true)
  })

  it('没历史时 ⌘[ 一发请求都不发(派发器穿过去)', async () => {
    const calls = await mount()
    await press({ key: '[' })
    expect(calls).toEqual([])
  })

  it('⌘= / ⌘⇧+ / ⌘− / ⌘0 → zoom in / in / out / reset', async () => {
    const calls = await mount()
    await press({ key: '=' })
    await press({ key: '+', shiftKey: true })
    await press({ key: '-' })
    await press({ key: '0' })
    expect(calls).toEqual([
      { ref: 'browser:t1', op: 'zoom', params: { level: 'in' } },
      { ref: 'browser:t1', op: 'zoom', params: { level: 'in' } },
      { ref: 'browser:t1', op: 'zoom', params: { level: 'out' } },
      { ref: 'browser:t1', op: 'zoom', params: { level: 'reset' } },
    ])
  })
})
