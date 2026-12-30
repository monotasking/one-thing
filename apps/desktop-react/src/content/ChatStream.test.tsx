import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ChatStream } from './ChatStream'
import { EXIT_MS, SCROLL_ANCHOR_SETTLE_MS } from '../components/motion'
import { configureChatPort, type ChatPort } from '../data/chat-port'
import { chatSources } from '../data/chat-source'
import {
  readSessionScrollAnchor,
  resetSessionViewStates,
  saveSessionScrollAnchor,
  type ScrollAnchor,
} from '../data/session-view-state'
import { CHAT_TAIL_WINDOW, CHAT_WINDOW_STEP, resetChatWindows } from './chat-window'
import { resetRowHeights, rowHeightsOf } from './row-heights'
import { PanelVisibilityContext } from './visibility'

import { useExposeStore } from '../expose/store'
import { useStageStore } from '../stage/store'


const T0 = 1_700_000_000_000
const SESSION = 's1'

let roCallbacks: ResizeObserverCallback[] = []

class FakeResizeObserver implements ResizeObserver {
  readonly #cb: ResizeObserverCallback
  constructor(cb: ResizeObserverCallback) {
    this.#cb = cb
    roCallbacks.push(cb)
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {
    roCallbacks = roCallbacks.filter((cb) => cb !== this.#cb)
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
    roCallbacks = []
    if (original) Object.defineProperty(globalThis, 'ResizeObserver', original)
    else Reflect.deleteProperty(globalThis as object, 'ResizeObserver')
  }
}

async function fireContentGrew(el: HTMLDivElement, height: number) {
  const column = el.firstElementChild
  if (!column) throw new Error('滚动容器里没有内容列')
  const entry = { target: column, contentRect: { height } } as unknown as ResizeObserverEntry
  await act(async () => {
    for (const cb of [...roCallbacks]) cb([entry], {} as ResizeObserver)
  })
}

function countScrollWrites(el: HTMLElement): { count: () => number; restore: () => void } {
  let value = el.scrollTop
  let writes = 0
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => value,
    set: (next: number) => {
      writes += 1
      value = next
    },
  })
  return { count: () => writes, restore: () => void Reflect.deleteProperty(el, 'scrollTop') }
}

const sessionSource = () => chatSources.ensure(SESSION)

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
const toolCall = (seq: number, runId: string, messageId: string): Ledger => ({
  seq,
  time: T0,
  type: 'tool/call',
  data: { runId, messageId, callId: 'c1', name: 'read', argumentsRaw: '{}' },
})
const recipe = (seq: number, runId: string, maxTokens: number): Ledger => ({
  seq,
  time: T0,
  type: 'request/recipe',
  data: { runId, requestIndex: 1, systemPromptHash: 'h', toolsHash: 't', messages: [], params: { maxTokens } },
})
const response = (
  seq: number,
  runId: string,
  messageId: string,
  usage: { outputTokens: number; reasoningTokens?: number },
): Ledger => ({
  seq,
  time: T0,
  type: 'request/response',
  data: { runId, requestIndex: 1, messageId, usage: { inputTokens: 10, ...usage } },
})
const requestEnd = (seq: number, runId: string, stopReason: string): Ledger => ({
  seq,
  time: T0,
  type: 'request/end',
  data: { runId, requestIndex: 1, stopReason },
})
const runEnd = (seq: number, runId: string): Ledger => ({
  seq,
  time: T0,
  type: 'run/end',
  data: { runId, outcome: 'completed' },
})
const toolResult = (seq: number, runId: string): Ledger => ({
  seq,
  time: T0,
  type: 'tool/result',
  data: { runId, callId: 'c1', isError: false, resultPreview: '读到了', result: { text: '读到了' } },
})

let sendResult: () => Promise<{ success: boolean; error?: string }> = async () => ({ success: true })

function port(ledger: Ledger[]): ChatPort {
  return {
    ready: async () => undefined,
    readPage: () => Promise.reject(new Error('no page in this fake port')),
    readToolResult: () => Promise.resolve(undefined),
    listRaw: async () => ({ events: [...ledger] as never }),
    readBlob: async () => ({}),
    onSessionEvent: () => () => undefined,
    onSessionStream: () => () => undefined,
    sendMessage: async () => sendResult(),
    abort: async () => ({ success: true }),
    retryMessage: async () => ({ success: true }),
    listPendingPermissions: async () => ({ success: true, pending: [] }),
    respondPermission: async () => ({ success: true }),
  }
}

async function mount(ledger: Ledger[], sessionId = SESSION) {
  configureChatPort(port(ledger))
  useExposeStore.setState({ currentSessionId: sessionId })
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<ChatStream sessionId={sessionId} />)
  })
  if (sessionId) await waitFor(() => expect(sessionSource().getState().status).not.toBe('loading'))
  return view
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  sessionSource().getState().reset()
  useExposeStore.setState({ currentSessionId: '' })
  sendResult = async () => ({ success: true })
})

afterEach(async () => {
  await act(async () => {
    sessionSource().getState().reset()
  })
  configureChatPort(undefined)
})

describe('空态各说各话,一种都不回退到假数据', () => {
  it('还没有当前会话', async () => {
    await mount([], '')
    expect(screen.getByText('还没有选中会话')).toBeTruthy()
  })

  it('这条会话还没有消息:消息流里一条事实都不编', async () => {
    await mount([created(1)])
    expect(document.querySelector('[data-message-id]')).toBeNull()
  })

  it('读不到时把后端说的那句话原样摆出来,不回退到 mock', async () => {
    configureChatPort({
      ...port([]),
      readPage: () => Promise.reject(new Error('no page in this fake port')),
      readToolResult: () => Promise.resolve(undefined),
      listRaw: async () => {
        throw new Error('listRaw 炸了')
      },
    })
    useExposeStore.setState({ currentSessionId: SESSION })
    render(<ChatStream sessionId={SESSION} />)
    await waitFor(() => expect(screen.getByText('读不到这条会话')).toBeTruthy())
    expect(screen.getByText('listRaw 炸了')).toBeTruthy()
  })
})

