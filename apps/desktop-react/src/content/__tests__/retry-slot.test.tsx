import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { ChatStream } from '../ChatStream'
import { configureChatPort } from '../../data/chat-port'
import { chatSources } from '../../data/chat-source'
import { useExposeStore } from '../../expose/store'
import { useStageStore } from '../../stage/store'


const T0 = 1_700_000_000_000
const SESSION = 'retry-slot'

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
  { seq: 5, time: T0, type: 'run/end', data: { runId: 'r1', outcome: 'completed' } },
]

const source = () => chatSources.ensure(SESSION)

async function mount() {
  configureChatPort({
    ready: async () => undefined,
    readPage: () => Promise.reject(new Error('no page in this fake port')),
    readToolResult: () => Promise.resolve(undefined),
    listRaw: async () => ({ events: [...LEDGER] as never }),
    readBlob: async () => ({}),
    onSessionEvent: () => () => undefined,
    onSessionStream: () => () => undefined,
    sendMessage: async () => ({ success: true }),
    abort: async () => ({ success: true }),
    retryMessage: async () => ({ success: true }),
    listPendingPermissions: async () => ({ success: true, pending: [] }),
    respondPermission: async () => ({ success: true }),
  })
  useExposeStore.setState({ currentSessionId: SESSION })
  const view = await act(async () => render(<ChatStream sessionId={SESSION} />))
  await waitFor(() => expect(source().getState().status).not.toBe('loading'))
  return view
}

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

describe('按下即开槽', () => {
  it('按下之前:尾槽空着,旧回答也没在折', async () => {
    const { container } = await mount()
    expect(screen.queryByTestId('chat-tail-slot')).toBeNull()
    expect(screen.queryByTestId('chat-streaming')).toBeNull()
    expect(container.querySelector('[data-message-id="a1"]')?.className).not.toMatch(/Retiring/)
  })

  it('`retryPending` 一在场:尾槽当场翻成在跑,旧回答当场开始上折', async () => {
    const { container } = await mount()
    await act(async () => {
      source().getState().regenerate('a1')
    })
    expect(source().getState().retryPending?.messageId).toBe('a1')
    expect(screen.queryByTestId('chat-tail-slot')).toBeNull()
    expect(screen.queryByTestId('chat-streaming')).toBeNull()
    const row = container.querySelector('[data-message-id="a1"]')
    expect(row?.className).toMatch(/Retiring/)
  })

  it('回音住在列尾那一格尾槽里,不在任何一条消息行里', async () => {
    const { container } = await mount()
    await act(async () => {
      source().getState().regenerate('a1')
    })
    const retiring = container.querySelector('[data-message-id="a1"]')
    expect(retiring?.querySelector('[data-testid="chat-streaming"]')).toBeNull()
    expect(screen.queryByTestId('chat-streaming')).toBeNull()
    expect(screen.queryByTestId('chat-tail-slot')).toBeNull()
    expect(container.querySelector('[data-retry-of]')).toBeNull()
    expect(screen.queryByTestId('waiting-seam')).toBeNull()
  })

  it('真空里不画读数:没有起点就不编一个', async () => {
    await mount()
    await act(async () => {
      source().getState().regenerate('a1')
    })
    expect(screen.queryByTestId('chat-tail-slot')).toBeNull()
    expect(screen.queryByTestId('chat-streaming')).toBeNull()
    expect(screen.queryByTestId('chat-readout')).toBeNull()
  })
})

describe('源文本:上折是高度过渡,落位排在「那一发回来了」那一拍', () => {
  const hookSrc = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../viewport/use-viewport-anchor.ts'),
    'utf-8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')
  const anchorSrc = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../viewport/anchor.ts'),
    'utf-8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')
  const css = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ChatStream.module.css'),
    'utf-8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')

  it('`.rowRetiring` 走 --dur-card-flip 的高度过渡(不是直接卸载)', () => {
    const rule = /\.rowRetiring\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toMatch(/interpolate-size:\s*allow-keywords/)
    expect(rule).toMatch(/height:\s*0/)
    expect(rule).toMatch(/transition:[\s\S]*height var\(--dur-card-flip\)/)
  })

  it('落位排在 `retryPending` **清闩**那一拍,不是按下那一拍', () => {
    const effect = /const seenRetryRef = useRef\(retryingId\)([\s\S]*?)\}, \[retryingId, anchor\]\)/
      .exec(hookSrc)?.[1] ?? ''
    expect(effect).not.toBe('')
    expect(effect).toMatch(/if \(was === undefined \|\| retryingId !== undefined\) return/)
    expect(effect).toMatch(/anchor\.landOnRetry\(\)/)
  })

  it('气泡已经在视口里就不滑(规矩 ⑥ 的字面)', () => {
    const fn = /landOnRetry\(\): void \{([\s\S]*?)\n {2}\}/.exec(anchorSrc)?.[1] ?? ''
    expect(fn).not.toBe('')
    expect(fn).toMatch(/if \(rect\.top >= view\.top && rect\.bottom <= view\.bottom\) return/)
  })

  it('发送与重试落到置顶线走的是**同一段插值**(一个产地)', () => {
    expect([...anchorSrc.matchAll(/this\.#slide = new Slide\(/g)]).toHaveLength(1)
    expect([...anchorSrc.matchAll(/this\.#slide\.to\(target\)/g)]).toHaveLength(2)
  })
})
