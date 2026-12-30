import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { ChatStream } from '../ChatStream'
import { configureChatPort } from '../../data/chat-port'
import { chatSources } from '../../data/chat-source'
import { useExposeStore } from '../../expose/store'
import { useStageStore } from '../../stage/store'


const T0 = 1_700_000_000_000
const SESSION = 'seat'

type Ledger = { seq: number; time: number; type: string; data: unknown }

const LEDGER: Ledger[] = [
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
    type: 'run/start',
    data: { runId: 'r1', kind: 'chat', assistantMessageId: 'a1', timestamp: T0 },
  },
  {
    seq: 4,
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
]

function port(ledger: Ledger[]) {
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

const source = (id = SESSION) => chatSources.ensure(id)

async function mount(sessionId = SESSION) {
  const ref = { current: null as HTMLDivElement | null }
  configureChatPort(port(LEDGER))
  useExposeStore.setState({ currentSessionId: sessionId })
  const view = await act(async () =>
    render(<ChatStream sessionId={sessionId} scrollRef={ref} />),
  )
  await waitFor(() => expect(source(sessionId).getState().status).not.toBe('loading'))
  return { ref, view }
}

const seatOf = (container: HTMLElement) => container.querySelector('[data-seat]')

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  source().getState().reset()
  useExposeStore.setState({ currentSessionId: '' })
})

afterEach(async () => {
  await act(async () => {
    source().getState().reset()
  })
  configureChatPort(undefined)
})

describe('座位的寿命', () => {
  it('进场没有座位 —— 那一格在,但高是 0(它是「刚发送的这一轮」的产物,不落盘)', async () => {
    const { view } = await mount()
    const seat = seatOf(view.container) as HTMLElement | null
    expect(seat).toBeTruthy()
    expect(seat!.style.height === '' || seat!.style.height === '0px').toBe(true)
  })

  it('那一格常驻:它的负前边距抵掉列的那一格 `gap`(所以高 0 时视觉上恒等)', async () => {
    const { view } = await mount()
    const seat = seatOf(view.container) as HTMLElement
    expect(seat.className).toMatch(/seat/)
    expect(seat.getAttribute('aria-hidden')).toBe('true')
  })

  it('发送那一拍建出来,而且它**不是一条消息**', async () => {
    const { view } = await mount()
    await act(async () => {
      source().getState().send('再问一句')
    })
    const seat = seatOf(view.container)
    expect(seat).toBeTruthy()
    expect(seat!.hasAttribute('data-message-id')).toBe(false)
    expect(seat!.getAttribute('aria-hidden')).toBe('true')
    expect(seat!.nextElementSibling).toBeNull()
    expect((seat as HTMLElement).style.height === '' || (seat as HTMLElement).style.height === '0px').toBe(true)
  })

  it('下一次发送由同一个节点原位接管(上面的旧内容一像素不动)', async () => {
    const { view } = await mount()
    await act(async () => {
      source().getState().send('第一句')
    })
    const first = seatOf(view.container)
    await act(async () => {
      source().getState().send('第二句')
    })
    expect(seatOf(view.container)).toBe(first)
  })

  it('换会话 = 没有座位(基准按会话记,不带上一条会话的账)', async () => {
    const { view } = await mount()
    await act(async () => {
      source().getState().send('再问一句')
    })
    expect(seatOf(view.container)).toBeTruthy()
    await act(async () => {
      view.rerender(<ChatStream sessionId="seat-2" scrollRef={{ current: null }} />)
    })
    await waitFor(() => {
      const seat = seatOf(view.container) as HTMLElement | null
      expect(seat).toBeTruthy()
      expect(seat!.style.height === '' || seat!.style.height === '0px').toBe(true)
    })
    await act(async () => {
      source('seat-2').getState().reset()
    })
  })
})

describe('人往上翻着发送:一像素不动(规矩 ⑦,既有裁定)', () => {
  it('浏览中发送不建座位、不滑屏', async () => {
    const { ref, view } = await mount()
    const el = ref.current!
    el.scrollTop = 0
    await act(async () => {
      fireEvent.scroll(el)
    })
    await act(async () => {
      source().getState().send('再问一句')
    })
    expect(el.scrollTop).toBe(0)
    const seat = seatOf(view.container) as HTMLElement | null
    expect(seat === null || seat.style.height === '' || seat.style.height === '0px').toBe(true)
  })
})

describe('座位的写点经 FrameCoalescer,不在观察器回调里', () => {
  const source = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ChatStream.tsx'),
    'utf-8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')

  const portSource = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../viewport/scroll-port.ts'),
    'utf-8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')
  const padSource = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../viewport/tail-pad.ts'),
    'utf-8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')

  it('只有一处碰垫块的 style', () => {
    expect([...portSource.matchAll(/\.style\.height\s*=/g)]).toHaveLength(1)
    expect([...source.matchAll(/\.style\.height\s*=/g)]).toHaveLength(0)
  })

  it('量座位那只函数排的是下一帧,不是当场写', () => {
    expect(padSource).toMatch(/this\.#coalescer\.schedule\(\)/)
    const measure = /measure\(\): number \{([\s\S]*?)\n {2}\}/.exec(padSource)?.[1] ?? ''
    expect(measure).not.toBe('')
    expect(measure).not.toMatch(/flushNow\(\)/)
    expect(measure).not.toMatch(/writePadHeight/)
  })
})

describe('刚发出的那一行按真实高度排版', () => {
  it('在途的一行与最后两行不走 content-visibility: auto(首帧占位高度会把发送的落点算错)', () => {
    const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ChatStream.module.css'), 'utf-8')
    expect(css).toMatch(/\.row\[data-pending\],\s*\.column > \.row:nth-last-of-type\(-n \+ 2\) \{\s*content-visibility: visible;/)
  })
})