describe('消息树:画的就是折叠器的输出', () => {
  it('角色分侧,每条都挂 data-message-id(落点)', async () => {
    const { container } = await mount([
      created(1),
      userMessage(2, 'm1', '你好'),
      runStart(3, 'r1', 'a1'),
      chunks(4, 'r1', 'a1', ['好的']),
    ])
    const rows = Array.from(container.querySelectorAll('[data-message-id]'))
    expect(rows.map((row) => row.getAttribute('data-message-id'))).toEqual(['m1', 'a1'])
    expect(rows.map((row) => row.getAttribute('data-role'))).toEqual(['user', 'assistant'])
    expect(screen.getByText('你好')).toBeTruthy()
    expect(screen.getByText('好的')).toBeTruthy()
  })

  it('行高账(G 线 P4-b ①):记着的真高在挂载那一刻写成行上的 `--msg-intrinsic-h`,没账的行不带 style', async () => {
    resetRowHeights()
    try {
      rowHeightsOf(SESSION).record('a1', 333.456, 700)
      rowHeightsOf(SESSION).record('m1', 58, 700)
      const { container } = await mount([
        created(1),
        userMessage(2, 'm1', '你好'),
        runStart(3, 'r1', 'a1'),
        chunks(4, 'r1', 'a1', ['好的']),
        userMessage(5, 'm2', '再来'),
      ])
      const row = (id: string) => container.querySelector(`[data-message-id="${id}"]`) as HTMLElement
      expect(row('a1').style.getPropertyValue('--msg-intrinsic-h')).toBe('333.46px')
      expect(row('m1').style.getPropertyValue('--msg-intrinsic-h')).toBe('58px')
      expect(row('m2').hasAttribute('style')).toBe(false)
    } finally {
      resetRowHeights()
    }
  })

  it('正文按纯文本画,换行照实保留(富渲染是后批)', async () => {
    await mount([created(1), userMessage(2, 'm1', '第一行\n第二行')])
    const bubble = screen.getByText(/第一行/)
    expect(bubble.textContent).toBe('第一行\n第二行')
  })

  it('工具调用折成一行摘要:工具名 + 参数流(右端不写字)', async () => {
    const { container } = await mount([
      created(1),
      userMessage(2, 'm1', '读一下'),
      runStart(3, 'r1', 'a1'),
      toolCall(4, 'r1', 'a1'),
    ])
    const card = container.querySelector('[data-tool-card] [data-tool-status]')
    expect(card).toBeTruthy()
    expect(card?.getAttribute('data-tool-status')).toBe('input-streaming')
    expect(card?.textContent).toBe('read')
  })

  it('结果回来了 = 已完成 —— 状态照折叠说的走,渲染层不自己判', async () => {
    const { container } = await mount([
      created(1),
      userMessage(2, 'm1', '读一下'),
      runStart(3, 'r1', 'a1'),
      toolCall(4, 'r1', 'a1'),
      toolResult(5, 'r1'),
    ])
    const card = container.querySelector('[data-tool-card] [data-tool-status]')
    expect(card).toBeTruthy()
    expect(card?.getAttribute('data-tool-status')).toBe('completed')
    expect(card?.getAttribute('data-tool-tone')).toBe('ok')
    expect(card?.textContent).toBe('read')
  })

  it('尾槽与生成光标已退役:在跑时屏上也没有 Generating / 尾槽', async () => {
    await mount([
      created(1),
      userMessage(2, 'm1', '你好'),
      runStart(3, 'r1', 'a1'),
      chunks(4, 'r1', 'a1', ['好的']),
    ])
    expect(screen.queryByTestId('chat-tail-slot')).toBeNull()
    expect(screen.queryByTestId('chat-streaming')).toBeNull()
    expect(screen.queryByTestId('chat-readout')).toBeNull()
    expect(screen.getByText('好的')).toBeTruthy()
  })
})

