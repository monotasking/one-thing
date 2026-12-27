import { registerMessageRefKind } from '../message-ref-kinds'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { ChatStream } from '../ChatStream'
import { configureChatPort } from '../../data/chat-port'
import { chatSources } from '../../data/chat-source'
import type { LedgerNotice } from '../../data/chat-view-types'
import { useExposeStore } from '../../expose/store'
import { useStageStore } from '../../stage/store'
import {
  addAgentNotice,
  agentNoticeOfFrame,
  configureAgentNoticesPort,
  NOTICE_CAP,
  receiveAgentNotice,
  startAgentNotices,
  stopAgentNotices,
  useAgentNotices,
} from '../../data/agent-notices-source'


const notify = vi.fn()
vi.mock('../../services/notify', () => ({ notify: (draft: unknown) => notify(draft) }))

const T0 = 1_700_000_000_000
const SESSION = 'agent-notice'

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  notify.mockClear()
  stopAgentNotices()
})

afterEach(() => {
  configureAgentNoticesPort(undefined)
  stopAgentNotices()
})

const frame = (patch: Record<string, unknown> = {}) => ({
  type: 'agent:notification',
  sessionId: SESSION,
  agentId: 'fake-agent',
  message: 'tests are green',
  title: 'CI',
  level: 'success',
  at: T0 + 500,
  ...patch,
})

describe('认形:推送面是不可信输入', () => {
  it('三格缺一不认;级别认不出落 info;时刻缺了用收到那一刻', () => {
    expect(agentNoticeOfFrame(frame({ sessionId: '' }))).toBeNull()
    expect(agentNoticeOfFrame(frame({ agentId: 3 }))).toBeNull()
    expect(agentNoticeOfFrame(frame({ message: undefined }))).toBeNull()
    expect(agentNoticeOfFrame(null)).toBeNull()
    expect(agentNoticeOfFrame(frame({ level: 'shout', at: 'x' }), 42)).toMatchObject({ level: 'info', at: 42 })
  })

  it('每条会话至多留 NOTICE_CAP 条,按 at 升序', () => {
    for (let i = 0; i < NOTICE_CAP + 5; i += 1) {
      addAgentNotice({ sessionId: SESSION, agentId: 'a', message: `m${i}`, level: 'info', at: T0 + (NOTICE_CAP + 5 - i) })
    }
    const list = useAgentNotices.getState().bySession[SESSION]!
    expect(list).toHaveLength(NOTICE_CAP)
    expect(list.every((n, i) => i === 0 || list[i - 1].at <= n.at)).toBe(true)
  })
})

describe('两个落点:会话里一行 + 不在屏上才进通知中心', () => {
  it('会话不在屏上 → 落表且 notify(标题 = agent 名 + 它给的标题,正文 = 原话)', () => {
    const entry = receiveAgentNotice(frame(), { isSessionOnScreen: () => false })
    expect(entry).toMatchObject({ sessionId: SESSION, message: 'tests are green' })
    expect(useAgentNotices.getState().bySession[SESSION]).toHaveLength(1)
    expect(notify).toHaveBeenCalledWith({
      level: 'success',
      title: 'fake-agent:CI',
      body: 'tests are green',
      source: 'agent:fake-agent',
    })
  })

  it('会话在屏上 → 只落那一行,不再弹', () => {
    receiveAgentNotice(frame(), { isSessionOnScreen: (id) => id === SESSION })
    expect(useAgentNotices.getState().bySession[SESSION]).toHaveLength(1)
    expect(notify).not.toHaveBeenCalled()
  })

  it('订阅走端口:起一次(幂等),推一帧就进表', async () => {
    let push: ((data: unknown) => void) | undefined
    const onNotice = vi.fn((cb: (data: unknown) => void) => {
      push = cb
      return () => undefined
    })
    configureAgentNoticesPort({ ready: async () => undefined, onNotice })
    await Promise.all([
      startAgentNotices({ isSessionOnScreen: () => true }),
      startAgentNotices({ isSessionOnScreen: () => true }),
    ])
    expect(onNotice).toHaveBeenCalledTimes(1)
    push?.(frame())
    expect(useAgentNotices.getState().bySession[SESSION]).toHaveLength(1)
  })
})

type Ledger = { seq: number; time: number; type: string; data: unknown }

const LEDGER: Ledger[] = [
  { seq: 1, time: T0, type: 'session/created', data: { sessionId: SESSION } },
  { seq: 2, time: T0, type: 'user/message', data: { message: { id: 'm1', role: 'user', content: '跑一下测试', timestamp: T0 } } },
  { seq: 3, time: T0 + 1000, type: 'user/message', data: { message: { id: 'm2', role: 'user', content: '好了吗', timestamp: T0 + 1000 } } },
]

async function mountStream() {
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
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<ChatStream sessionId={SESSION} />)
  })
  await waitFor(() => expect(chatSources.ensure(SESSION).getState().status).toBe('ready'))
  return view
}

