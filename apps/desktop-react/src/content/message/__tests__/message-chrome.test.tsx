import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ChatStream } from '../../ChatStream'
import { elapsedMs, readoutTone } from '../TailSlot'
import { STALL_HARD_MS, STALL_SOFT_MS } from '../../../components/motion'
import { configureChatPort, type ChatPort } from '../../../data/chat-port'
import { useChatSource } from '../../../data/chat-source'
import { configureComposerSink } from '../../../composer/sink'
import { useExposeStore } from '../../../expose/store'
import { useStageStore } from '../../../stage/store'


const T0 = 1_700_000_000_000
const SESSION = 's-chrome'

type Ledger = { seq: number; time: number; type: string; data: unknown }

const created = (seq: number): Ledger => ({
  seq,
  time: T0,
  type: 'session/created',
  data: { sessionId: SESSION },
})
const userMessage = (seq: number, id: string, content: string): Ledger => ({
  seq,
  time: T0,
  type: 'user/message',
  data: { message: { id, role: 'user', content, timestamp: T0 } },
})
const runStart = (seq: number, runId: string, assistantMessageId: string, at = T0): Ledger => ({
  seq,
  time: at,
  type: 'run/start',
  data: { runId, kind: 'chat', assistantMessageId, timestamp: at },
})
const chunks = (seq: number, runId: string, messageId: string, text: string[]): Ledger => ({
  seq,
  time: T0,
  type: 'assistant/chunks',
  data: {
    runId,
    requestIndex: 0,
    messageId,
    partIndex: 0,
    kind: 'text',
    time0: T0,
    dt: text.map((_, i) => i),
    text,
  },
})
const runEnd = (seq: number, runId: string): Ledger => ({
  seq,
  time: T0,
  type: 'run/end',
  data: { runId, outcome: 'completed' },
})

const retried: Array<{ sessionId: string; messageId: string }> = []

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
    retryMessage: async (sessionId, messageId) => {
      retried.push({ sessionId, messageId })
      return { success: true }
    },
    listPendingPermissions: async () => ({ success: true, pending: [] }),
    respondPermission: async () => ({ success: true }),
  }
}

async function mount(ledger: Ledger[]) {
  configureChatPort(port(ledger))
  useExposeStore.setState({ currentSessionId: SESSION })
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<ChatStream sessionId={SESSION} />)
  })
  await waitFor(() => expect(useChatSource.getState().status).not.toBe('loading'))
  return view
}

const streamingLedger = (at = T0): Ledger[] => [
  created(1),
  userMessage(2, 'm1', '你好'),
  runStart(3, 'r1', 'a1', at),
  chunks(4, 'r1', 'a1', ['好的,我', '来看看']),
]

const settledLedger = (): Ledger[] => [...streamingLedger(), runEnd(5, 'r1')]

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  useChatSource.getState().reset()
  useExposeStore.setState({ currentSessionId: '' })
  retried.length = 0
})

afterEach(async () => {
  await act(async () => {
    useChatSource.getState().reset()
  })
  configureChatPort(undefined)
  configureComposerSink(undefined)
})

describe('① / ② 同一个位置,永远只有一个在', () => {
  it('流式中:尾槽读数行已退役,动作行在自己那一格里暗着(inert)', async () => {
    await mount(streamingLedger())
    expect(screen.queryByTestId('chat-readout')).toBeNull()
    expect(screen.queryByTestId('chat-stop')).toBeNull()
    expect(screen.queryByTestId('chat-tail-slot')).toBeNull()
    expect(screen.getByTestId('chat-chrome').getAttribute('data-face')).toBe('none')
    const actions = screen.getByTestId('chat-actions')
    expect(actions.closest('[inert]')).toBeTruthy()
  })

  it('完成后:动作行接位(复制 / 重试)', async () => {
    await mount(settledLedger())
    expect(screen.queryByTestId('chat-readout')).toBeNull()
    expect(screen.queryByTestId('chat-tail-slot')).toBeNull()
    expect(screen.getByTestId('chat-chrome').getAttribute('data-face')).toBe('actions')
    const actions = screen.getByTestId('chat-actions')
    expect(actions.closest('[inert]')).toBeNull()
    expect([...actions.querySelectorAll('button')].map((el) => el.getAttribute('aria-label'))).toEqual(['复制', '重试'])
    expect(actions.textContent).toBe('')
  })

  it('用户消息没有动作行(编辑重发是另一件事,留账)', async () => {
    const { container } = await mount(settledLedger())
    const user = container.querySelector('[data-role="user"]')
    expect(user?.querySelector('[data-testid="chat-actions"]')).toBeNull()
  })
})