describe('overlay 车道', () => {
  it.each(['inline', 'blob'] as const)('历史图片实际渲染,包括 %s 数据来源', async (source) => {
    const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII='
    configureChatPort({
      ...port([]),
      readBlob: async (_session, hash) => {
        expect(_session).toBe(SESSION)
        expect(hash).toBe('image-blob')
        return { base64 }
      },
      readPage: async () => ({
        messages: [{
          id: 'image-message', role: 'user', content: '', timestamp: T0,
          attachments: [{
            id: 'image-1', fileName: '历史图片.png', mimeType: 'image/png',
            base64Data: source === 'inline' ? base64 : { hash: 'image-blob', bytes: 68, mime: 'image/png' },
          }],
        }],
        watermark: 2, hasMoreBefore: false,
      }),
    })
    render(<ChatStream sessionId={SESSION} />)
    const image = await screen.findByRole('img', { name: '历史图片.png' })
    expect(image.getAttribute('src')).toBe(`data:image/png;base64,${base64}`)
    const message = image.closest('article[data-role="user"]')
    expect(message?.querySelector('[data-ref-kind="attachmentRef"]')).toBeNull()
    expect(message?.textContent).not.toContain('历史图片.png')
  })

  it('只发附件时文件名立即可见,落账后仍在同一条用户消息中', async () => {
    const { container } = await mount([created(1)])
    const files = [new File(['body'], '报告.txt'), new File(['pixels'], '截图.png')]
    await act(async () => {
      sessionSource().getState().send('', files.length, [], files)
    })
    const pending = container.querySelector('article[data-role="user"]')
    expect(pending?.textContent).toContain('报告.txt')
    expect(pending?.textContent).toContain('截图.png')
    const entry = sessionSource().getState().overlay[0]
    const messageId = entry.kind === 'pending' ? entry.messageId : undefined

    await act(async () => {
      sessionSource().setState({
        messages: [{
          id: messageId!, role: 'user', content: '', timestamp: T0,
          attachments: files.map((file, index) => ({
            id: `${index}`, fileName: file.name, filePath: `/stored/${file.name}`,
          })),
        }],
        overlay: [],
      })
    })
    const landed = container.querySelector('article[data-role="user"]')
    expect(landed).toBe(pending)
    expect(landed?.textContent).toContain('报告.txt')
    expect(landed?.getAttribute('data-pending')).toBeNull()
    expect(landed?.querySelectorAll('[data-ref-kind="attachmentRef"]')).toHaveLength(1)
    expect(landed?.querySelector('img[alt="截图.png"]')).toBeTruthy()
  })

  it('附件发送失败后文件名与重试入口都保留', async () => {
    sendResult = async () => ({ success: false, error: '暂时无法发送' })
    await mount([created(1)])
    await act(async () => {
      sessionSource().getState().send('', 1, [], [new File(['body'], '重试.txt')])
    })
    const failed = await screen.findByTestId('chat-pending-failed')
    expect(failed.textContent).toContain('重试.txt')
    expect(failed.textContent).toContain('暂时无法发送')
    expect(screen.getByText('重试')).toBeTruthy()
  })

  it('重新打开的尾页即使只保留附件字节引用,空正文消息仍显示文件名', async () => {
    configureChatPort({
      ...port([]),
      readPage: async () => ({
        messages: [{
          id: 'attachment-only', role: 'user', content: '', timestamp: T0,
          attachments: [{
            id: 'file-1', fileName: '历史.pdf', mimeType: 'application/pdf',
            base64Data: { hash: 'saved-blob', bytes: 100, mime: 'text/plain' },
          }],
        }],
        watermark: 2,
        hasMoreBefore: false,
      }),
    })
    const { container } = render(<ChatStream sessionId={SESSION} />)
    await waitFor(() => expect(screen.getByText('历史.pdf')).toBeTruthy())
    const message = container.querySelector('[data-message-id="attachment-only"]')
    expect(message?.getAttribute('data-role')).toBe('user')
    expect(message?.querySelector('[data-ref-kind="attachmentRef"]')).toBeTruthy()
  })

  it('账本中的附件和用户正文一起显示,不把文件正文展开进气泡', async () => {
    const { container } = await mount([
      created(1),
      { seq: 2, time: T0, type: 'user/message', data: { message: {
        id: 'with-file', role: 'user', content: '帮我看看', timestamp: T0,
        contentParts: [{ type: 'text', content: '帮我看看' }],
        attachments: [{ id: 'file-1', fileName: 'notes.md', base64Data: 'secret-file-bytes' }],
      } } },
    ])
    const message = container.querySelector('[data-message-id="with-file"]')
    expect(message?.textContent).toContain('帮我看看')
    expect(message?.textContent).toContain('notes.md')
    expect(message?.textContent).not.toContain('secret-file-bytes')
  })

  it('发出去的那条立刻上屏(还没落账,所以是 pending)', async () => {
    await mount([created(1)])
    await act(async () => {
      sessionSource().getState().send('刚发的一条')
    })
    expect(screen.getByTestId('chat-pending-sending').textContent).toContain('刚发的一条')
  })

  it('发出去的那一下就有一行「等待响应」,不用等第一个工具', async () => {
    await mount([created(1)])
    await act(async () => {
      sessionSource().getState().send('刚发的一条')
    })
    const line = document.querySelector('[data-tool-status-head]')
    expect(line).toBeTruthy()
    expect(line?.textContent).toBe('等待响应')
    expect(document.querySelector('[data-working-group]')).toBeNull()
  })

  it('落账到回复出现之间,「等待响应」是同一行,按钮的位置一开始就留好', async () => {
    const { container } = await mount([created(1)])
    sessionSource().setState({ editMessage: async () => ({ ok: true }) } as never)
    await act(async () => void sessionSource().getState().send('刚发的一条'))
    const foot = container.querySelector('article[data-role="user"] > [data-slot="chrome"]')
    expect(foot).toBeTruthy()
    const line = container.querySelector('[data-pending-turn]')
    const entry = sessionSource().getState().overlay[0]
    const id = entry.kind === 'pending' ? entry.messageId : undefined
    const user = { id, role: 'user', content: '刚发的一条', timestamp: T0 }
    await act(async () => void sessionSource().setState({ messages: [user] as never, overlay: [] }))
    expect(container.querySelector('[data-pending-turn]')).toBe(line)
    expect(container.querySelector('article[data-role="user"] > [data-slot="chrome"]')).toBe(foot)
    await act(async () => void sessionSource().setState({
      messages: [{ ...user, turnStart: true }, { id: 'reply', role: 'assistant', content: '', timestamp: T0, isStreaming: true }] as never,
      activeMessageId: 'reply',
    }))
    expect(container.querySelector('[data-pending-turn]')).toBeNull()
    expect(container.querySelector('article[data-role="user"] > [data-slot="chrome"]')).toBe(foot)
    expect(container.querySelectorAll('[data-tool-status-head]').length).toBeLessThanOrEqual(1)
  })

  it('发不出去 = 摆出后端说的理由,给一个重试和一个不发了', async () => {
    sendResult = async () => ({ success: false, error: '引擎没接住' })
    await mount([created(1)])
    await act(async () => {
      sessionSource().getState().send('会失败的一条')
    })
    await waitFor(() => expect(screen.getByTestId('chat-pending-failed')).toBeTruthy())
    expect(screen.getByText('引擎没接住')).toBeTruthy()

    fireEvent.click(screen.getByText('不发了'))
    await waitFor(() => expect(screen.queryByTestId('chat-pending-failed')).toBeNull())
  })

  it('在飞那一格画的是**段**,不是 `entry.text` 那一串', async () => {
    const { container } = await mount([created(1)])
    await act(async () => {
      sessionSource().getState().send('看看 @/repo/src/a.ts', 0, [
        { kindId: null, value: { kind: 'text', text: '看看 ' } },
        { kindId: 'file', value: { kind: 'fileRef', path: '/repo/src/a.ts' } },
      ])
    })
    const bubble = container.querySelector('article[data-role="user"]')
    expect(bubble?.textContent).toBe('看看 a.ts')
    expect(bubble?.querySelector('[data-ref-kind="fileRef"]')).toBeTruthy()
    expect(bubble?.textContent).not.toContain('/repo/src/a.ts')
  })

  it('落账不换节点:同一个 DOM 节点从 pending 翻成 landed', async () => {
    const { container } = await mount([created(1)])
    await act(async () => void sessionSource().getState().send('所见即所发'))
    const pending = container.querySelector('article[data-role="user"]')
    expect(pending?.getAttribute('data-pending')).toBe('pending')
    const entry = sessionSource().getState().overlay[0]
    const messageId = entry.kind === 'pending' ? (entry.messageId ?? '') : ''
    expect(messageId).not.toBe('')

    await act(async () => {
      sessionSource().setState({
        messages: [
          { id: messageId, role: 'user', content: '所见即所发', timestamp: T0 },
        ] as never,
        overlay: [],
      })
    })
    const landed = container.querySelector('article[data-role="user"]')
    expect(landed).toBe(pending)
    expect(landed?.getAttribute('data-pending')).toBeNull()
    expect(landed?.getAttribute('data-message-id')).toBe(messageId)
  })

  it('拒绝一组问题:进流,但说得轻一点', async () => {
    await mount([created(1)])
    await act(async () => {
      sessionSource().getState().notice('ask-rejected')
    })
    expect(screen.getByText('(拒绝了这组问题)')).toBeTruthy()
  })
})

