import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { FocusScope } from '../../../focus/FocusScope'
import { focusTree } from '../../../focus/registry'
import { configureBrowserPort } from '../../../data/browser-port'
import type { BrowserPort, NativeViewPush, NativeViewRequest } from '../../../data/browser-port'
import { useStageStore } from '../../../stage/store'
import { useWorkbenchStore } from '../../../workbench/store'
import { NativeViewSlot } from '../NativeViewSlot'
import { resetNativeViewKeymapDownlink } from '../keymap-downlink'
import { resetViewClaims } from '../view-claim'


interface Sent {
  sent: NativeViewRequest[]
  push: (message: NativeViewPush) => void
}

function installBridge(): Sent {
  const sent: NativeViewRequest[] = []
  let handler: ((message: NativeViewPush) => void) | undefined
  const port: BrowserPort = {
    ready: () => Promise.resolve(undefined),
    read: () => Promise.resolve({ kind: 'ok', value: {} }),
    do: () => Promise.resolve({ kind: 'ok', text: '' }),
    onResourceEvent: () => () => undefined,
    nativeView: {
      send: (message) => {
        sent.push(message)
      },
      on: (next) => {
        handler = next
        return () => {
          handler = undefined
        }
      },
    },
  }
  configureBrowserPort(port)
  return { sent, push: (message) => handler?.(message) }
}

function stubRect(rect: { x: number; y: number; w: number; h: number }): void {
  Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
    const self = this as HTMLElement
    const own = (self.dataset.fakeRect ?? '').split(',').map(Number)
    const [x, y, w, h] = own.length === 4 ? own : [rect.x, rect.y, rect.w, rect.h]
    return { x, y, width: w, height: h, top: y, left: x, right: x + w, bottom: y + h, toJSON: () => ({}) } as DOMRect
  }
}

const realRect = Element.prototype.getBoundingClientRect

class SilentResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function renderSlot(viewId = 'v1') {
  return render(
    <FocusScope scope="browser">
      {({ scopeProps }) => (
        <div {...scopeProps} data-pane-region="center">
          <NativeViewSlot viewId={viewId} scope="browser" />
        </div>
      )}
    </FocusScope>,
  )
}

async function flushFrames(times = 3): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  }
}

beforeEach(() => {
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = SilentResizeObserver
  resetNativeViewKeymapDownlink()
  stubRect({ x: 10, y: 20, w: 300, h: 200 })
  useWorkbenchStore.setState({ dragging: false })
  useStageStore.setState({ floatOrder: [] })
})

afterEach(() => {
  configureBrowserPort(undefined)
  resetNativeViewKeymapDownlink()
  resetViewClaims()
  Element.prototype.getBoundingClientRect = realRect
  focusTree.reset()
})

describe('帧', () => {
  it('只在变化时发:量出来的矩形没变就一条都不再发', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    const frames = () => bridge.sent.filter((m) => m.verb === 'frame')
    const first = frames().length
    expect(first).toBeGreaterThan(0)
    act(() => {
      window.dispatchEvent(new Event('resize'))
      useStageStore.setState({ floatOrder: [] })
    })
    await flushFrames()
    expect(frames().length).toBe(first)
  })

  it('单位是 CSS px,原样进 bounds(DIP = CSS px,§9-10)', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    const frame = bridge.sent.find((m) => m.verb === 'frame')
    expect(frame).toMatchObject({
      verb: 'frame',
      viewId: 'v1',
      bounds: { x: 10, y: 20, width: 300, height: 200 },
      visible: true,
      z: 0,
    })
  })

  it('卸载后**一帧内没人接手**才报一帧「看不见」,但**不**发 close —— 摘地不等于关 tab', async () => {
    const bridge = installBridge()
    const view = renderSlot()
    await flushFrames()
    const before = bridge.sent.length
    act(() => view.unmount())
    expect(bridge.sent.length).toBe(before)
    await flushFrames()
    expect(bridge.sent.at(-1)).toMatchObject({ verb: 'frame', visible: false })
    expect(bridge.sent.some((m) => (m as { verb: string }).verb === 'close')).toBe(false)
  })

  it('换宿主:卸载与再挂载同一拍 → 全程没有一帧「看不见」,新宿主只多一帧「可见」', async () => {
    const bridge = installBridge()
    const first = renderSlot()
    await flushFrames()
    const hidden = () => bridge.sent.filter((m) => m.verb === 'frame' && !m.visible).length
    const shown = () => bridge.sent.filter((m) => m.verb === 'frame' && m.visible).length
    expect(hidden()).toBe(0)
    expect(shown()).toBe(1)
    act(() => {
      first.unmount()
    })
    renderSlot()
    await flushFrames()
    expect(hidden()).toBe(0)
    expect(shown()).toBe(2)
  })
})

