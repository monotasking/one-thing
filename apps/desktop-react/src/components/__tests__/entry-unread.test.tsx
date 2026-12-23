import { beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AppShell } from '../AppShell'
import { useStageStore } from '../../stage/store'
import { initialStageState } from '../../stage/transitions'
import { useNotifyStore } from '../../services/notify-store'
import { useToastHub } from '../../ui/Toast'
import { NOTIFICATIONS_ITEM_ID } from '../../stage/items'
import { notify } from '../../services/notify'

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  useNotifyStore.setState({ items: [] })
  useToastHub.setState({ toasts: [], folded: 0 })
})

const tile = () => screen.getByTestId(`entry-${NOTIFICATIONS_ITEM_ID}`)
const dot = () => tile().closest('[data-dot-slot]')!.querySelector('[data-entry-dot]')

describe('入口上的未读点', () => {
  it('没有通知时不画点', () => {
    render(<AppShell />)
    expect(dot()).toBe(null)
  })

  it('来一条就亮;点开那个入口(面板到场)就灭', () => {
    render(<AppShell />)
    act(() => void notify({ level: 'warn', title: '没连上 core', source: 'platform.connection' }))
    expect(dot()).toBeTruthy()

    fireEvent.click(tile())
    expect(useStageStore.getState().placements[NOTIFICATIONS_ITEM_ID]).toEqual({ kind: 'float' })
    expect(dot()).toBe(null)
  })

  it('silent 一个字都不弹,那颗点也不亮 —— 但它照样进存档', () => {
    render(<AppShell />)
    act(() => void notify({ level: 'silent', title: '长帧 120ms', source: 'perf.longFrame' }))
    expect(useToastHub.getState().toasts).toEqual([])
    expect(dot()).toBe(null)
    expect(useNotifyStore.getState().items.length).toBe(1)
  })

  it('silent 与会打扰的那几档同屏时,点为后者而亮(不数 silent ≠ 不亮)', () => {
    render(<AppShell />)
    act(() => {
      notify({ level: 'silent', title: '长帧 120ms', source: 'perf.longFrame' })
      notify({ level: 'warn', title: '没连上 core', source: 'platform.connection' })
    })
    expect(dot()).toBeTruthy()
  })

  it('「全部已读」之后点灭,记录还在', () => {
    render(<AppShell />)
    act(() => void notify({ level: 'info', title: 'a', source: 's' }))
    expect(dot()).toBeTruthy()
    act(() => void useNotifyStore.getState().markAllRead())
    expect(dot()).toBe(null)
    expect(useNotifyStore.getState().items.length).toBe(1)
  })
})
