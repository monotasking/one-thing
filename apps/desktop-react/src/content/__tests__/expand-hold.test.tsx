import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ChatStream } from '../ChatStream'
import { EXPAND_HOLD_MS } from '../../components/motion'
import { configureChatPort } from '../../data/chat-port'
import { chatSources } from '../../data/chat-source'
import { resetSessionViewStates } from '../../data/session-view-state'
import { useExposeStore } from '../../expose/store'
import { useStageStore } from '../../stage/store'


const T0 = 1_700_000_000_000
const SESSION = 'expand-hold'

type Ledger = { seq: number; time: number; type: string; data: unknown }

const ledgerOf = (): Ledger[] => [
  { seq: 1, time: T0, type: 'session/created', data: { sessionId: SESSION } },
  {
    seq: 2,
    time: T0,
    type: 'user/message',
    data: { message: { id: 'm1', role: 'user', content: '你好', timestamp: T0 } },
  },
  {
    seq: 3,
    time: T0,
    type: 'context/turn-update',
    data: { messageId: 'm1', set: { todo: '- [ ] A1' } },
  },
  {
    seq: 4,
    time: T0,
    type: 'run/start',
    data: { runId: 'r1', kind: 'chat', assistantMessageId: 'a1', timestamp: T0 },
  },
  {
    seq: 4,
    time: T0,
    type: 'session/compacted',
    data: { messageId: 'sys-1', throughMessageId: 'm1', summary: '前文摘要', by: 'user' },
  },
  {
    seq: 5,
    time: T0,
    type: 'assistant/chunks',
    data: {
      runId: 'r1',
      requestIndex: 0,
      messageId: 'a1',
      partIndex: 0,
      kind: 'text',
      time0: T0,
      dt: [0],
      text: ['好的'],
    },
  },
  {
    seq: 6,
    time: T0,
    type: 'run/end',
    data: { runId: 'r1', outcome: 'completed' },
  },
]

interface FakeObserver {
  callback: ResizeObserverCallback
  targets: Element[]
  alive: boolean
}
let observers: FakeObserver[] = []

class FakeResizeObserver {
  #self: FakeObserver
  constructor(callback: ResizeObserverCallback) {
    this.#self = { callback, targets: [], alive: true }
    observers.push(this.#self)
  }
  observe(target: Element) {
    this.#self.targets.push(target)
  }
  unobserve(target: Element) {
    this.#self.targets = this.#self.targets.filter((t) => t !== target)
  }
  disconnect() {
    this.#self.alive = false
  }
}

interface Geometry {
  scrollHeight: number
  clientHeight: number
  scrollTop: number
}

function installGeometry(el: HTMLElement, geo: Geometry) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => geo.scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => geo.clientHeight })
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => geo.scrollTop,
    set: (value: number) => {
      geo.scrollTop = Math.min(value, geo.scrollHeight - geo.clientHeight)
    },
  })
}

const bottomOf = (geo: Geometry) => geo.scrollHeight - geo.clientHeight

function Harness({ sessionId }: { sessionId: string }) {
  const ref = useRef<HTMLDivElement | null>(null)
  return <ChatStream sessionId={sessionId} scrollRef={ref} />
}

function fakePort() {
  configureChatPort({
    ready: async () => undefined,
    readPage: () => Promise.reject(new Error('no page in this fake port')),
    readToolResult: () => Promise.resolve(undefined),
    listRaw: async () => ({ events: ledgerOf() as never }),
    readBlob: async () => ({}),
    onSessionEvent: () => () => undefined,
    onSessionStream: () => () => undefined,
    sendMessage: async () => ({ success: true }),
    abort: async () => ({ success: true }),
    retryMessage: async () => ({ success: true }),
    listPendingPermissions: async () => ({ success: true, pending: [] }),
    respondPermission: async () => ({ success: true }),
  })
}

let now = 0

let view: ReturnType<typeof render>

async function mount(sessionId = SESSION) {
  fakePort()
  useExposeStore.setState({ currentSessionId: sessionId })
  await act(async () => {
    view = render(<Harness sessionId={sessionId} />)
  })
  await waitFor(() => expect(chatSources.ensure(sessionId).getState().status).not.toBe('loading'))
  const el = view.container.querySelector('[data-testid="chat-stream"]') as HTMLElement
  const geo: Geometry = { scrollHeight: 1000, clientHeight: 500, scrollTop: 500 }
  installGeometry(el, geo)
  return { el, geo }
}

