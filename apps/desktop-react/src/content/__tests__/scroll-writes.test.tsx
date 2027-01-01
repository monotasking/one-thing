import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { ChatStream } from '../ChatStream'
import { EXPAND_HOLD_MS } from '../../components/motion'
import { configureChatPort, type ChatPort } from '../../data/chat-port'
import { chatSources } from '../../data/chat-source'
import {
  resetSessionViewStates,
  saveSessionScrollAnchor,
  type ScrollAnchor,
} from '../../data/session-view-state'
import { resetChatWindows } from '../chat-window'
import { PanelVisibilityContext } from '../visibility'
import { useExposeStore } from '../../expose/store'
import { useStageStore } from '../../stage/store'


const T0 = 1_700_000_000_000
const SESSION = 'writes'

type Ledger = { seq: number; time: number; type: string; data: unknown }

const created = (seq: number): Ledger => ({ seq, time: T0, type: 'session/created', data: { sessionId: SESSION } })
const userMessage = (seq: number, id: string, content: string): Ledger => ({
  seq,
  time: T0,
  type: 'user/message',
  data: { message: { id, role: 'user', content, timestamp: T0 } },
})
const runStart = (seq: number, runId: string, assistantMessageId: string): Ledger => ({
  seq,
  time: T0,
  type: 'run/start',
  data: { runId, kind: 'chat', assistantMessageId, timestamp: T0 },
})
const chunks = (seq: number, runId: string, messageId: string, text: string[]): Ledger => ({
  seq,
  time: T0,
  type: 'assistant/chunks',
  data: { runId, requestIndex: 0, messageId, partIndex: 0, kind: 'text', time0: T0, dt: text.map((_, i) => i), text },
})
const compacted = (seq: number, throughMessageId: string): Ledger => ({
  seq,
  time: T0,
  type: 'session/compacted',
  data: { messageId: 'sys-1', throughMessageId, summary: '前文摘要', by: 'user' },
})
const runEnd = (seq: number, runId: string): Ledger => ({
  seq,
  time: T0,
  type: 'run/end',
  data: { runId, outcome: 'completed' },
})

function port(ledger: Ledger[]): ChatPort {
  return {
    ready: async () => undefined,
    readPage: () => Promise.reject(new Error('no page in this fake port')),
    readToolResult: () => Promise.resolve(undefined),
    listRaw: async () => ({ events: [...ledger] as never }),
    readBlob: async () => ({}),
    onSessionEvent: () => () => undefined,
    onSessionStream: () => () => undefined,
    sendMessage: async () => ({ success: true }),
    abort: async () => ({ success: true }),
    retryMessage: async () => ({ success: true }),
    listPendingPermissions: async () => ({ success: true, pending: [] }),
    respondPermission: async () => ({ success: true }),
  }
}


interface WriteLog {
  seq: () => { step: string; value: number }[]
  step: (label: string) => void
  restore: () => void
}

function recordScrollWrites(el: HTMLElement, read: () => number): WriteLog {
  let value = read()
  let step = 'mount'
  const seq: { step: string; value: number }[] = []
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => value,
    set: (next: number) => {
      seq.push({ step, value: next })
      value = next
    },
  })
  return {
    seq: () => seq.map((row) => ({ ...row })),
    step: (label: string) => void (step = label),
    restore: () => void Reflect.deleteProperty(el, 'scrollTop'),
  }
}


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

function installFakeResizeObserver(): () => void {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: FakeResizeObserver,
  })
  return () => {
    observers = []
    if (original) Object.defineProperty(globalThis, 'ResizeObserver', original)
    else Reflect.deleteProperty(globalThis as object, 'ResizeObserver')
  }
}

function liveObserver(el: HTMLElement): FakeObserver {
  const found = [...observers].reverse().find((o) => o.alive && o.targets.includes(el))
  if (!found) throw new Error('没有一只观察者盯着滚动容器 —— RO effect 没跑?')
  return found
}

async function fireColumn(el: HTMLElement, height: number) {
  const column = el.firstElementChild
  if (!column) throw new Error('滚动容器里没有内容列')
  const entry = { target: column, contentRect: { height } } as unknown as ResizeObserverEntry
  const observer = liveObserver(el)
  await act(async () => {
    observer.callback([entry], observer as unknown as ResizeObserver)
  })
}