describe('进场落底与流式跟底', () => {
  const HEIGHT = 1000
  const VIEWPORT = 300
  let restore: (() => void)[] = []
  let viewportShrink = 0

  beforeEach(() => {
    viewportShrink = 0
    restore.push(installFakeResizeObserver())
    for (const [name, value] of [
      ['scrollHeight', HEIGHT],
      ['clientHeight', VIEWPORT],
    ] as const) {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
      Object.defineProperty(HTMLElement.prototype, name, {
        configurable: true,
        get: () => (name === 'clientHeight' ? value - viewportShrink : value),
      })
      restore.push(() => {
        if (original) Object.defineProperty(HTMLElement.prototype, name, original)
        else Reflect.deleteProperty(HTMLElement.prototype, name)
      })
    }
  })

  afterEach(() => {
    for (const undo of restore) undo()
    restore = []
  })

  async function mountWithRef(ledger: Ledger[]) {
    const ref = { current: null as HTMLDivElement | null }
    configureChatPort(port(ledger))
    useExposeStore.setState({ currentSessionId: SESSION })
    await act(async () => {
      render(<ChatStream sessionId={SESSION} scrollRef={ref} />)
    })
    await waitFor(() => expect(sessionSource().getState().status).not.toBe('loading'))
    return ref
  }

  const LEDGER = [
    created(1),
    userMessage(2, 'm1', '你好'),
    runStart(3, 'r1', 'a1'),
    chunks(4, 'r1', 'a1', ['好的']),
  ]

  it('起底之后落在底部 —— 不是停在第一条', async () => {
    const ref = await mountWithRef(LEDGER)
    await fireContentGrew(ref.current!, HEIGHT)
    expect(ref.current!.scrollTop).toBe(HEIGHT)
  })

  it('人往上翻了就交还给他 —— 之后的重渲染不再把他拽回底部', async () => {
    const ref = await mountWithRef(LEDGER)
    const el = ref.current!
    el.scrollTop = 0
    await act(async () => {
      fireEvent.scroll(el)
    })
    await act(async () => {
      sessionSource().setState({ activeMessageId: undefined })
    })
    expect(el.scrollTop).toBe(0)
  })

  it('贴底时账本长出新东西 = 继续跟底(这正是 08-31 留账里那件「另一件事」)', async () => {
    const ref = await mountWithRef(LEDGER)
    const el = ref.current!
    el.scrollTop = 0
    await act(async () => {
      sessionSource().setState({ messages: [...sessionSource().getState().messages] })
    })
    await fireContentGrew(el, HEIGHT)
    expect(el.scrollTop).toBe(HEIGHT)
  })

  it('流式期间光是推屏不贴底 —— 判据是几何变了,不是「又提交了一次」', async () => {
    const ref = await mountWithRef(LEDGER)
    const el = ref.current!
    const spy = countScrollWrites(el)
    try {
      for (let i = 0; i < 5; i += 1) {
        await act(async () => {
          sessionSource().setState({
            messages: [...sessionSource().getState().messages],
            lastActivityAt: T0 + i,
          })
        })
      }
      expect(spy.count()).toBe(0)
      await fireContentGrew(el, HEIGHT)
      expect(spy.count()).toBe(1)
    } finally {
      spy.restore()
    }
  })

  it('滚动容器自己变矮 = 重新贴底(它不发滚动事件,没人替它说话)', async () => {
    const ref = await mountWithRef(LEDGER)
    const el = ref.current!
    const spy = countScrollWrites(el)
    try {
      viewportShrink = 100
      await act(async () => {
        const entry = { target: el, contentRect: { height: VIEWPORT } } as unknown as ResizeObserverEntry
        for (const cb of [...roCallbacks]) cb([entry], {} as ResizeObserver)
      })
      expect(spy.count()).toBe(1)
    } finally {
      spy.restore()
    }
  })

  it('空会话不落底(此刻没有底可言,落了会把进场判成已完成)', async () => {
    const ref = await mountWithRef([created(1)])
    expect(ref.current!.scrollTop).toBe(0)
  })

  it('人自己滚回底 = 回到跟随(不必点丸)', async () => {
    const ref = await mountWithRef(LEDGER)
    const el = ref.current!
    el.scrollTop = 0
    await act(async () => {
      fireEvent.scroll(el)
    })
    el.scrollTop = HEIGHT - VIEWPORT
    await act(async () => {
      fireEvent.scroll(el)
    })
    await act(async () => {
      sessionSource().setState({ messages: [...sessionSource().getState().messages] })
    })
    el.scrollTop = HEIGHT - VIEWPORT - 40
    await fireContentGrew(el, HEIGHT)
    await waitFor(() => expect(el.scrollTop).toBe(HEIGHT - VIEWPORT))
  })
})

describe('跟随丸', () => {
  const HEIGHT = 1000
  const VIEWPORT = 300
  let restore: (() => void)[] = []

  beforeEach(() => {
    for (const [name, value] of [
      ['scrollHeight', HEIGHT],
      ['clientHeight', VIEWPORT],
    ] as const) {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value })
      restore.push(() => {
        if (original) Object.defineProperty(HTMLElement.prototype, name, original)
        else Reflect.deleteProperty(HTMLElement.prototype, name)
      })
    }
  })

  afterEach(() => {
    for (const undo of restore) undo()
    restore = []
  })

  async function mountWithRef(ledger: Ledger[]) {
    const ref = { current: null as HTMLDivElement | null }
    configureChatPort(port(ledger))
    useExposeStore.setState({ currentSessionId: SESSION })
    await act(async () => {
      render(<ChatStream sessionId={SESSION} scrollRef={ref} />)
    })
    await waitFor(() => expect(sessionSource().getState().status).not.toBe('loading'))
    return ref
  }

  const LEDGER = [
    created(1),
    userMessage(2, 'm1', '你好'),
    runStart(3, 'r1', 'a1'),
    chunks(4, 'r1', 'a1', ['好的']),
    runEnd(5, 'r1'),
  ]

  async function scrollUp(el: HTMLDivElement) {
    el.scrollTop = 0
    await act(async () => {
      fireEvent.scroll(el)
    })
  }

  it('贴底时不画 —— 你就在底,没有「没看见」这回事', async () => {
    await mountWithRef(LEDGER)
    expect(screen.queryByTestId('chat-follow-pill')).toBeNull()
  })

  it('离底超过半屏、下面什么都没长 —— 画「回到底部」,点了回底', async () => {
    const ref = await mountWithRef(LEDGER)
    await scrollUp(ref.current!)
    expect(screen.getByTestId('chat-follow-pill').getAttribute('aria-label')).toBe('回到底部')
    await act(async () => {
      fireEvent.click(screen.getByTestId('chat-follow-pill'))
    })
    await waitFor(() => expect(ref.current!.scrollTop).toBeGreaterThanOrEqual(HEIGHT - VIEWPORT))
  })

  it('在上面点回到底之后按钮消失,不翻成朝上箭头', async () => {
    const ref = await mountWithRef(LEDGER)
    await scrollUp(ref.current!)
    expect(screen.getByTestId('chat-follow-pill').getAttribute('aria-label')).toBe('回到底部')
    const originalRect = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
      if (this.hasAttribute('data-message-id')) {
        return { top: 100, bottom: 140, left: 0, right: 0, width: 0, height: 40, x: 0, y: 100 } as DOMRect
      }
      return originalRect.call(this)
    }
    try {
      await act(async () => {
        fireEvent.click(screen.getByTestId('chat-follow-pill'))
      })
      await waitFor(() => expect(ref.current!.scrollTop).toBeGreaterThanOrEqual(HEIGHT - VIEWPORT))
      expect(screen.queryByTestId('chat-follow-pill')).toBeNull()
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect
    }
  })

  it('离底不到半屏、下面什么都没长 —— 不画', async () => {
    const ref = await mountWithRef(LEDGER)
    const el = ref.current!
    el.scrollTop = HEIGHT - VIEWPORT - 60
    await act(async () => {
      fireEvent.scroll(el)
    })
    expect(el.getAttribute('data-follow')).toBe('browsing')
    expect(screen.queryByTestId('chat-follow-pill')).toBeNull()
  })

  it('浏览中自己发了一条 = 丸说「已发送」,而且不滚', async () => {
    const ref = await mountWithRef(LEDGER)
    const el = ref.current!
    await scrollUp(el)
    await act(async () => {
      sessionSource().getState().send('再问一句')
    })
    expect(screen.getByTestId('chat-follow-pill').getAttribute('aria-label')).toBe('已发送,回到最新')
    expect(el.scrollTop).toBe(0)
  })

  it('浏览中:发送 → 已发送 → 回复开始流 → 三个点 → 流完 → 回到最新', async () => {
    const ref = await mountWithRef(LEDGER)
    await scrollUp(ref.current!)
    await act(async () => {
      sessionSource().getState().send('再问一句')
    })
    expect(screen.getByTestId('chat-follow-pill').getAttribute('aria-label')).toBe('已发送,回到最新')

    await act(async () => {
      sessionSource().setState({ activeMessageId: 'a2', lastDeltaAt: T0 + 1 })
    })
    const streaming = screen.getByTestId('chat-follow-pill')
    expect(streaming.getAttribute('aria-label')).toBe('正在生成,回到最新')
    expect(streaming.textContent).toBe('')

    await act(async () => {
      sessionSource().setState({ activeMessageId: undefined, lastDeltaAt: undefined })
    })
    expect(screen.getByTestId('chat-follow-pill').getAttribute('aria-label')).toBe('有新回复,回到最新')
  })

  it('没有活消息时 lastDeltaAt 变化不算回复到达(「已发送」原样留着)', async () => {
    const ref = await mountWithRef(LEDGER)
    await scrollUp(ref.current!)
    await act(async () => {
      sessionSource().getState().send('再问一句')
    })
    await act(async () => {
      sessionSource().setState({ activeMessageId: undefined, lastDeltaAt: T0 + 9 })
    })
    expect(screen.getByTestId('chat-follow-pill').getAttribute('aria-label')).toBe('已发送,回到最新')
  })

  it('只有 lastActivityAt 在动(工具跑着)不算回复到达 —— 「已发送」原样留着', async () => {
    const ref = await mountWithRef(LEDGER)
    await scrollUp(ref.current!)
    await act(async () => {
      sessionSource().getState().send('再问一句')
    })
    expect(screen.getByTestId('chat-follow-pill').getAttribute('aria-label')).toBe('已发送,回到最新')

    await act(async () => {
      sessionSource().setState({ activeMessageId: 'a2', lastActivityAt: T0 + 7_000 })
    })
    await act(async () => {
      sessionSource().setState({ activeMessageId: undefined, lastActivityAt: undefined })
    })
    expect(screen.getByTestId('chat-follow-pill').getAttribute('aria-label')).toBe('已发送,回到最新')
  })

  it('点丸 = 回到底,丸不再说「已发送」', async () => {
    const ref = await mountWithRef(LEDGER)
    const el = ref.current!
    await scrollUp(el)
    await act(async () => {
      sessionSource().getState().send('再问一句')
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('chat-follow-pill'))
    })
    expect(screen.queryByTestId('chat-follow-pill')?.getAttribute('aria-label')).not.toBe('已发送,回到最新')
    await waitFor(() => expect(el.scrollTop).toBe(HEIGHT - VIEWPORT))
  })

  it('换会话 = 进场 = pinned,丸跟着卸载', async () => {
    const ref = { current: null as HTMLDivElement | null }
    configureChatPort(port(LEDGER))
    useExposeStore.setState({ currentSessionId: SESSION })
    let view!: ReturnType<typeof render>
    await act(async () => {
      view = render(<ChatStream sessionId={SESSION} scrollRef={ref} />)
    })
    await waitFor(() => expect(sessionSource().getState().status).not.toBe('loading'))
    await scrollUp(ref.current!)
    await act(async () => {
      sessionSource().getState().send('再问一句')
    })
    expect(screen.queryByTestId('chat-follow-pill')).toBeTruthy()
    await act(async () => {
      view.rerender(<ChatStream sessionId="" scrollRef={ref} />)
    })
    expect(screen.queryByTestId('chat-follow-pill')).toBeNull()
  })
})

