import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { MessageRef } from '../../content/message-refs'
import type { SessionSidebarState, SidebarThreadRow } from '../../data/sessions-sidebar'

const holder = vi.hoisted(() => ({ backend: undefined as unknown, threads: undefined as unknown }))
vi.mock('../../data/sessions-sidebar', () => ({ sessionSidebar: () => holder.backend }))
vi.mock('../../data/project-threads', () => ({ projectThreads: () => holder.threads }))

const { ThreadRefs } = await import('./ThreadRefs')
const { useExposeStore } = await import('../store')
const { useClosedNotices } = await import('../closed-notices')
const { sessionRefOf, sessionShownIn } = await import('../../content/session-ref')
const { useWorkbenchStore } = await import('../../workbench/store')

const ref = (ordinal: number): MessageRef =>
  ({
    key: `T${ordinal}`,
    call: { id: `c${ordinal}`, toolId: 'thread_open', toolName: 'thread_open', status: 'completed', timestamp: 1, arguments: { title: `线程 ${ordinal}`, instructions: `交代 ${ordinal}` }, result: { output: `线程 #T${ordinal} 已开` } },
  }) as unknown as MessageRef
const row = (ordinal: number, patch: Partial<SidebarThreadRow>): SidebarThreadRow =>
  ({ id: `s${ordinal}`, ordinal, title: `线程 ${ordinal}`, status: 'idle', doing: null, wants: null, reason: null, summary: null, since: null, ...patch })

const chat = vi.hoisted(() => ({ messages: [] as unknown[] }))
vi.mock('../../data/chat-source', () => ({ useChatSourceOf: (_id: string, pick: (state: unknown) => unknown) => pick(chat) }))

function board(...rows: SidebarThreadRow[]) {
  const threads = (list: SidebarThreadRow[]) => new Map([['proj', new Map(list.map((one) => [one.id, one]))]])
  const store = createStore(() => ({ threads: threads(rows), cards: new Map() }) as unknown as SessionSidebarState)
  holder.backend = { store, start: vi.fn() }
  return (...next: SidebarThreadRow[]) => act(() => store.setState({ threads: threads(next) }))
}
const draw = (...ordinals: number[]) => render(<ThreadRefs sessionId="proj" refs={ordinals.map(ref)} streaming={false} />)

const order = () => [...document.querySelectorAll('[data-testid^="thread-ref-s"]')].map((el) => el.getAttribute('data-testid')!.slice('thread-ref-'.length))
beforeEach(() => {
  chat.messages = []
  useClosedNotices.setState({ faults: [], cards: [] })
  useWorkbenchStore.getState().reset()
  useExposeStore.setState({ enterSession: (id) => useWorkbenchStore.getState().openRef(sessionRefOf(id), { region: 'edge:right' }) })
})
afterEach(() => {
  vi.restoreAllMocks()
  holder.backend = undefined
  holder.threads = undefined
})

describe('ThreadRefs', () => {
  it('进行中把命令说成人话;做完就地换成结果,同一个节点', () => {
    const set = board(row(1, { status: 'running', doing: { kind: 'tool', tool: 'bash', detail: 'curl -s https://pi.dev/docs' } }))
    draw(1)
    const line = screen.getByTestId('thread-ref-s1')
    expect(line.textContent).toMatch(/(正在读取|Reading) pi\.dev(打开|Open)$/)
    set(row(1, { status: 'completed', summary: '都过了。另附说明' }))
    expect(screen.getByTestId('thread-ref-s1')).toBe(line)
    expect(line.textContent).toMatch(/都过了。(打开|Open)$/)
  })

  it('认不出的命令照原样写', () => {
    board(row(1, { status: 'running', doing: { kind: 'tool', tool: 'bash', detail: 'python deploy.py' } }))
    draw(1)
    expect(screen.getByTestId('thread-ref-s1').textContent).toContain('python deploy.py')
  })

  it('点一下在旁边打开那个线程,再点一下关掉', () => {
    board(row(1, { status: 'blocked', reason: '缺账号' }))
    draw(1)
    const card = screen.getByTestId('thread-ref-open-s1')
    const shown = () => sessionShownIn(useWorkbenchStore.getState().regions, 's1')
    expect(screen.getByTestId('thread-ref-s1').textContent).toMatch(/缺账号(打开|Open)$/)
    fireEvent.click(screen.getByText('缺账号'))
    expect(shown()).toBe(false)
    fireEvent.click(card)
    expect(shown()).toBe(true)
    expect(card.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByTestId('thread-ref-s1').textContent).toMatch(/(收起|Close)$/)
    fireEvent.click(card)
    expect(shown()).toBe(false)
    expect(card.getAttribute('aria-expanded')).toBe('false')
  })

  it('做完了只写做完,不把回话放上来', () => {
    board(row(1, { status: 'idle', ending: { outcome: 'completed', runId: 'r1', fault: null } }))
    chat.messages = [{ id: 'm1', role: 'user', content: '[#T1「线程 1」做完了;下面是它最后的回复]\n**八个图标**都画好了', timestamp: 1, writtenBy: { kind: 'session', id: 's1' } }]
    draw(1)
    const card = screen.getByTestId('thread-ref-s1')
    expect(card.getAttribute('data-status')).toBe('completed')
    expect(card.textContent).not.toContain('八个图标')
    expect(screen.queryByTestId('thread-ref-close-s1')).toBeNull()
  })

  it('停下的能关掉;再跑起来又回来', () => {
    const fault = { kind: 'quota', message: 'x', providerId: 'opencode', resetsAt: null, at: null, size: null } as const
    const set = board(row(1, { status: 'failed', ending: { outcome: 'failed', runId: 'r1', fault } }))
    draw(1)
    expect(screen.getByTestId('thread-ref-s1').textContent).toMatch(/额度用完了|Usage limit reached/)
    fireEvent.click(screen.getByTestId('thread-ref-close-s1'))
    expect(screen.queryByTestId('thread-refs')).toBeNull()
    expect(useClosedNotices.getState().faults).toEqual([])
    set(row(1, { status: 'running' }))
    expect(screen.getByTestId('thread-ref-s1')).toBeTruthy()
  })

  it('顺序固定:状态怎么变,行都不挪', () => {
    const set = board(row(1, { status: 'completed' }), row(2, { status: 'running' }), row(3, { status: 'failed' }))
    draw(1, 2, 3)
    expect(order()).toEqual(['s1', 's2', 's3'])
    set(row(1, { status: 'failed' }), row(2, { status: 'completed' }), row(3, { status: 'running' }))
    expect(order()).toEqual(['s1', 's2', 's3'])
  })

  it('五个起:队伍站着,要你处理的不用展开就在;点头一行露出其余', () => {
    board(row(1, { status: 'running' }), row(2, { status: 'blocked' }), row(3, { status: 'completed' }), row(4, { status: 'idle' }), row(5, { status: 'running' }))
    draw(1, 2, 3, 4, 5)
    expect(document.querySelectorAll('[data-testid^="thread-squad-"]')).toHaveLength(5)
    expect(order()).toEqual(['s2'])
    fireEvent.click(screen.getByTestId('thread-refs-head'))
    expect(order()).toEqual(['s1', 's2', 's3', 's4', 's5'])
  })
})