describe('系统行:按时间插在消息之间', () => {
  beforeEach(() => {
    chatSources.ensure(SESSION).getState().reset()
  })

  it('提醒在两条消息之间到达 → 那一行就在它们之间,不带 data-message-id', async () => {
    const { container } = await mountStream()
    await act(async () => {
      receiveAgentNotice(frame(), { isSessionOnScreen: () => true })
    })
    const row = container.querySelector('[data-agent-notice]') as HTMLElement
    expect(row).toBeTruthy()
    expect(row.hasAttribute('data-message-id')).toBe(false)
    expect((row.previousElementSibling as HTMLElement).getAttribute('data-message-id')).toBe('m1')
    expect((row.nextElementSibling as HTMLElement).getAttribute('data-message-id')).toBe('m2')
    expect(row.textContent).toContain('fake-agent 的通知')
    expect(row.textContent).toContain('CI')
    expect(row.textContent).toContain('tests are green')
    expect(row.querySelector('[data-level="success"]')).toBeTruthy()
  })

  it('比所有消息都晚 → 排在最后一条消息之后', async () => {
    const { container } = await mountStream()
    await act(async () => {
      receiveAgentNotice(frame({ at: T0 + 9_000 }), { isSessionOnScreen: () => true })
    })
    const row = container.querySelector('[data-agent-notice]') as HTMLElement
    expect((row.previousElementSibling as HTMLElement).getAttribute('data-message-id')).toBe('m2')
  })

  it('别的会话的提醒不进这一条', async () => {
    const { container } = await mountStream()
    await act(async () => {
      receiveAgentNotice(frame({ sessionId: 'other' }), { isSessionOnScreen: () => true })
    })
    expect(container.querySelector('[data-agent-notice]')).toBeNull()
  })
})

describe('账本里的通知(新后端的 notice/posted,S4-b 笔 6b):照数据层给的锚点摆,点一下去来源会话', () => {
  beforeEach(() => {
    chatSources.ensure(SESSION).getState().reset()
  })

  const ledgerNotice = (patch: Partial<LedgerNotice> & Pick<LedgerNotice, 'id'>): LedgerNotice => ({
    level: 'info',
    who: 'T1 查超时 的回复',
    message: '日志里没有超时',
    ...patch,
  })

  it('有锚点的排在那条消息之前,没锚点的排在最后一条之后;同一种系统行,不带 data-message-id', async () => {
    const { container } = await mountStream()
    await act(async () => {
      chatSources.ensure(SESSION).setState({
        ledgerNotices: [
          ledgerNotice({ id: 'n1', beforeMessageId: 'm2', openSessionId: 'thread-t' }),
          ledgerNotice({ id: 'n2', who: '另一条会话 的状态', message: '跑完了' }),
        ],
      })
    })
    const rows = Array.from(container.querySelectorAll('[data-ledger-notice]')) as HTMLElement[]
    expect(rows.map((row) => row.getAttribute('data-agent-notice'))).toEqual(['n1', 'n2'])
    expect(rows[0].hasAttribute('data-message-id')).toBe(false)
    expect((rows[0].previousElementSibling as HTMLElement).getAttribute('data-message-id')).toBe('m1')
    expect((rows[0].nextElementSibling as HTMLElement).getAttribute('data-message-id')).toBe('m2')
    expect((rows[1].previousElementSibling as HTMLElement).getAttribute('data-message-id')).toBe('m2')
    expect(rows[0].textContent).toContain('T1 查超时 的回复')
    expect(rows[0].textContent).toContain('日志里没有超时')
  })

  it('来源是别的会话:整行是一颗按钮,按下进那条会话(进会话的唯一编排点);来源缺席的那一行是纯陈述', async () => {
    const enterSession = vi.fn()
    const original = useExposeStore.getState().enterSession
    useExposeStore.setState({ enterSession })
    try {
      const { container } = await mountStream()
      await act(async () => {
        chatSources.ensure(SESSION).setState({
          ledgerNotices: [ledgerNotice({ id: 'n1', openSessionId: 'thread-t' }), ledgerNotice({ id: 'n2' })],
        })
      })
      const [open, plain] = Array.from(container.querySelectorAll('[data-ledger-notice]')) as HTMLElement[]
      expect(plain.querySelector('button')).toBeNull()
      expect(plain.querySelector('[role="note"]')).toBeTruthy()
      const button = open.querySelector('button[data-notice-open]') as HTMLButtonElement
      expect(button).toBeTruthy()
      await act(async () => {
        button.click()
      })
      await waitFor(() => expect(enterSession).toHaveBeenCalledWith('thread-t'))
    } finally {
      useExposeStore.setState({ enterSession: original })
    }
  })

  it('自己的线程要授权:输入框上方已经在问,对话里不再留一行;别的会话的授权照旧在', async () => {
    const off = registerMessageRefKind({ available: () => true, keyOf: () => null, useAsksHere: (_, from) => from === 'own-thread', Component: () => null })
    try {
      const { container } = await mountStream()
      await act(async () => {
        chatSources.ensure(SESSION).setState({
          ledgerNotices: [
            ledgerNotice({ id: 'n1', level: 'warn', openSessionId: 'own-thread' }),
            ledgerNotice({ id: 'n2', level: 'warn', openSessionId: 'elsewhere' }),
            ledgerNotice({ id: 'n3', openSessionId: 'own-thread' }),
          ],
        })
      })
      expect([...container.querySelectorAll('[data-ledger-notice]')].map((row) => row.getAttribute('data-agent-notice'))).toEqual(['n2', 'n3'])
    } finally {
      off()
    }
  })

  it('旧机器不写这一格:一行都不画', async () => {
    const { container } = await mountStream()
    expect(chatSources.ensure(SESSION).getState().ledgerNotices).toBeUndefined()
    expect(container.querySelector('[data-ledger-notice]')).toBeNull()
  })
})
