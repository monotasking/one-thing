import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { MessageRef } from '../../content/message-refs'
import type { SessionSidebarState, SidebarThreadRow } from '../../data/sessions-sidebar'

const holder = vi.hoisted(() => ({ backend: undefined as unknown, threads: undefined as unknown }))
vi.mock('../../data/sessions-sidebar', () => ({ sessionSidebar: () => holder.backend }))
vi.mock('../../data/project-threads', () => ({ projectThreads: () => holder.threads }))

const { ThreadRefs } = await import('./ThreadRefs')
const { useExposeStore } = await import('../store')
const { sessionRefOf, sessionShownIn } = await import('../../content/session-ref')
const { useWorkbenchStore } = await import('../../workbench/store')

const ref = (ordinal: number): MessageRef =>
  ({
    key: `T${ordinal}`,
    call: { id: `c${ordinal}`, toolId: 'thread_open', toolName: 'thread_open', status: 'completed', timestamp: 1, arguments: { title: `线程 ${ordinal}` }, result: { output: `线程 #T${ordinal} 已开` } },
  }) as unknown as MessageRef
const row = (ordinal: number, patch: Partial<SidebarThreadRow>): SidebarThreadRow =>
  ({ id: `s${ordinal}`, ordinal, title: `线程 ${ordinal}`, status: 'idle', doing: null, wants: null, reason: null, summary: null, since: null, ...patch })

function board(...rows: SidebarThreadRow[]) {
  const threads = (list: SidebarThreadRow[]) => new Map([['proj', new Map(list.map((one) => [one.id, one]))]])
  const store = createStore(() => ({ threads: threads(rows), cards: new Map() }) as unknown as SessionSidebarState)
  holder.backend = { store, start: vi.fn() }
  return (...next: SidebarThreadRow[]) => act(() => store.setState({ threads: threads(next) }))
}
const draw = (...ordinals: number[]) => render(<ThreadRefs sessionId="proj" refs={ordinals.map(ref)} streaming={false} />)

const order = () => [...document.querySelectorAll('[data-testid^="thread-ref-s"]')].map((el) => el.getAttribute('data-testid')!.slice('thread-ref-'.length))
const asking = () => [...document.querySelectorAll('[data-asking]')].map((el) => el.getAttribute('data-testid')!.slice('thread-ref-'.length))
const clock = { ahead: 0 }
const settle = () => {
  clock.ahead += 1000
}

beforeEach(() => {
  const real = performance.now.bind(performance)
  clock.ahead = 0
  vi.spyOn(performance, 'now').mockImplementation(() => real() + clock.ahead)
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
    expect(line.textContent).toMatch(/(正在读取|Reading) pi\.dev$/)
    set(row(1, { status: 'completed', summary: '都过了。另附说明' }))
    expect(screen.getByTestId('thread-ref-s1')).toBe(line)
    expect(line.textContent).toMatch(/都过了。$/)
  })

  it('认不出的命令照原样写', () => {
    board(row(1, { status: 'running', doing: { kind: 'tool', tool: 'bash', detail: 'python deploy.py' } }))
    draw(1)
    expect(screen.getByTestId('thread-ref-s1').textContent).toContain('python deploy.py')
  })

  it('请求翻成人话时,原文也在;认不出的只写原文', () => {
    const set = board(row(1, { status: 'waiting-approval', wants: 'curl -s https://pi.dev/docs' }))
    draw(1)
    expect(screen.getByTestId('thread-ref-s1').textContent).toMatch(/pi\.dev.*curl -s https:\/\/pi\.dev\/docs/)
    set(row(1, { status: 'waiting-approval', wants: 'python deploy.py' }))
    expect(screen.getByTestId('thread-ref-s1').textContent!.match(/python deploy\.py/g)).toHaveLength(1)
  })

  it('点一行:进那个线程的会话;受阻的「回复」也是', () => {
    board(row(1, { status: 'blocked', reason: '缺账号' }))
    draw(1)
    expect(screen.getByTestId('thread-ref-s1').textContent).toContain('缺账号')
    settle()
    fireEvent.click(screen.getByTestId('thread-ref-reply-s1'))
    expect(sessionShownIn(useWorkbenchStore.getState().regions, 's1')).toBe(true)
    expect(screen.getByTestId('thread-ref-open-s1').getAttribute('aria-current')).toBe('true')
  })

  it('允许:带着屏上那件事去答;在飞时两颗钮都按不动,状态变了才算完', async () => {
    const set = board(row(1, { status: 'waiting-approval', wants: '删除 a.ts' }))
    const answer = vi.fn(async () => ({ ok: true as const }))
    holder.threads = { answer }
    draw(1)
    settle()
    fireEvent.click(screen.getByTestId('thread-ref-allow-s1'))
    expect(answer).toHaveBeenCalledWith('s1', '删除 a.ts', 'allow')
    expect((screen.getByTestId('thread-ref-allow-s1') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('thread-ref-deny-s1') as HTMLButtonElement).disabled).toBe(true)
    set(row(1, { status: 'running' }))
    await waitFor(() => expect(screen.queryByTestId('thread-ref-allow-s1')).toBeNull())
  })

  it('重试:发一句话让它接着做', async () => {
    const set = board(row(1, { status: 'failed', reason: '连不上模型服务' }))
    const send = vi.fn(async () => ({ ok: true as const }))
    holder.threads = { send }
    draw(1)
    settle()
    fireEvent.click(screen.getByTestId('thread-ref-retry-s1'))
    expect(send).toHaveBeenCalledWith('s1', expect.any(String))
    set(row(1, { status: 'running' }))
    await waitFor(() => expect(screen.queryByTestId('thread-ref-retry-s1')).toBeNull())
  })

  it('顺序固定:状态怎么变,行都不挪', () => {
    const set = board(row(1, { status: 'completed' }), row(2, { status: 'running' }), row(3, { status: 'failed' }))
    draw(3, 1, 2)
    expect(order()).toEqual(['s1', 's2', 's3'])
    set(row(1, { status: 'failed' }), row(2, { status: 'completed' }), row(3, { status: 'running' }))
    expect(order()).toEqual(['s1', 's2', 's3'])
  })

  it('一次只展开一个请求:后来的抢不走,答完接着往下,点别的就换过去', () => {
    const wants = { status: 'waiting-approval', wants: 'python a.py' } as const
    const busy = { status: 'running' } as const
    const set = board(row(1, busy), row(2, wants), row(3, wants))
    draw(1, 2, 3)
    expect(asking()).toEqual(['s2'])
    set(row(1, wants), row(2, wants), row(3, wants))
    expect(asking()).toEqual(['s2'])
    set(row(1, wants), row(2, busy), row(3, wants))
    expect(asking()).toEqual(['s3'])
    fireEvent.click(screen.getByTestId('thread-ref-open-s1'))
    expect(asking()).toEqual(['s1'])
    expect(useWorkbenchStore.getState().regions['edge:right']).toBeUndefined()
  })

  it('刚换上来的那一下点不动,过半秒才认', () => {
    const wants = { status: 'waiting-approval', wants: 'python a.py' } as const
    const set = board(row(1, wants), row(2, wants))
    const answer = vi.fn(async () => ({ ok: true as const }))
    holder.threads = { answer }
    draw(1, 2)
    set(row(1, { status: 'running' }), row(2, wants))
    fireEvent.click(screen.getByTestId('thread-ref-allow-s2'))
    expect(answer).not.toHaveBeenCalled()
    settle()
    fireEvent.click(screen.getByTestId('thread-ref-allow-s2'))
    expect(answer).toHaveBeenCalledWith('s2', 'python a.py', 'allow')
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