function streamObserver(el: HTMLElement): FakeObserver {
  const found = [...observers].reverse().find((o) => o.alive && o.targets.includes(el))
  if (!found) throw new Error('没有一只观察者盯着滚动容器 —— RO effect 没跑?')
  return found
}

function grow(el: HTMLElement, height: number) {
  const column = el.firstElementChild as Element
  const entry = { target: column, contentRect: { height } } as unknown as ResizeObserverEntry
  const observer = streamObserver(el)
  act(() => {
    observer.callback([entry], observer as unknown as ResizeObserver)
  })
}

const letTimeRun = () => vi.mocked(performance.now).mockRestore()

const pill = () => screen.queryByTestId('chat-follow-pill')
const foldTrigger = () => {
  const el = view.container.querySelector('[data-testid="compact-seam-label"]')
  if (!el) throw new Error('这一屏上没有可展开的折 —— 夹具里那条 session/compacted 没画出折痕')
  return el as HTMLElement
}

beforeEach(() => {
  observers = []
  now = 1_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  useStageStore.setState({ locale: 'zh' })
  resetSessionViewStates()
  chatSources.ensure(SESSION).getState().reset()
  useExposeStore.setState({ currentSessionId: '' })
})

afterEach(() => {
  view?.unmount()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('没人报意图:长高照旧贴底(兜底,这一格一个字没动)', () => {
  it('pinned 下内容长高 —— scrollTop 被赋成 scrollHeight', async () => {
    const { el, geo } = await mount()
    geo.scrollHeight = 1300
    grow(el, 100)
    expect(geo.scrollTop).toBe(bottomOf(geo))
  })
})

describe('人自己点开的东西:位置一动不动', () => {
  it('贴底点开之后的长高 —— 底部跟着拉开,人仍在底部,丸不出现', async () => {
    const { el, geo } = await mount()
    fireEvent.click(foldTrigger())
    geo.scrollHeight = 1300
    grow(el, 100)
    expect(geo.scrollTop).toBe(bottomOf(geo))
    expect(pill()).toBeNull()
  })

  it('贴底展开一帧一帧推 —— 每一拍都贴着底,窗口过后仍贴着', async () => {
    const { el, geo } = await mount()
    fireEvent.click(foldTrigger())
    geo.scrollHeight = 1300
    grow(el, 100)
    now += 50
    geo.scrollHeight = 1400
    grow(el, 200)
    now += 50
    geo.scrollHeight = 1500
    grow(el, 300)
    expect(geo.scrollTop).toBe(bottomOf(geo))
    expect(pill()).toBeNull()
    now += EXPAND_HOLD_MS
    geo.scrollHeight = 1700
    grow(el, 500)
    expect(geo.scrollTop).toBe(bottomOf(geo))
    expect(pill()).toBeNull()
  })

  it('离底点开之后的长高 —— scrollTop 一像素不动,窗口过了也不把人拽到底', async () => {
    const { el, geo } = await mount()
    await act(async () => {
      el.scrollTop = 0
      fireEvent.scroll(el)
    })
    fireEvent.click(foldTrigger())
    geo.scrollHeight = 1300
    grow(el, 100)
    expect(geo.scrollTop).toBe(0)

    now += EXPAND_HOLD_MS + 1
    geo.scrollHeight = 1600
    grow(el, 200)
    expect(geo.scrollTop).toBe(0)
    expect(pill()).not.toBeNull()
  })

  it('离底点开、窗口内还在长 —— 仍然不动,丸挂上了', async () => {
    const { el, geo } = await mount()
    await act(async () => {
      el.scrollTop = 100
      fireEvent.scroll(el)
    })
    fireEvent.click(foldTrigger())
    geo.scrollHeight = 1300
    grow(el, 100)
    now += 50
    geo.scrollHeight = 1500
    grow(el, 300)
    expect(geo.scrollTop).toBe(100)
    expect(pill()).not.toBeNull()
  })

  it('换会话把意图清零 —— 那一格说的是「那边有人点开了一样东西」', async () => {
    const { el } = await mount()
    fireEvent.click(foldTrigger())
    await act(async () => {
      view.rerender(<Harness sessionId="expand-hold-2" />)
    })
    await waitFor(() =>
      expect(chatSources.ensure('expand-hold-2').getState().status).not.toBe('loading'),
    )
    const next = view.container.querySelector('[data-testid="chat-stream"]') as HTMLElement
    expect(next).toBe(el)
    const geo: Geometry = { scrollHeight: 1000, clientHeight: 500, scrollTop: 500 }
    installGeometry(next, geo)
    geo.scrollHeight = 1300
    letTimeRun()
    grow(next, 100)
    await waitFor(() => expect(geo.scrollTop).toBe(800))
  })
})

describe('内容一帧一帧长的时候,跟底不许丢', () => {
  it('gap 张开但 scrollTop 没往回走 —— 还是 pinned,下一拍照旧贴底', async () => {
    const { el, geo } = await mount()
    act(() => {
      fireEvent.scroll(el)
    })
    geo.scrollHeight = 1300
    grow(el, 100)
    expect(geo.scrollTop).toBe(bottomOf(geo))

    geo.scrollHeight = 1304
    act(() => {
      fireEvent.scroll(el)
    })
    expect(pill()).toBeNull()

    letTimeRun()
    grow(el, 120)
    await waitFor(() => expect(geo.scrollTop).toBe(804))
  })

  it('人真的往上翻(scrollTop 变小)照旧翻成 browsing', async () => {
    const { el, geo } = await mount()
    act(() => {
      fireEvent.scroll(el)
    })
    geo.scrollTop = 100
    act(() => {
      fireEvent.scroll(el)
    })
    geo.scrollHeight = 1400
    grow(el, 100)
    expect(geo.scrollTop).toBe(100)
    expect(pill()).not.toBeNull()
  })
})

const here = path.dirname(fileURLToPath(import.meta.url))
const readCss = (rel: string) =>
  readFileSync(path.join(here, rel), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('出场:事后出现的那一行三量一起过渡', () => {
  const css = readCss('../ChatStream.module.css')

  it('.rowLate 把高度 / 行距 / 不透明度串在同一条过渡上', () => {
    const rule = css.match(/\.rowLate\s*\{([^}]*)\}/)
    expect(rule?.[1]).toContain('interpolate-size: allow-keywords')
    expect(rule?.[1]).toContain('height: auto')
    expect(rule?.[1]).toContain('height var(--dur-release)')
    expect(rule?.[1]).toContain('margin-block-start var(--dur-release)')
    expect(rule?.[1]).toContain('opacity var(--dur-release)')
  })

  it('起手那一格由顶层 @starting-style 给(挂载那一刻没有「改前」高度可量)', () => {
    const at = css.match(/@starting-style\s*\{\s*\.rowLate\s*\{([^}]*)\}/)
    expect(at?.[1]).toContain('height: 0')
    expect(at?.[1]).toContain('margin-block-start: calc(-1 * var(--msg-gap))')
    expect(at?.[1]).toContain('opacity: 0')
    expect(css.match(/\.column\s*\{([^}]*)\}/)?.[1]).toContain('gap: var(--msg-gap)')
  })

})

describe('展开:正文自上向下推开', () => {
  const css = readCss('../seam/Seam.module.css')
  const body = css.match(/\.seamBody\s*\{([^}]*)\}/)?.[1] ?? ''

  it('.seamBody 走高度过渡,不再是整块淡入', () => {
    expect(body).toContain('interpolate-size: allow-keywords')
    expect(body).toContain('height: auto')
    expect(body).toContain('height var(--dur-release)')
    expect(body).toContain('padding-block var(--dur-release)')
    expect(body).not.toContain('animation:')
  })

  it('起手高度与内衬都从 0 起(否则一上来就有一格空盒子撑着)', () => {
    const at = css.match(/@starting-style\s*\{\s*\.seamBody\s*\{([^}]*)\}/)
    expect(at?.[1]).toContain('height: 0')
    expect(at?.[1]).toContain('padding-block: 0')
    expect(at?.[1]).toContain('opacity: 0')
  })
})