describe('收场通知:这一轮为什么提前结束', () => {
  it('有正文、撞上 maxTokens = 「回复被截断」,数字按全壳唯一进位写', async () => {
    await mount([
      created(1),
      userMessage(2, 'm1', '写点什么'),
      runStart(3, 'r1', 'a1'),
      recipe(4, 'r1', 2048),
      chunks(5, 'r1', 'a1', ['开了个头']),
      response(6, 'r1', 'a1', { outputTokens: 2048, reasoningTokens: 1900 }),
      requestEnd(7, 'r1', 'length'),
      runEnd(8, 'r1'),
    ])
    const notice = screen.getByTestId('chat-stop-notice')
    expect(notice.getAttribute('data-kind')).toBe('output-limit')
    expect(notice.getAttribute('role')).toBe('status')
    expect(notice.textContent).toBe('输出达到上限 2k token,回复被截断')
  })

  it('一个字都没回、产出全是推理 = 换一句话说(想完就没额度了)', async () => {
    await mount([
      created(1),
      userMessage(2, 'm1', '写点什么'),
      runStart(3, 'r1', 'a1'),
      recipe(4, 'r1', 2048),
      response(5, 'r1', 'a1', { outputTokens: 2048, reasoningTokens: 2048 }),
      requestEnd(6, 'r1', 'length'),
      runEnd(7, 'r1'),
    ])
    expect(screen.getByTestId('chat-stop-notice').textContent)
      .toBe('输出达到上限 2k token,思考还没结束就被截断,没有生成回复')
  })

  it('正常收场(tool_calls / stop)一个字都不说', async () => {
    await mount([
      created(1),
      userMessage(2, 'm1', '写点什么'),
      runStart(3, 'r1', 'a1'),
      recipe(4, 'r1', 2048),
      chunks(5, 'r1', 'a1', ['写完了']),
      response(6, 'r1', 'a1', { outputTokens: 12 }),
      requestEnd(7, 'r1', 'stop'),
      runEnd(8, 'r1'),
    ])
    expect(screen.queryByTestId('chat-stop-notice')).toBeNull()
  })

  it('这条消息又变回活的 = 通知当场撤下', async () => {
    await mount([
      created(1),
      userMessage(2, 'm1', '写点什么'),
      runStart(3, 'r1', 'a1'),
      recipe(4, 'r1', 2048),
      chunks(5, 'r1', 'a1', ['开了个头']),
      response(6, 'r1', 'a1', { outputTokens: 2048, reasoningTokens: 1900 }),
      requestEnd(7, 'r1', 'length'),
      runEnd(8, 'r1'),
    ])
    expect(screen.getByTestId('chat-stop-notice')).toBeTruthy()

    await act(async () => {
      sessionSource().setState({ activeMessageId: 'a1' })
    })
    expect(screen.queryByTestId('chat-stop-notice')).toBeNull()
  })
})

const header = (seq: number, runId: string, provider: string, route?: { requested: string; reason: 'sibling-api' }): Ledger => ({
  seq,
  time: T0,
  type: 'request/header',
  data: { runId, requestIndex: 1, provider, model: 'gpt-5.3-codex', systemPromptHash: 'h', toolsHash: 't', reason: 'initial', ...(route ? { route } : {}) },
})

describe('切家提示行:这一轮按 API 计费', () => {
  it('没切家:一道折痕都不画', async () => {
    await mount([
      created(1),
      userMessage(2, 'm1', '问一句'),
      runStart(3, 'r1', 'a1'),
      header(4, 'r1', 'codex'),
      chunks(5, 'r1', 'a1', ['答了']),
      runEnd(6, 'r1'),
    ])
    expect(screen.queryByTestId('route-seam')).toBeNull()
  })

  it('切了家:流中就在,画在这条回答之前,一句话、不可折叠', async () => {
    const view = await mount([
      created(1),
      userMessage(2, 'm1', '问一句'),
      runStart(3, 'r1', 'a1'),
      header(4, 'r1', 'openai', { requested: 'codex', reason: 'sibling-api' }),
      chunks(5, 'r1', 'a1', ['答了']),
    ])
    const label = screen.getByTestId('route-label')
    expect(label.textContent).toBe('订阅额度已用完,这一轮按 API 计费')
    expect(label.getAttribute('role')).toBeNull()
    expect(label.getAttribute('aria-expanded')).toBeNull()
    const row = view.container.querySelector('article[data-route-of="a1"]')
    expect(row).not.toBeNull()
    expect(row?.hasAttribute('data-message-id')).toBe(false)
    const next = row?.nextElementSibling
    expect(next?.getAttribute('data-message-id') ?? next?.querySelector('[data-message-id]')?.getAttribute('data-message-id')).toBe('a1')
  })
})

