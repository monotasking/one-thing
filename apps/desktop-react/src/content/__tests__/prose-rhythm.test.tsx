import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ChatStream } from '../ChatStream'
import { configureChatPort, type ChatPort } from '../../data/chat-port'
import { useChatSource } from '../../data/chat-source'
import { useExposeStore } from '../../expose/store'
import { useStageStore } from '../../stage/store'


const T0 = 1_700_000_000_000
const SESSION = 's-rhythm'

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
const runStart = (seq: number, runId: string, assistantMessageId: string): Ledger => ({
  seq,
  time: T0,
  type: 'run/start',
  data: { runId, kind: 'chat', assistantMessageId, timestamp: T0 },
})
const chunks = (
  seq: number,
  runId: string,
  messageId: string,
  partIndex: number,
  kind: 'text' | 'reasoning',
  text: string[],
): Ledger => ({
  seq,
  time: T0,
  type: 'assistant/chunks',
  data: {
    runId,
    requestIndex: 0,
    messageId,
    partIndex,
    kind,
    time0: T0,
    dt: text.map((_, i) => i),
    text,
  },
})
const toolCall = (seq: number, runId: string, messageId: string, callId: string, name: string): Ledger => ({
  seq,
  time: T0,
  type: 'tool/call',
  data: { runId, messageId, callId, name, argumentsRaw: '{}' },
})
const toolResult = (seq: number, runId: string, callId: string): Ledger => ({
  seq,
  time: T0,
  type: 'tool/result',
  data: { runId, callId, isError: false, resultPreview: '读到了', result: { text: '读到了' } },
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

const MIXED: Ledger[] = [
  created(1),
  userMessage(2, 'm1', '混排一条'),
  runStart(3, 'r1', 'a1'),
  chunks(4, 'r1', 'a1', 0, 'reasoning', ['先想一下怎么做']),
  chunks(5, 'r1', 'a1', 1, 'text', ['开头一段。\n\n## 二级标题\n\n- 一项\n- 二项\n']),
  toolCall(6, 'r1', 'a1', 'c1', 'read'),
  toolResult(7, 'r1', 'c1'),
  chunks(8, 'r1', 'a1', 2, 'text', ['中间一段。\n\n```ts\nconst a = 1\n```\n']),
  toolCall(9, 'r1', 'a1', 'c2', 'bash'),
  toolResult(10, 'r1', 'c2'),
  toolCall(11, 'r1', 'a1', 'c3', 'bash'),
  toolResult(12, 'r1', 'c3'),
  toolCall(13, 'r1', 'a1', 'c4', 'bash'),
  toolResult(14, 'r1', 'c4'),
  chunks(15, 'r1', 'a1', 3, 'text', ['收尾一段。']),
]

function identify(el: Element): string {
  const marks = ['data-block-kind', 'data-tool-card', 'data-tool-status-head', 'data-research-id', 'data-testid']
  const bits = marks.flatMap((name) => {
    const value = el.getAttribute(name)
    return value === null ? [] : [value === '' ? name : `${name}=${value}`]
  })
  return `${el.tagName.toLowerCase()}${bits.length ? `[${bits.join(' ')}]` : ''}`
}

const SIMPLE: Ledger[] = [
  created(1),
  userMessage(2, 'm1', '读一下'),
  runStart(3, 'r1', 'a1'),
  chunks(4, 'r1', 'a1', 0, 'text', ['这就去读。']),
  toolCall(5, 'r1', 'a1', 'c1', 'read'),
  toolResult(6, 'r1', 'c1'),
]

const NESTED_IN_LIST: Ledger[] = [
  created(1),
  userMessage(2, 'm1', '项里放段码'),
  runStart(3, 'r1', 'a1'),
  chunks(4, 'r1', 'a1', 0, 'text', ['开头一段。\n\n- 看这段:\n\n  ```lua\n  print(1)\n  ```\n\n- 下一项\n']),
]

async function mountLedger(ledger: Ledger[]) {
  configureChatPort(port(ledger))
  useExposeStore.setState({ currentSessionId: SESSION })
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<ChatStream sessionId={SESSION} />)
  })
  await waitFor(() => expect(useChatSource.getState().status).not.toBe('loading'))
  return view
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  useChatSource.getState().reset()
  useExposeStore.setState({ currentSessionId: '' })
})

