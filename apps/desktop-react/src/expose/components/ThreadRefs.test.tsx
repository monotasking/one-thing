import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { MessageRef } from '../../content/message-refs'
import type { SessionSidebarState, SidebarThreadRow } from '../../data/sessions-sidebar'

const holder = vi.hoisted(() => ({ backend: undefined as unknown, threads: undefined as unknown }))
vi.mock('../../data/sessions-sidebar', () => ({ sessionSidebar: () => holder.backend }))
vi.mock('../../data/project-threads', () => ({ projectThreads: () => holder.threads }))

const { ThreadRefs } = await import('./ThreadRefs')
const { useProjectDrawerStore } = await import('../project-drawer')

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

beforeEach(() => useProjectDrawerStore.setState({ bySession: {} }))
afterEach(() => {
  holder.backend = undefined
  holder.threads = undefined
})

describe('ThreadRefs', () => {
  it('进行中写它在做什么;做完就地换成结果,同一个节点', () => {
    const set = board(row(1, { status: 'running', doing: { kind: 'tool', tool: 'bash', detail: 'npm test' } }))
    draw(1)
    const line = screen.getByTestId('thread-ref-s1')
    expect(line.textContent).toMatch(/npm test/)
    expect(line.textContent).toMatch(/进行中|Running/)
    set(row(1, { status: 'completed', summary: '都过了。另附说明' }))
    expect(screen.getByTestId('thread-ref-s1')).toBe(line)
    expect(line.textContent).toMatch(/都过了。$/)
  })

  it('点一行:抽屉翻到那个线程;受阻的「回复」也是', () => {
    board(row(1, { status: 'blocked', reason: '缺账号' }))
    draw(1)
    expect(screen.getByTestId('thread-ref-s1').textContent).toContain('缺账号')
    fireEvent.click(screen.getByTestId('thread-ref-reply-s1'))
    expect(useProjectDrawerStore.getState().bySession.proj).toMatchObject({ open: true, thread: 's1' })
    expect(screen.getByTestId('thread-ref-open-s1').getAttribute('aria-current')).toBe('true')
  })

  it('允许:带着屏上那件事去答;在飞时两颗钮都按不动,状态变了才算完', async () => {
    const set = board(row(1, { status: 'waiting-approval', wants: '删除 a.ts' }))
    const answer = vi.fn(async () => ({ ok: true as const }))
    holder.threads = { answer }
    draw(1)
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
    fireEvent.click(screen.getByTestId('thread-ref-retry-s1'))
    expect(send).toHaveBeenCalledWith('s1', expect.any(String))
    set(row(1, { status: 'running' }))
    await waitFor(() => expect(screen.queryByTestId('thread-ref-retry-s1')).toBeNull())
  })

  it('一组:要你处理的不用展开就在;点头一行展开其余', () => {
    board(row(1, { status: 'running' }), row(2, { status: 'blocked' }), row(3, { status: 'completed' }))
    draw(1, 2, 3)
    expect(screen.queryByTestId('thread-ref-s1')).toBeNull()
    expect(screen.getByTestId('thread-ref-s2')).toBeTruthy()
    fireEvent.click(screen.getByTestId('thread-refs-head'))
    expect(screen.getByTestId('thread-ref-s1')).toBeTruthy()
    expect(screen.getByTestId('thread-ref-s3')).toBeTruthy()
  })
})