describe('尾槽读数行已退役', () => {
  it('流式期间不再画「Generating / 正在生成」读数行', async () => {
    await mount([
      created(1),
      userMessage(2, 'm1', '跑一下'),
      {
        seq: 3,
        time: T0,
        type: 'run/start',
        data: { runId: 'r1', kind: 'chat', assistantMessageId: 'a1', timestamp: Date.now() - 8_000 },
      },
      chunks(4, 'r1', 'a1', ['好的,我来跑']),
    ])
    expect(screen.queryByTestId('chat-readout')).toBeNull()
    expect(screen.queryByTestId('chat-tail-slot')).toBeNull()
  })
})

describe('进场落点:切回来停在离开时那一行', () => {
  const CONTENT_H = 2000
  const VIEWPORT = 400
  const TOP = 100
  const ROWS: Record<string, { contentTop: number; height: number }> = {
    m1: { contentTop: 0, height: 120 },
    a1: { contentTop: 120, height: 200 },
    m2: { contentTop: 320, height: 120 },
  }

  const LEDGER = [
    created(1),
    userMessage(2, 'm1', '第一句'),
    runStart(3, 'r1', 'a1'),
    chunks(4, 'r1', 'a1', ['第一答']),
    runEnd(5, 'r1'),
    userMessage(6, 'm2', '第二句'),
  ]

  let restore: (() => void)[] = []
  let containerRects = 0

  beforeEach(() => {
    containerRects = 0
    restore.push(installFakeResizeObserver())
    resetSessionViewStates()
    for (const [name, value] of [
      ['scrollHeight', CONTENT_H],
      ['clientHeight', VIEWPORT],
    ] as const) {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value })
      restore.push(() => {
        if (original) Object.defineProperty(HTMLElement.prototype, name, original)
        else Reflect.deleteProperty(HTMLElement.prototype, name)
      })
    }
    const originalRect = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
      const scroller = document.querySelector('[data-testid="chat-stream"]')
      const scrollTop = scroller instanceof HTMLElement ? scroller.scrollTop : 0
      const row = ROWS[this.getAttribute('data-message-id') ?? '']
      if (row) {
        return {
          top: TOP + row.contentTop - scrollTop,
          bottom: TOP + row.contentTop + row.height - scrollTop,
          height: row.height,
        } as DOMRect
      }
      if (this.getAttribute('data-testid') === 'chat-stream') containerRects += 1
      return { top: TOP, bottom: TOP + VIEWPORT, height: VIEWPORT } as DOMRect
    }
    restore.push(() => {
      HTMLElement.prototype.getBoundingClientRect = originalRect
    })
  })

  afterEach(() => {
    for (const undo of restore) undo()
    restore = []
    resetSessionViewStates()
  })

  async function mountWithRef({ prewarm = true } = {}) {
    configureChatPort(port(LEDGER))
    if (prewarm) {
      chatSources.acquire(SESSION)
      await waitFor(() => expect(sessionSource().getState().messages.length).toBe(3))
    }
    const ref = createRef<HTMLDivElement>()
    let view!: ReturnType<typeof render>
    await act(async () => {
      view = render(<ChatStream sessionId={SESSION} scrollRef={ref} />)
    })
    await waitFor(() => expect(sessionSource().getState().status).not.toBe('loading'))
    if (!ref.current) throw new Error('滚动容器没到手')
    return { ref, view }
  }

  async function scrollTo(el: HTMLElement, top: number) {
    await act(async () => {
      el.scrollTop = top
      fireEvent.scroll(el)
    })
  }

  async function settle() {
    await act(async () => {
      await new Promise((done) => setTimeout(done, SCROLL_ANCHOR_SETTLE_MS + 20))
    })
  }

  it('滚动停稳就记一笔;离场那一拍容器已经被摘掉也回得去', async () => {
    const { ref, view } = await mountWithRef()
    await scrollTo(ref.current!, 160)
    await settle()
    expect(readSessionScrollAnchor(SESSION)).toEqual({ messageId: 'a1', offset: -40 })

    const detached = ref.current!
    view.container.remove()
    expect(detached.isConnected).toBe(false)
    view.unmount()
    expect(readSessionScrollAnchor(SESSION)).toEqual({ messageId: 'a1', offset: -40 })

    const { ref: back } = await mountWithRef()
    expect(back.current!.scrollTop).toBe(160)
  })

  it('贴底时表里是 bottom,不是「停在最后一条上」', async () => {
    const { ref } = await mountWithRef()
    await scrollTo(ref.current!, CONTENT_H - VIEWPORT)
    await settle()
    expect(readSessionScrollAnchor(SESSION)).toBe('bottom')
  })

  it('连滚十下只在停下来那一次量', async () => {
    const { ref } = await mountWithRef()
    containerRects = 0
    for (let i = 1; i <= 10; i += 1) await scrollTo(ref.current!, 100 + i * 4)
    expect(containerRects).toBe(0)

    await settle()
    expect(containerRects).toBe(1)
    expect(readSessionScrollAnchor(SESSION)).toEqual({ messageId: 'a1', offset: -20 })
  })

  it('兜底:容器还连着时,离场那一拍照旧量得到', async () => {
    const { ref, view } = await mountWithRef()
    await act(async () => {
      ref.current!.scrollTop = 160
    })
    expect(readSessionScrollAnchor(SESSION)).toBeUndefined()
    view.unmount()
    expect(readSessionScrollAnchor(SESSION)).toEqual({ messageId: 'a1', offset: -40 })
  })

  it('进场时读回锚点,并且真的交给了滚动逻辑', async () => {
    saveSessionScrollAnchor(SESSION, { messageId: 'a1', offset: -40 })
    const { ref } = await mountWithRef()
    expect(ref.current!.scrollTop).toBe(160)
  })

  it('锚点指着一条不在树上的消息:老实落底,不滚到一个差不多的位置', async () => {
    saveSessionScrollAnchor(SESSION, { messageId: '被压缩折进去的那一条', offset: -40 })
    const { ref } = await mountWithRef()
    expect(ref.current!.scrollTop).toBe(CONTENT_H)
  })

  it('记着 bottom 时照旧贴底(缺省那条路一格没动)', async () => {
    saveSessionScrollAnchor(SESSION, 'bottom')
    const { ref } = await mountWithRef()
    expect(ref.current!.scrollTop).toBe(CONTENT_H)
  })

  it('冷载入(机器不在池里)照旧落底,锚点留着下次用', async () => {
    saveSessionScrollAnchor(SESSION, { messageId: 'a1', offset: -40 })
    const { ref } = await mountWithRef({ prewarm: false })
    await fireContentGrew(ref.current!, CONTENT_H)
    expect(ref.current!.scrollTop).toBe(CONTENT_H)
    expect(readSessionScrollAnchor(SESSION)).toBeDefined()
  })
})