async function fireContainer(el: HTMLElement) {
  viewportShrink = 100
  const entry = { target: el, contentRect: { height: 0 } } as unknown as ResizeObserverEntry
  const observer = liveObserver(el)
  await act(async () => {
    observer.callback([entry], observer as unknown as ResizeObserver)
  })
}


const CONTENT_H = 1000
const VIEWPORT = 300

let parked = false
let restore: (() => void)[] = []
let viewportShrink = 0

function stubGeometry() {
  viewportShrink = 0
  for (const [name, value] of [
    ['scrollHeight', CONTENT_H],
    ['clientHeight', VIEWPORT],
  ] as const) {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get: () => (parked ? 0 : name === 'clientHeight' ? value - viewportShrink : value),
    })
    restore.push(() => {
      if (original) Object.defineProperty(HTMLElement.prototype, name, original)
      else Reflect.deleteProperty(HTMLElement.prototype, name)
    })
  }
}

const source = (id = SESSION) => chatSources.ensure(id)

const LEDGER = [
  created(1),
  userMessage(2, 'm1', '你好'),
  runStart(3, 'r1', 'a1'),
  chunks(4, 'r1', 'a1', ['好的']),
  compacted(5, 'm1'),
  runEnd(6, 'r1'),
]

async function mount(options: { sessionId?: string; visible?: boolean } = {}) {
  const sessionId = options.sessionId ?? SESSION
  configureChatPort(port(LEDGER))
  useExposeStore.setState({ currentSessionId: sessionId })
  const ref = createRef<HTMLDivElement>()
  const view = { current: null as null | ReturnType<typeof render> }
  const tree = (visible: boolean) => (
    <PanelVisibilityContext.Provider value={{ visible, interactive: visible }}>
      <ChatStream sessionId={sessionId} scrollRef={ref} />
    </PanelVisibilityContext.Provider>
  )
  await act(async () => {
    view.current = render(tree(options.visible ?? true))
  })
  await waitFor(() => expect(source(sessionId).getState().status).not.toBe('loading'))
  const el = ref.current
  if (!el) throw new Error('滚动容器没到手')
  return {
    el,
    view: view.current!,
    setVisible: async (next: boolean) => {
      parked = !next
      await act(async () => {
        view.current?.rerender(tree(next))
      })
    },
  }
}

beforeEach(() => {
  observers = []
  parked = false
  useStageStore.setState({ locale: 'zh' })
  resetSessionViewStates()
  resetChatWindows()
  source().getState().reset()
  useExposeStore.setState({ currentSessionId: '' })
  restore.push(installFakeResizeObserver())
  stubGeometry()
})

afterEach(async () => {
  await act(async () => {
    source().getState().reset()
  })
  for (const undo of restore) undo()
  restore = []
  parked = false
  resetSessionViewStates()
  resetChatWindows()
  configureChatPort(undefined)
  document.documentElement.removeAttribute('data-motion-tier')
})

describe('进场', () => {
  it('缺省落底:一次写入,写的是 `scrollHeight`', async () => {
    const { el } = await mount()
    const log = recordScrollWrites(el, () => 0)
    log.step('re-enter')
    await fireColumn(el, 900)
    expect(log.seq()).toEqual([{ step: 're-enter', value: CONTENT_H }])
    log.restore()
  })

  it('记着锚点:落回那一行,不落底', async () => {
    saveSessionScrollAnchor(SESSION, { messageId: 'm1', offset: 0 } as ScrollAnchor)
    const { el } = await mount()
    const log = recordScrollWrites(el, () => el.scrollTop)
    log.step('resettle')
    await fireColumn(el, 900)
    const seq = log.seq()
    expect(seq.length).toBeLessThanOrEqual(1)
    for (const row of seq) expect(row.step).toBe('resettle')
    log.restore()
  })
})

