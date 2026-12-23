import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { InlineRun } from '../../content/blocks/inline/InlineRun'
import { StreamingReveal } from '../../content/blocks/inline/StreamingReveal'
import { registerInlineMention } from '../../content/inline-mentions'
import type { InlineNode } from '../../content/model/inline'
import type { SessionSidebarState, SidebarThreadRow } from '../../data/sessions-sidebar'
import { ReferenceHost } from '../../references/host-context'
import { useExposeStore } from '../store'
import { THREAD_MENTION } from '../thread-mention'

const holder = vi.hoisted(() => ({ backend: undefined as unknown }))
vi.mock('../../data/sessions-sidebar', () => ({ sessionSidebar: () => holder.backend }))
const { ThreadMention } = await import('./ThreadMention')

const row = (ordinal: number, title: string): SidebarThreadRow =>
  ({ id: `s${ordinal}`, ordinal, title, status: 'completed', doing: null, wants: null, reason: null, summary: null, since: null })
const entered = vi.fn()
const offs: Array<() => void> = []

beforeEach(() => {
  entered.mockClear()
  useExposeStore.setState({ enterSession: entered })
  const threads = new Map([['proj', new Map([['s2', row(2, '搜索 pi roam')], ['s12', row(12, '写测试')]])]])
  holder.backend = { store: createStore(() => ({ threads, cards: new Map() }) as unknown as SessionSidebarState), start: vi.fn() }
  offs.push(registerInlineMention({ available: () => true, pattern: THREAD_MENTION, Component: ThreadMention }))
})
afterEach(() => {
  while (offs.length) offs.pop()!()
})

const text = (value: string): InlineNode[] => [{ type: 'text', text: value }]
const draw = (nodes: InlineNode[], { sessionId = 'proj', streaming = false } = {}) =>
  render(<ReferenceHost sessionId={sessionId}><StreamingReveal active={streaming}><InlineRun nodes={nodes} /></StreamingReveal></ReferenceHost>).container

describe('正文里的线程短号', () => {
  it.each([
    ['T2 做完了', '搜索 pi roam 做完了'],
    ['线程T2做完了,#T12 还在跑', '线程搜索 pi roam做完了,写测试 还在跑'],
    ['T2「搜索 pi roam」做完了', '搜索 pi roam做完了'],
    ['T2(第二轮)做完了', '搜索 pi roam(第二轮)做完了'],
    ['T2/T12', '搜索 pi roam/写测试'],
  ])('%s', (source, shown) => {
    expect(draw(text(source)).textContent).toBe(shown)
  })

  it.each(['T3 不是这里的线程', 'GT2 与 T2.5、T2-mini、T20', 'T 2'])('不认:%s', (source) => {
    const box = draw(text(source))
    expect(box.textContent).toBe(source)
    expect(box.querySelector('[data-ref-kind]')).toBeNull()
  })

  it('点了进那个线程', () => {
    draw(text('看 T2'))
    fireEvent.click(screen.getByTestId('thread-mention-s2'))
    expect(entered).toHaveBeenCalledWith('s2')
  })

  it('别的会话里的 T2 原样是字', () => {
    expect(draw(text('T2 芯片'), { sessionId: 'other' }).textContent).toBe('T2 芯片')
  })

  it('整格行内码是短号也认,夹在命令里的不认', () => {
    const box = draw([{ type: 'code', text: '#T2' }, { type: 'code', text: 'run T2' }])
    expect(box.querySelectorAll('[data-ref-kind="thread"]')).toHaveLength(1)
    expect(box.querySelector('code')?.textContent).toBe('run T2')
  })

  it('链接里面只换字,不套第二颗按钮', () => {
    const box = draw([{ type: 'link', href: 'https://x.com', children: text('见 T2') }])
    expect(box.textContent).toContain('搜索 pi roam')
    expect(box.querySelector('button button')).toBeNull()
    expect(screen.queryByTestId('thread-mention-s2')).toBeNull()
  })

  it('还在出字:末尾的 T1 可能是 T12,等下一个字再认;前面的字不重放', () => {
    const view = (value: string) => <ReferenceHost sessionId="proj"><StreamingReveal active><InlineRun nodes={text(value)} /></StreamingReveal></ReferenceHost>
    const { container, rerender } = render(view('看 T2'))
    expect(container.textContent).toBe('看 T2')
    const first = container.querySelector('span')
    rerender(view('看 T2 的'))
    expect(container.textContent).toBe('看 搜索 pi roam 的')
    expect(container.querySelector('span')).toBe(first)
  })
})