describe('消息按屏进:尾窗 + 空闲扩窗', () => {
  const TURNS = 60
  const TOTAL = TURNS * 2
  const ROW_H = 100
  const VIEWPORT = 300
  const TOP = 50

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

  interface IdleSlot {
    cb: () => void
    cancelled: boolean
  }
  let idleSlots: IdleSlot[] = []

  function installFakeIdle(): () => void {
    const target = window as unknown as Record<string, unknown>
    const hadRequest = 'requestIdleCallback' in target
    const hadCancel = 'cancelIdleCallback' in target
    const originalRequest = target.requestIdleCallback
    const originalCancel = target.cancelIdleCallback
    target.requestIdleCallback = (cb: () => void) => {
      idleSlots.push({ cb, cancelled: false })
      return idleSlots.length
    }
    target.cancelIdleCallback = (handle: number) => {
      const slot = idleSlots[handle - 1]
      if (slot) slot.cancelled = true
    }
    return () => {
      idleSlots = []
      if (hadRequest) target.requestIdleCallback = originalRequest
      else Reflect.deleteProperty(target, 'requestIdleCallback')
      if (hadCancel) target.cancelIdleCallback = originalCancel
      else Reflect.deleteProperty(target, 'cancelIdleCallback')
    }
  }

  async function runIdle() {
    const batch = idleSlots
    idleSlots = []
    await act(async () => {
      for (const slot of batch) if (!slot.cancelled) slot.cb()
    })
  }

  const renderedIds = () =>
    [...document.querySelectorAll('[data-message-id]')].map((row) => row.getAttribute('data-message-id'))

  let restore: (() => void)[] = []

  beforeEach(() => {
    resetChatWindows()
    resetSessionViewStates()
    restore.push(installFakeIdle())
    restore.push(installFakeResizeObserver())
    const originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => document.querySelectorAll('[data-message-id]').length * ROW_H,
    })
    restore.push(() => {
      if (originalScrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', originalScrollHeight)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
    })
    const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => VIEWPORT,
    })
    restore.push(() => {
      if (originalClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight)
      else Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
    })
    const originalRect = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
      const scroller = document.querySelector('[data-testid="chat-stream"]')
      const scrollTop = scroller instanceof HTMLElement ? scroller.scrollTop : 0
      const rows = [...document.querySelectorAll('[data-message-id]')]
      const seat = rows.indexOf(this)
      if (seat >= 0) {
        return {
          top: TOP + seat * ROW_H - scrollTop,
          bottom: TOP + (seat + 1) * ROW_H - scrollTop,
          height: ROW_H,
        } as DOMRect
      }
      return { top: TOP, bottom: TOP + VIEWPORT, height: VIEWPORT } as DOMRect
    }
    restore.push(() => {
      HTMLElement.prototype.getBoundingClientRect = originalRect
    })
  })

  afterEach(() => {
    for (const undo of restore) undo()
    restore = []
    resetChatWindows()
    resetSessionViewStates()
  })

  async function mountBig(anchor?: ScrollAnchor) {
    configureChatPort(port(bigLedger(TURNS)))
    chatSources.acquire(SESSION)
    await waitFor(() => expect(sessionSource().getState().messages.length).toBe(TOTAL))
    if (anchor) saveSessionScrollAnchor(SESSION, anchor)
    const ref = createRef<HTMLDivElement>()
    await act(async () => {
      render(<ChatStream sessionId={SESSION} scrollRef={ref} />)
    })
    if (!ref.current) throw new Error('滚动容器没到手')
    return ref
  }

  it('进场只摆尾窗那几条 —— 不是一次性造出整份', async () => {
    await mountBig()
    const ids = renderedIds()
    expect(ids.length).toBe(CHAT_TAIL_WINDOW)
    expect(ids.at(-1)).toBe(`ba${TURNS - 1}`)
    expect(ids.length).toBeLessThan(TOTAL)
  })

  it('空闲里一批一批往前补,直到全量 —— 补齐之后与从前逐字相同', async () => {
    await mountBig()
    expect(renderedIds().length).toBe(CHAT_TAIL_WINDOW)

    await runIdle()
    expect(renderedIds().length).toBe(CHAT_TAIL_WINDOW + CHAT_WINDOW_STEP)

    for (let round = 0; round < 6 && renderedIds().length < TOTAL; round += 1) await runIdle()
    expect(renderedIds()).toEqual(sessionSource().getState().messages.map((message) => message.id))

    await runIdle()
    expect(renderedIds().length).toBe(TOTAL)
  })

  it('人翻到窗口顶部附近:当场补一批,不等空闲', async () => {
    const ref = await mountBig()
    const el = ref.current!
    expect(renderedIds().length).toBe(CHAT_TAIL_WINDOW)
    await act(async () => {
      el.scrollTop = VIEWPORT
      fireEvent.scroll(el)
    })
    expect(renderedIds().length).toBe(CHAT_TAIL_WINDOW + CHAT_WINDOW_STEP)
    expect(idleSlots.length).toBeGreaterThan(0)
  })

  it('还在窗口中段往下滚:不提前扩(不为不用的东西付造 DOM 的钱)', async () => {
    const ref = await mountBig()
    const el = ref.current!
    await act(async () => {
      el.scrollTop = VIEWPORT * 5
      fireEvent.scroll(el)
    })
    expect(renderedIds().length).toBe(CHAT_TAIL_WINDOW)
  })

  it('往前扩窗不让视口跳:锚点行的矩形一像素不动', async () => {
    const ref = await mountBig()
    const el = ref.current!
    await act(async () => {
      el.scrollTop = ROW_H * 8
      fireEvent.scroll(el)
    })
    const watched = document.querySelector(`[data-message-id="${renderedIds()[10]}"]`) as HTMLElement
    const before = watched.getBoundingClientRect().top
    const heightBefore = el.scrollHeight
    const topBefore = el.scrollTop

    await runIdle()

    expect(el.scrollHeight).toBe(heightBefore + CHAT_WINDOW_STEP * ROW_H)
    expect(el.scrollTop).toBe(topBefore + CHAT_WINDOW_STEP * ROW_H)
    expect(watched.getBoundingClientRect().top).toBe(before)
  })

  it('锚点在尾窗外:进场那一帧就把窗口扩到它,当场落位(不先画别处再跳)', async () => {
    const ref = await mountBig({ messageId: 'bm4', offset: -30 })
    const ids = renderedIds()
    expect(ids).toContain('bm4')
    expect(ids.length).toBeGreaterThan(CHAT_TAIL_WINDOW)
    const row = document.querySelector('[data-message-id="bm4"]') as HTMLElement
    const base = ref.current!.getBoundingClientRect().top
    expect(Math.round(row.getBoundingClientRect().top - base)).toBe(-30)
  })

  it('锚点在尾窗里:窗口一格不多摆(与从前逐字相同)', async () => {
    await mountBig({ messageId: `ba${TURNS - 2}`, offset: -20 })
    expect(renderedIds().length).toBe(CHAT_TAIL_WINDOW)
  })

  it('流式追加落在窗里,而且窗口顶上那一条不动(窗口记的是起点不是条数)', async () => {
    await mountBig()
    const firstBefore = renderedIds()[0]
    await act(async () => {
      const store = sessionSource()
      const grown = [
        ...store.getState().messages,
        { id: 'new-1', role: 'assistant', content: '刚长出来的一条', timestamp: T0 },
      ]
      store.setState({ messages: grown as never })
    })
    const ids = renderedIds()
    expect(ids.at(-1)).toBe('new-1')
    expect(ids[0]).toBe(firstBefore)
    expect(ids.length).toBe(CHAT_TAIL_WINDOW + 1)
  })
})