describe('跟底 / 交还 / 回底', () => {
  it('贴底 → 人上翻 → 再长高 → 滚回底 → 再长高:整条序列', async () => {
    const { el } = await mount()
    const log = recordScrollWrites(el, () => 0)

    log.step('grew:pinned')
    await fireColumn(el, 900)

    log.step('harness:scroll-up')
    await act(async () => {
      el.scrollTop = 0
      fireEvent.scroll(el)
    })

    log.step('grew:browsing')
    await fireColumn(el, 950)

    log.step('harness:scroll-back')
    await act(async () => {
      el.scrollTop = CONTENT_H - VIEWPORT
      fireEvent.scroll(el)
    })

    log.step('grew:pinned-again')
    await fireColumn(el, 980)

    expect(log.seq()).toEqual([
      { step: 'grew:pinned', value: CONTENT_H },
      { step: 'harness:scroll-up', value: 0 },
      { step: 'harness:scroll-back', value: CONTENT_H - VIEWPORT },
      { step: 'grew:pinned-again', value: CONTENT_H },
    ])
    log.restore()
  })

  it('容器自己变矮 = 重新贴底(它不发滚动事件)', async () => {
    const { el } = await mount()
    const log = recordScrollWrites(el, () => 0)
    log.step('container')
    await fireContainer(el)
    expect(log.seq()).toEqual([{ step: 'container', value: CONTENT_H }])
    log.restore()
  })

  it('点丸 = 平滑回底,只往下写,不回头', async () => {
    const { el } = await mount()
    const log = recordScrollWrites(el, () => 0)
    log.step('harness:scroll-up')
    await act(async () => {
      el.scrollTop = 0
      fireEvent.scroll(el)
    })
    log.step('grew:browsing')
    await fireColumn(el, 900)
    log.step('jump')
    await act(async () => {
      source().getState()
    })
    const pill = document.querySelector('[data-testid="chat-follow-pill"]')
    if (pill) await act(async () => void fireEvent.click(pill))
    expect(pill).not.toBeNull()
    await waitFor(() => expect(log.seq().at(-1)?.value).toBe(CONTENT_H - el.clientHeight))
    const jumped = log.seq().filter((row) => row.step === 'jump').map((row) => row.value)
    expect(jumped).toEqual([...jumped].sort((a, b) => a - b))
    log.restore()
  })
})

describe('停靠', () => {
  it('停靠中那一批尺寸变化一次 `scrollTop` 都不写', async () => {
    const { el, setVisible } = await mount()
    const log = recordScrollWrites(el, () => 0)
    log.step('park')
    await setVisible(false)
    log.step('ro-while-parked')
    await fireColumn(el, 900)
    expect(log.seq()).toEqual([])
    log.restore()
  })

  it('取回那一拍:跟底档照旧贴底,浏览档回到记下的那个位置', async () => {
    const { el, setVisible } = await mount()
    const log = recordScrollWrites(el, () => el.scrollTop)
    log.step('harness:scroll-up')
    await act(async () => {
      el.scrollTop = 120
      fireEvent.scroll(el)
    })
    log.step('park')
    await setVisible(false)
    log.step('unpark')
    await setVisible(true)
    log.step('ro-after-unpark')
    await act(async () => {
      el.scrollTop = 0
    })
    await fireColumn(el, 900)
    expect(log.seq()).toEqual([
      { step: 'harness:scroll-up', value: 120 },
      { step: 'ro-after-unpark', value: 0 },
      { step: 'ro-after-unpark', value: 120 },
    ])
    log.restore()
  })
})

describe('展开意图', () => {
  it('贴底展开:长高那一拍写的就是新的底', async () => {
    const { el, view } = await mount()
    const fold = view.container.querySelector('[data-testid="compact-seam-label"]')
    if (!fold) throw new Error('这一屏上没有可展开的折 —— 夹具里那条 session/compacted 没画出折痕')
    const log = recordScrollWrites(el, () => CONTENT_H - VIEWPORT)
    log.step('expand')
    await act(async () => void fireEvent.click(fold))
    log.step('grew:stick')
    await fireColumn(el, 900)
    expect(log.seq().filter((row) => row.step === 'grew:stick')).toEqual([
      { step: 'grew:stick', value: CONTENT_H },
    ])
    log.restore()
  })

  it('离底展开:窗口内长高一次 `scrollTop` 都不写;窗口过了也不把人拽到底', async () => {
    const { el, view } = await mount()
    const fold = view.container.querySelector('[data-testid="compact-seam-label"]')
    if (!fold) throw new Error('这一屏上没有可展开的折 —— 夹具里那条 session/compacted 没画出折痕')
    const log = recordScrollWrites(el, () => CONTENT_H - VIEWPORT)
    log.step('harness:scroll-up')
    await act(async () => {
      el.scrollTop = 120
      fireEvent.scroll(el)
    })
    log.step('expand')
    await act(async () => void fireEvent.click(fold))
    log.step('grew:in-window')
    await fireColumn(el, 900)
    expect(log.seq().filter((row) => row.step !== 'harness:scroll-up')).toEqual([])
    log.step('grew:after-window')
    const realNow = performance.now.bind(performance)
    const shifted = realNow() + EXPAND_HOLD_MS + 50
    Object.defineProperty(performance, 'now', { configurable: true, value: () => shifted })
    await fireColumn(el, 920)
    Object.defineProperty(performance, 'now', { configurable: true, value: realNow })
    expect(log.seq().filter((row) => row.step === 'grew:after-window')).toEqual([])
    log.restore()
  })
})