afterEach(async () => {
  await act(async () => {
    useChatSource.getState().reset()
  })
  configureChatPort(undefined)
})

describe('节奏换轨:只许间距变,不许次序变', () => {
  it('混排消息的直接子项序列与换轨前逐项相同', async () => {
    const { container } = await mountLedger(MIXED)
    const row = container.querySelector('[data-message-id="a1"]')
    expect(row).toBeTruthy()
    const children = Array.from(row!.children).map(identify)
    expect(children).toEqual([
      'p',
      'h2',
      'ul',
      'section[data-block-kind=code]',
      'p',
      'div[data-tool-card=true]',
      'div[data-testid=chat-chrome]',
    ])
  })

  it('每一条消息都是一块 typeset 排版区', async () => {
    const { container } = await mountLedger(SIMPLE)
    const rows = [...container.querySelectorAll('[data-message-id]')]
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.classList.contains('typeset')).toBe(true)
  })

  it('单卡形:正文 → 工具卡,次序与换轨前相同', async () => {
    const { container } = await mountLedger(SIMPLE)
    const row = container.querySelector('[data-message-id="a1"]')!
    expect(Array.from(row.children).map(identify)).toEqual([
      'p',
      'div[data-tool-card=true]',
      'div[data-testid=chat-chrome]',
    ])
  })

  it('项内嵌块形:列表仍是**一个**直接子项,围栏待在项里没被抬到行一级', async () => {
    const { container } = await mountLedger(NESTED_IN_LIST)
    const row = container.querySelector('[data-message-id="a1"]')!
    expect(Array.from(row.children).map(identify)).toEqual([
      'p',
      'ul',
      'div[data-testid=chat-chrome]',
    ])
    const nested = row.querySelector('li [data-block-kind="code"]')
    expect(nested, '围栏应当画成代码块的壳,且就长在 <li> 里').toBeTruthy()
    expect(row.textContent).not.toContain('```')
  })

  it('工具卡是消息框的直接子项,头上没有过程头,也没有终点标记', async () => {
    for (const ledger of [MIXED, SIMPLE]) {
      await act(async () => {
        useChatSource.getState().reset()
      })
      const { container } = await mountLedger(ledger)
      const rows = container.querySelectorAll('[data-message-id="a1"]')
      const row = rows[rows.length - 1]
      const cards = Array.from(row.querySelectorAll('[data-tool-card]'))
      expect(cards.length).toBeGreaterThan(0)
      expect(row.querySelector('[data-working-group]')).toBeNull()
      expect(row.querySelector('[data-tool-status-head]')).toBeNull()
      expect(row.querySelector('[data-turn-fold-end]')).toBeNull()
      for (const card of cards) expect(card.parentElement).toBe(row)
    }
  })
})

describe('正文列与 Composer 列同源', () => {
  const chat = readFileSync(path.resolve(__dirname, '../ChatStream.module.css'), 'utf-8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const composer = readFileSync(
    path.resolve(__dirname, '../../composer/components/Composer.module.css'),
    'utf-8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')

  it('Composer 的 .wrap 与聊天列读同一个 --pr-col', () => {
    expect(composer).toMatch(/\.wrap\s*\{[^}]*max-width:\s*var\(--pr-col\)/)
    expect(chat).toMatch(/\.columnGeometry\s*\{[^}]*max-width:\s*var\(--pr-col\)/)
  })

  it('两条列的左右内缩同为 --sp-4', () => {
    expect(composer).toMatch(/\.wrap\s*\{[^}]*padding:\s*0 var\(--sp-4\)/)
    expect(chat).toMatch(/\.columnGeometry\s*\{[^}]*padding-inline:\s*var\(--sp-4\)/)
  })

  it('--chat-col 已经退役 —— 全仓零消费者', () => {
    const tokens = readFileSync(path.resolve(__dirname, '../../styles/tokens.css'), 'utf-8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    expect(tokens).not.toMatch(/--chat-col\s*:/)
    expect(composer).not.toContain('--chat-col')
    expect(chat).not.toContain('--chat-col')
  })
})