describe('遮挡三判据', () => {
  it('拖拽中 → occlude;拖完 → unocclude', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    act(() => {
      useWorkbenchStore.setState({ dragging: true })
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(1)
    act(() => {
      useWorkbenchStore.setState({ dragging: false })
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'unocclude').length).toBe(1)
  })

  it('挂着一格 `modal` 作用域**且压在这片地上** → occlude(菜单 / 弹层 / 抽屉都走这一条)', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    const handle = focusTree.register('menu', null, {})
    act(() => {
      const root = document.createElement('div')
      root.dataset.fakeRect = '100,100,200,300'
      handle.setRoot(root)
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(1)
    act(() => handle.unregister())
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'unocclude').length).toBe(1)
  })

  it('挂着的 `modal` 作用域**不与这片地相交** → 一个字都不发(隔半个屏幕的菜单盖不住我)', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    const handle = focusTree.register('menu', null, {})
    act(() => {
      const root = document.createElement('div')
      root.dataset.fakeRect = '800,600,200,300'
      handle.setRoot(root)
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(0)
    act(() => handle.unregister())
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'unocclude').length).toBe(0)
  })

  it('带满屏遮罩的对话框:面板不相交也算遮(量的是 `data-overlay-scrim` 那张遮罩)', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    const scrim = document.createElement('div')
    scrim.setAttribute('data-overlay-scrim', '')
    scrim.dataset.fakeRect = '0,0,2000,2000'
    const panel = document.createElement('div')
    panel.dataset.fakeRect = '800,600,200,300'
    scrim.appendChild(panel)
    document.body.appendChild(scrim)
    const handle = focusTree.register('dialog', null, {})
    act(() => {
      handle.setRoot(panel)
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(1)
    act(() => handle.unregister())
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'unocclude').length).toBe(1)
    scrim.remove()
  })

  it('报了名的浮层(`data-native-cover`)挂到 body 上就算遮,不用等任何 store 变;摘掉就撤', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    const tip = document.createElement('div')
    tip.setAttribute('data-native-cover', '')
    tip.dataset.fakeRect = '50,60,80,20'
    act(() => {
      document.body.appendChild(tip)
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(1)
    act(() => tip.remove())
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'unocclude').length).toBe(1)
  })

  it('报了名的浮层不与这片地相交、或者它本身就包着这片地 → 一个字都不发', async () => {
    const bridge = installBridge()
    const far = document.createElement('div')
    far.setAttribute('data-native-cover', '')
    far.dataset.fakeRect = '900,900,50,50'
    document.body.appendChild(far)
    const view = render(
      <div data-native-cover="" data-fake-rect="0,0,2000,2000">
        <FocusScope scope="browser">
          {({ scopeProps }) => (
            <div {...scopeProps} data-pane-region="center">
              <NativeViewSlot viewId="v1" scope="browser" />
            </div>
          )}
        </FocusScope>
      </div>,
    )
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(0)
    view.unmount()
    far.remove()
  })

  it('压在上面的浮窗相交 → occlude;**自己那扇窗不算**(否则它会把自己永远遮住)', async () => {
    const bridge = installBridge()
    const view = render(
      <FocusScope scope="browser">
        {({ scopeProps }) => (
          <div {...scopeProps} data-pane-region="float:a">
            <NativeViewSlot viewId="v1" scope="browser" />
          </div>
        )}
      </FocusScope>,
    )
    const mount = (id: string) => {
      const el = document.createElement('div')
      el.setAttribute('data-float-body', id)
      el.dataset.fakeRect = '0,0,1000,1000'
      document.body.appendChild(el)
      return el
    }
    mount('a')
    act(() => {
      useStageStore.setState({ floatOrder: ['a'] })
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(0)
    mount('b')
    act(() => {
      useStageStore.setState({ floatOrder: ['a', 'b'] })
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(1)
    view.unmount()
  })
})

describe('快照:显与隐的次序', () => {
  it('图到了要等一帧才显;`unocclude` 之后图多留一帧再撤', async () => {
    const bridge = installBridge()
    const view = renderSlot()
    await flushFrames()
    act(() => {
      useWorkbenchStore.setState({ dragging: true })
    })
    await flushFrames()
    act(() => {
      bridge.push({ kind: 'snapshot', viewId: 'v1', dataUrl: 'data:image/png;base64,AA' })
    })
    const img = () => view.container.querySelector('[data-testid="native-view-snapshot"]')
    expect(img()).not.toBeNull()
    // 图还没显出来之前不许说「铺好了」——主进程听到这一声才藏真视图。
    expect(bridge.sent.filter((m) => m.verb === 'snapshot-shown').length).toBe(0)
    await flushFrames()
    expect(img()?.hasAttribute('hidden')).toBe(false)
    expect(bridge.sent.filter((m) => m.verb === 'snapshot-shown')).toEqual([{ verb: 'snapshot-shown', viewId: 'v1' }])
    act(() => {
      useWorkbenchStore.setState({ dragging: false })
    })
    await flushFrames(1)
    expect(bridge.sent.filter((m) => m.verb === 'unocclude').length).toBe(1)
    expect(img()).not.toBeNull()
    await flushFrames(3)
    expect(img()).toBeNull()
  })
})

describe('换宿主(重挂)', () => {
  it('拖拽中卸载、拖完挂上 → 新的一任补发 unocclude(一条,不多不少)', async () => {
    const bridge = installBridge()
    const first = renderSlot()
    await flushFrames()
    act(() => {
      useWorkbenchStore.setState({ dragging: true })
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(1)
    act(() => {
      useWorkbenchStore.setState({ dragging: false })
      first.unmount()
    })
    renderSlot()
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'unocclude').length).toBe(1)
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(1)
    expect(bridge.sent.at(-1)).toMatchObject({ verb: 'unocclude' })
    expect(bridge.sent.filter((m) => m.verb === 'frame' && m.visible).length).toBe(2)
  })

  it('旧的一任还活着(出场动画)又量了一次 → 一个字不发;主进程手上最后一帧是新宿主的', async () => {
    const bridge = installBridge()
    const mountOld = () =>
      render(
        <FocusScope scope="browser">
          {({ scopeProps }) => (
            <div {...scopeProps} data-pane-region="float:a">
              <NativeViewSlot viewId="v1" scope="browser" />
            </div>
          )}
        </FocusScope>,
      )
    act(() => {
      useStageStore.setState({ floatOrder: ['a'] })
    })
    const old = mountOld()
    const oldHost = old.container.querySelector<HTMLElement>('[data-native-view="v1"]')!
    oldHost.dataset.fakeRect = '400,300,300,200'
    await flushFrames()
    expect(bridge.sent.at(-1)).toMatchObject({ verb: 'frame', bounds: { x: 400, y: 300 }, z: 1 })

    const fresh = renderSlot()
    act(() => {
      useStageStore.setState({ floatOrder: [] })
    })
    await flushFrames()
    const frames = bridge.sent.filter((m) => m.verb === 'frame')
    expect(frames.at(-1)).toMatchObject({ bounds: { x: 10, y: 20, width: 300, height: 200 }, z: 0 })
    expect(frames.filter((m) => m.bounds.x === 400).length).toBe(1)

    act(() => old.unmount())
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'frame' && !m.visible).length).toBe(0)
    fresh.unmount()
  })

  it('新的一任先走了 → 旧的一任回到最上面,把自己的帧重发一遍(主进程手上那句是别人说的)', async () => {
    const bridge = installBridge()
    const old = renderSlot()
    await flushFrames()
    const fresh = render(
      <FocusScope scope="browser">
        {({ scopeProps }) => (
          <div {...scopeProps} data-pane-region="float:b">
            <NativeViewSlot viewId="v1" scope="browser" />
          </div>
        )}
      </FocusScope>,
    )
    const freshHost = fresh.container.querySelector<HTMLElement>('[data-native-view="v1"]')!
    freshHost.dataset.fakeRect = '500,500,100,100'
    act(() => {
      useStageStore.setState({ floatOrder: ['b'] })
    })
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'frame').at(-1)).toMatchObject({ bounds: { x: 500 }, z: 1 })
    const before = bridge.sent.filter((m) => m.verb === 'frame').length

    act(() => fresh.unmount())
    act(() => {
      useStageStore.setState({ floatOrder: [] })
    })
    await flushFrames()
    const frames = bridge.sent.filter((m) => m.verb === 'frame')
    expect(frames.length).toBe(before + 1)
    expect(frames.at(-1)).toMatchObject({ bounds: { x: 10, y: 20, width: 300, height: 200 }, visible: true, z: 0 })
    old.unmount()
  })

  it('快照跟着账交接:新占位格第一帧就画着上一任那张图', async () => {
    const bridge = installBridge()
    const first = renderSlot()
    await flushFrames()
    act(() => {
      useWorkbenchStore.setState({ dragging: true })
    })
    await flushFrames()
    act(() => {
      bridge.push({ kind: 'snapshot', viewId: 'v1', dataUrl: 'data:image/png;base64,AA' })
    })
    await flushFrames()
    act(() => first.unmount())
    const second = renderSlot()
    const img = second.container.querySelector<HTMLImageElement>('[data-testid="native-view-snapshot"]')
    expect(img).not.toBeNull()
    expect(img?.getAttribute('src')).toBe('data:image/png;base64,AA')
  })

  it('仍在拖拽中换宿主 → 新的一任不重复发 occlude(主进程已经知道)', async () => {
    const bridge = installBridge()
    const first = renderSlot()
    await flushFrames()
    act(() => {
      useWorkbenchStore.setState({ dragging: true })
    })
    await flushFrames()
    act(() => first.unmount())
    renderSlot()
    await flushFrames()
    expect(bridge.sent.filter((m) => m.verb === 'occlude').length).toBe(1)
    expect(bridge.sent.filter((m) => m.verb === 'unocclude').length).toBe(0)
  })

  it('卸载之后没人接手 → 一帧后替它收回一次;没遮着就一个字不发', async () => {
    const bridge = installBridge()
    const view = renderSlot()
    await flushFrames()
    act(() => {
      useWorkbenchStore.setState({ dragging: true })
    })
    await flushFrames()
    const before = bridge.sent.length
    act(() => view.unmount())
    expect(bridge.sent.length).toBe(before)
    await flushFrames()
    const tail = bridge.sent.slice(before)
    expect(tail.map((m) => m.verb)).toEqual(['frame', 'unocclude'])
    expect(tail[0]).toMatchObject({ verb: 'frame', visible: false })
    expect(bridge.sent.filter((m) => m.verb === 'unocclude').length).toBe(1)

    act(() => {
      useWorkbenchStore.setState({ dragging: false })
    })
    const quiet = installBridge()
    const plain = renderSlot('v2')
    await flushFrames()
    act(() => plain.unmount())
    await flushFrames()
    expect(quiet.sent.filter((m) => m.verb === 'unocclude').length).toBe(0)
  })
})

