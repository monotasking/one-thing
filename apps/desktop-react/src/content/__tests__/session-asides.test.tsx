import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { create } from 'zustand'
import { registerSessionAside, SessionAsideFrame, SessionAsideToggles } from '../session-asides'

/**
 * 会话叶旁边那张登记表(S4-b 笔 5b):这一程一样都没有时外框原样交回聊天区(旧后端下 DOM 逐字不变);有就顶上一条、
 * 右边一列;「这条会话要不要它」变了只添删那一样,聊天区不重挂。
 */

const offs: Array<() => void> = []
afterEach(() => {
  while (offs.length) offs.pop()?.()
})

const useShownStore = create<{ shown: boolean }>(() => ({ shown: false }))
const useShown = () => useShownStore((st) => st.shown)

function Top({ sessionId }: { sessionId: string }) {
  return <div data-testid="aside-top">{sessionId}</div>
}
function Side({ sessionId }: { sessionId: string }) {
  return <div data-testid="aside-side">{sessionId}</div>
}

const chat = <div data-testid="chat-area">chat</div>

describe('SessionAsideFrame', () => {
  it('登记表里一样都没有:原样交回聊天区,不多一层', () => {
    const { container } = render(<SessionAsideFrame sessionId="s1">{chat}</SessionAsideFrame>)
    expect(container.innerHTML).toBe('<div data-testid="chat-area">chat</div>')
  })

  it('登记了但这一程不在场(available 答 false):照样原样交回', () => {
    offs.push(registerSessionAside({ id: 'x', place: 'side', available: () => false, useShown: () => true, Component: Side }))
    const { container } = render(<SessionAsideFrame sessionId="s1">{chat}</SessionAsideFrame>)
    expect(container.innerHTML).toBe('<div data-testid="chat-area">chat</div>')
  })

  it('在场:顶上那几样在聊天区那一行之上,右边那几样在聊天区之后', () => {
    offs.push(registerSessionAside({ id: 'side', place: 'side', available: () => true, useShown: () => true, Component: Side }))
    offs.push(registerSessionAside({ id: 'top', place: 'top', available: () => true, useShown: () => true, Component: Top }))
    const { container } = render(<SessionAsideFrame sessionId="s1">{chat}</SessionAsideFrame>)
    const frame = container.querySelector('[data-session-aside-frame]')
    expect(frame).not.toBeNull()
    const top = screen.getByTestId('aside-top')
    const area = screen.getByTestId('chat-area')
    const side = screen.getByTestId('aside-side')
    expect(top.parentElement).toBe(frame)
    expect(top.compareDocumentPosition(area) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(area.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(top.textContent).toBe('s1')
  })

  it('这条会话要不要它变了:只添删那一样,聊天区是同一个 DOM 节点', () => {
    useShownStore.setState({ shown: false })
    offs.push(registerSessionAside({ id: 'side', place: 'side', available: () => true, useShown, Component: Side }))
    render(<SessionAsideFrame sessionId="s1">{chat}</SessionAsideFrame>)
    const area = screen.getByTestId('chat-area')
    expect(screen.queryByTestId('aside-side')).toBeNull()
    act(() => useShownStore.setState({ shown: true }))
    expect(screen.getByTestId('aside-side')).toBeTruthy()
    expect(screen.getByTestId('chat-area')).toBe(area)
    act(() => useShownStore.setState({ shown: false }))
    expect(screen.queryByTestId('aside-side')).toBeNull()
    expect(screen.getByTestId('chat-area')).toBe(area)
  })

  it('同 id 再登记换掉旧的那一行;撤销后不再画', () => {
    offs.push(registerSessionAside({ id: 'one', place: 'side', available: () => true, useShown: () => true, Component: Top }))
    const off = registerSessionAside({ id: 'one', place: 'side', available: () => true, useShown: () => true, Component: Side })
    const { rerender } = render(<SessionAsideFrame sessionId="s1">{chat}</SessionAsideFrame>)
    expect(screen.queryByTestId('aside-top')).toBeNull()
    expect(screen.getByTestId('aside-side')).toBeTruthy()
    off()
    rerender(<SessionAsideFrame sessionId="s1">{chat}</SessionAsideFrame>)
    expect(screen.queryByTestId('aside-side')).toBeNull()
  })
})

describe('SessionAsideToggles(会话叶在叶檐右端挂的那几样,10-25 方案一)', () => {
  function Toggle({ sessionId }: { sessionId: string }) {
    return <span data-testid="aside-toggle">{sessionId}</span>
  }

  it('只画这一程在场、自带开关、而且这条会话要它的那几样', () => {
    useShownStore.setState({ shown: false })
    offs.push(registerSessionAside({ id: 'plain', place: 'side', available: () => true, useShown: () => true, Component: Side }))
    offs.push(registerSessionAside({ id: 'gone', place: 'side', available: () => false, useShown: () => true, Component: Side, Toggle }))
    offs.push(registerSessionAside({ id: 'mine', place: 'side', available: () => true, useShown, Component: Side, Toggle }))
    render(<SessionAsideToggles sessionId="s1" />)
    expect(screen.queryByTestId('aside-toggle')).toBeNull()
    act(() => useShownStore.setState({ shown: true }))
    expect(screen.getAllByTestId('aside-toggle').map((el) => el.textContent)).toEqual(['s1'])
  })

  it('一样都没有:什么都不画(旧后端下顶带与从前逐字相同)', () => {
    const { container } = render(<SessionAsideToggles sessionId="s1" />)
    expect(container.innerHTML).toBe('')
  })
})