describe('③ 幽灵:常驻占位,只动 opacity', () => {
  const css = readFileSync(path.resolve(__dirname, '../MessageChrome.module.css'), 'utf-8')
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')

  it('常态 opacity:0,浮现走 --dur-hover-fade', () => {
    expect(rules).toMatch(/\.actions\s*\{[^}]*opacity:\s*0/)
    expect(rules).toMatch(/\.actions\s*\{[^}]*transition:\s*opacity\s+var\(--dur-hover-fade\)/)
  })

  it('判据是**整条消息**的 hover,外加 focus-within(键盘也算在看)', () => {
    expect(rules).toMatch(/\[data-message-id\]:hover\s+\.actions/)
    expect(rules).toMatch(/\.actions:focus-within/)
  })

  it('零位移:不许用 display / visibility 藏它(那会在浮现时推走下文)', () => {
    expect(rules).not.toMatch(/\.actions\s*\{[^}]*display:\s*none/)
    expect(rules).not.toMatch(/visibility/)
    expect(rules).not.toMatch(/\.actions\s*\{[^}]*(background|border)/)
  })
})

describe('④⑤⑥ 三颗钮真的接在那三条线上', () => {
  it('重试发出 command:retry-message,带的是这条消息的 id', async () => {
    await mount(settledLedger())
    await act(async () => {
      fireEvent.click(screen.getByTestId('chat-action-retry'))
    })
    await waitFor(() => expect(retried).toHaveLength(1))
    expect(retried[0]).toEqual({ sessionId: SESSION, messageId: 'a1' })
  })

  it('复制进剪贴板的是折叠产物上的整条正文', async () => {
    const writeText = vi.fn(async (_text: string) => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    await mount(settledLedger())
    await act(async () => {
      fireEvent.click(screen.getByTestId('chat-action-copy'))
    })
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText.mock.calls[0][0]).toBe('好的,我来看看')
    await waitFor(() => expect(screen.getByTestId('chat-action-copy').getAttribute('aria-label')).toBe('已复制'))
  })
})

describe('重试钮:引擎在跑时禁灰', () => {
  const busyAgainLedger = (): Ledger[] => [...settledLedger(), runStart(6, 'r2', 'a2')]

  it('引擎闲着:钮点得动', async () => {
    await mount(settledLedger())
    const button = screen.getByTestId('chat-action-retry') as HTMLButtonElement
    expect(button.disabled).toBe(false)
  })

  const actionIn = (messageId: string, testId: string): HTMLButtonElement => {
    const row = document.querySelector(`[data-message-id="${messageId}"]`)
    if (!row) throw new Error(`账本上没有 ${messageId} 这一行`)
    const el = row.querySelector(`[data-testid="${testId}"]`)
    if (!(el instanceof HTMLButtonElement)) throw new Error(`${messageId} 那一行里没有 ${testId}`)
    return el
  }

  it('引擎在跑:钮禁着,点下去一条命令都不发', async () => {
    await mount(busyAgainLedger())
    const button = actionIn('a1', 'chat-action-retry')
    expect(button.disabled).toBe(true)

    await act(async () => {
      fireEvent.click(button)
    })
    expect(retried).toHaveLength(0)
  })

  it('复制钮不受牵连(禁的是重试这一件事,不是整行)', async () => {
    await mount(busyAgainLedger())
    expect(actionIn('a1', 'chat-action-copy').disabled).toBe(false)
  })

  it('禁灰配方与库件同源:只降透明度,hover 那一格挂 :not(:disabled)', () => {
    const rules = readFileSync(
      path.resolve(__dirname, '../MessageChrome.module.css'),
      'utf-8',
    ).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rules).toMatch(/\.ghost:disabled\s*\{[^}]*opacity:\s*var\(--btn-disabled-o\)/)
    expect(rules).toMatch(/\.ghost:hover:not\(:disabled\)/)
  })
})

describe('⑦ 耗时的口径', () => {
  it('从给定起点算', () => {
    expect(elapsedMs(T0, T0 + 2_345)).toBe(2_345)
    expect(elapsedMs(T0, T0)).toBe(0)
  })

  it('时钟回拨 / 未来时刻按 0 算,不显示负数', () => {
    expect(elapsedMs(T0, T0 - 5_000)).toBe(0)
  })
})

describe('§6.6 活性读数:三档', () => {
  it('阈值以内 = 在流;软阈值起 = 静默;硬阈值起 = 可能卡住', () => {
    expect(readoutTone(0)).toBe('live')
    expect(readoutTone(STALL_SOFT_MS)).toBe('live')
    expect(readoutTone(STALL_SOFT_MS + 1)).toBe('stalled')
    expect(readoutTone(STALL_HARD_MS)).toBe('stalled')
    expect(readoutTone(STALL_HARD_MS + 1)).toBe('stuck')
  })
})