describe('键:推回来的那一下进的是壳里唯一那个派发器', () => {
  it('`key` 推送 → window 上真收到一次 keydown,修饰键逐格对上', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    const seen = vi.fn()
    window.addEventListener('keydown', seen, true)
    act(() => {
      bridge.push({ kind: 'key', viewId: 'v1', key: 'k', code: 'KeyK', modifiers: ['cmd'] })
    })
    window.removeEventListener('keydown', seen, true)
    expect(seen).toHaveBeenCalledTimes(1)
    const event = seen.mock.calls[0][0] as KeyboardEvent
    expect(event.key).toBe('k')
    expect(event.code).toBe('KeyK')
    expect(event.metaKey).toBe(true)
    expect(event.ctrlKey).toBe(false)
  })
})

describe('焦点', () => {
  it('主进程推 `focus` → 这一格作用域被激活(I1:activeElement = 占位格)', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    act(() => {
      bridge.push({ kind: 'focus', viewId: 'v1' })
    })
    expect(focusTree.current()?.scope).toBe('browser')
  })

  it('推 `blur` 什么都不做 —— 焦点去哪由那一边决定', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    act(() => {
      bridge.push({ kind: 'focus', viewId: 'v1' })
    })
    const before = focusTree.current()?.instanceId
    act(() => {
      bridge.push({ kind: 'blur', viewId: 'v1' })
    })
    expect(focusTree.current()?.instanceId).toBe(before)
  })
})

describe('键位下沉', () => {
  it('挂载时推一次整表,里面含全局命令与 `browser` 那条 ⌘L', async () => {
    const bridge = installBridge()
    renderSlot()
    await flushFrames()
    const keymap = bridge.sent.find((m) => m.verb === 'keymap')
    expect(keymap).toBeTruthy()
    const chords = (keymap as { chords: readonly string[] }).chords
    expect(chords.some((c) => c === 'cmd+l' || c === 'ctrl+l')).toBe(true)
    expect(chords.some((c) => c === 'cmd+shift+f' || c === 'ctrl+shift+f')).toBe(true)
    expect(chords.some((c) => c === 'cmd+t' || c === 'ctrl+t')).toBe(true)
    expect(chords.some((c) => c === 'cmd+w' || c === 'ctrl+w')).toBe(true)
  })
})