describe('组件级停靠:藏起来的那棵树停手,取回来位置不丢', () => {
  const TURNS = 40
  const ROW_H = 100
  const VIEWPORT = 300

  let parked = false
  let restore: (() => void)[] = []
  let idleSlots: { cb: () => void; cancelled: boolean }[] = []

  function bigLedger(turns: number): Ledger[] {
    const out: Ledger[] = [created(1)]
    let seq = 1
    for (let turn = 0; turn < turns; turn += 1) {
      out.push(userMessage((seq += 1), `pm${turn}`, `第 ${turn} 问`))
      out.push(runStart((seq += 1), `pr${turn}`, `pa${turn}`))
      out.push(chunks((seq += 1), `pr${turn}`, `pa${turn}`, [`第 ${turn} 答`]))
      out.push(runEnd((seq += 1), `pr${turn}`))
    }
    return out
  }

  const renderedIds = () =>
    [...document.querySelectorAll('[data-message-id]')].map((row) => row.getAttribute('data-message-id'))

  function installFakeIdle(): () => void {
    const target = window as unknown as Record<string, unknown>
    const hadRequest = 'requestIdleCallback' in target
    const originalRequest = target.requestIdleCallback
    const originalCancel = target.cancelIdleCallback
    target.requestIdleCallback = (cb: () => void) => {
      idleSlots.push({ cb, cancelled: false })
      return idleSlots.length
    }
    target.cancelIdleCallback = (handle: number) => {
      const slot = idleSlots[handle - 1]
      if (slot) slot.cancelled = true
    }
    return () => {
      idleSlots = []
      if (hadRequest) {
        target.requestIdleCallback = originalRequest
        target.cancelIdleCallback = originalCancel
      } else {
        Reflect.deleteProperty(target, 'requestIdleCallback')
        Reflect.deleteProperty(target, 'cancelIdleCallback')
      }
    }
  }

  async function runIdle() {
    const batch = idleSlots
    idleSlots = []
    await act(async () => {
      for (const slot of batch) if (!slot.cancelled) slot.cb()
    })
  }

  async function mountParked(): Promise<{
    el: HTMLDivElement
    writes: { count: () => number; restore: () => void }
    setVisible: (next: boolean) => Promise<void>
  }> {
    configureChatPort(port(bigLedger(TURNS)))
    useExposeStore.setState({ currentSessionId: SESSION })
    chatSources.acquire(SESSION)
    await waitFor(() => expect(sessionSource().getState().messages.length).toBe(TURNS * 2))
    const ref = createRef<HTMLDivElement>()
    const view = { current: null as null | ReturnType<typeof render> }
    const tree = (visible: boolean) => (
      <PanelVisibilityContext.Provider value={{ visible, interactive: visible }}>
        <ChatStream sessionId={SESSION} scrollRef={ref} />
      </PanelVisibilityContext.Provider>
    )
    await act(async () => {
      view.current = render(tree(true))
    })
    await waitFor(() => expect(sessionSource().getState().status).toBe('ready'))
    const el = ref.current as HTMLDivElement
    const writes = countScrollWrites(el)
    return {
      el,
      writes,
      setVisible: async (next: boolean) => {
        parked = !next
        await act(async () => {
          view.current?.rerender(tree(next))
        })
      },
    }
  }

  beforeEach(() => {
    parked = false
    resetChatWindows()
    resetSessionViewStates()
    restore.push(installFakeIdle())
    restore.push(installFakeResizeObserver())
    const rows = () => document.querySelectorAll('[data-message-id]').length
    const originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => (parked ? 0 : rows() * ROW_H),
    })
    restore.push(() => {
      if (originalScrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', originalScrollHeight)
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
    })
    const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => (parked ? 0 : VIEWPORT),
    })
    restore.push(() => {
      if (originalClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight)
      else Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
    })
  })

  afterEach(() => {
    for (const undo of restore) undo()
    restore = []
    parked = false
    resetChatWindows()
    resetSessionViewStates()
  })

  it('停靠中 ResizeObserver 派一发,一次 `scrollTop` 都不写(不是读数,是没有排版)', async () => {
    const { el, writes, setVisible } = await mountParked()
    await setVisible(false)
    const before = writes.count()
    await fireContentGrew(el, 0)
    expect(writes.count()).toBe(before)
    writes.restore()
  })

  it('停靠中**空闲扩窗照跑** —— 后台把窗补全,切回来就是全量', async () => {
    const { writes, setVisible } = await mountParked()
    expect(renderedIds().length).toBe(CHAT_TAIL_WINDOW)
    await setVisible(false)
    await runIdle()
    expect(renderedIds().length).toBe(CHAT_TAIL_WINDOW + CHAT_WINDOW_STEP)
    writes.restore()
  })

  it('停靠中那一发去抖的锚点不当一次读数(容器没有排版,量出来的「在底」是假的)', async () => {
    const { el, writes, setVisible } = await mountParked()
    el.scrollTop = 900
    await act(async () => {
      fireEvent.scroll(el)
    })
    await setVisible(false)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, SCROLL_ANCHOR_SETTLE_MS + 20))
    })
    expect(readSessionScrollAnchor(SESSION)).not.toBe('bottom')
    writes.restore()
  })

  it('取回那一拍**不在点击那条同步路上读几何**(对位挪进了 RO,读数见判词)', async () => {
    const { el, writes, setVisible } = await mountParked()
    el.scrollTop = 900
    await act(async () => {
      fireEvent.scroll(el)
    })
    const before = writes.count()
    await setVisible(false)
    el.scrollTop = 0
    await setVisible(true)
    expect(writes.count()).toBe(before + 1)
    await fireContentGrew(el, 40 * 2 * ROW_H)
    expect(el.scrollTop).toBe(900)
    writes.restore()
  })

  it('取回那一拍:跟底档不看记的那个数,当场贴底(位置是算出来的)', async () => {
    const { el, writes, setVisible } = await mountParked()
    await setVisible(false)
    el.scrollTop = 0
    await setVisible(true)
    await fireContentGrew(el, 40 * 2 * ROW_H)
    expect(el.scrollTop).toBe(el.scrollHeight)
    writes.restore()
  })
})