describe('发送落位', () => {
  it('贴底时发送:座位先写到位,再一步滑到落点', async () => {
    document.documentElement.setAttribute('data-motion-tier', 'none')
    const { el } = await mount()
    const log = recordScrollWrites(el, () => 0)
    log.step('send')
    await act(async () => {
      source().getState().send('再问一句')
    })
    const seq = log.seq()
    expect(seq.every((row) => row.step === 'send')).toBe(true)
    expect(seq.length).toBeLessThanOrEqual(1)
    log.restore()
  })

  it('人上翻着发送:一像素不动(规矩 ⑦)', async () => {
    document.documentElement.setAttribute('data-motion-tier', 'none')
    const { el } = await mount()
    const log = recordScrollWrites(el, () => el.scrollTop)
    log.step('harness:scroll-up')
    await act(async () => {
      el.scrollTop = 0
      fireEvent.scroll(el)
    })
    log.step('send')
    await act(async () => {
      source().getState().send('再问一句')
    })
    expect(log.seq()).toEqual([{ step: 'harness:scroll-up', value: 0 }])
    log.restore()
  })
})

describe('扩窗保位', () => {
  const ROW_H = 100
  const TURNS = 30

  function bigLedger(turns: number): Ledger[] {
    const out: Ledger[] = [created(1)]
    let seq = 1
    for (let turn = 0; turn < turns; turn += 1) {
      out.push(userMessage((seq += 1), `bm${turn}`, `第 ${turn} 问`))
      out.push(runStart((seq += 1), `br${turn}`, `ba${turn}`))
      out.push(chunks((seq += 1), `br${turn}`, `ba${turn}`, [`第 ${turn} 答`]))
      out.push(runEnd((seq += 1), `br${turn}`))
    }
    return out
  }

  it('往前扩一批:一次绝对赋值,写的是「原位 + 长高了多少」', async () => {
    const rows = () => document.querySelectorAll('[data-message-id]').length
    for (const undo of restore.splice(1)) undo()
    const originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => rows() * ROW_H,
    })
    restore.push(() => {
      if (originalScrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', originalScrollHeight)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
    })
    const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => VIEWPORT })
    restore.push(() => {
      if (originalClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight)
      else Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
    })

    configureChatPort(port(bigLedger(TURNS)))
    chatSources.acquire(SESSION)
    await waitFor(() => expect(source().getState().messages.length).toBe(TURNS * 2))
    const ref = createRef<HTMLDivElement>()
    await act(async () => {
      render(<ChatStream sessionId={SESSION} scrollRef={ref} />)
    })
    const el = ref.current
    if (!el) throw new Error('滚动容器没到手')
    const before = rows()
    const log = recordScrollWrites(el, () => 0)
    log.step('harness:scroll-to-top')
    el.scrollTop = VIEWPORT
    const top = el.scrollTop
    log.step('prepend')
    await act(async () => {
      fireEvent.scroll(el)
    })
    const grew = (rows() - before) * ROW_H
    expect(grew).toBeGreaterThan(0)
    expect(log.seq()).toEqual([
      { step: 'harness:scroll-to-top', value: VIEWPORT },
      { step: 'prepend', value: top + grew },
    ])
    log.restore()
  })
})

