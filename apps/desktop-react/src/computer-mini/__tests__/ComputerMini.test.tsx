import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { translate, type MessageKey, type MessageVars } from '../../i18n/dict'
import { ComputerMini } from '../ComputerMini'
import { EMPTY_MINI_STATE, type MiniSource, type MiniState } from '../../data/next/computer-mini-next'
import { step } from './activity-fixture'

const t = (key: MessageKey, vars?: MessageVars) => translate('zh', key, vars)

function fakeSource(state: Partial<MiniState>) {
  const answer = vi.fn(async () => undefined)
  const stop = vi.fn(async () => undefined)
  const full: MiniState = { ...EMPTY_MINI_STATE, ...state }
  const source = { state: full, subscribe: () => () => undefined, answer, stop } as unknown as MiniSource
  return { source, answer, stop }
}

afterEach(() => cleanup())

const frame = { id: 1, app: 'Calc', url: 'blob:1', width: 400, height: 300, geometry: null, live: false }

describe('操控画面', () => {
  it('标题写正在操控哪个 app、来自哪个会话;停止、收起两颗钮各走各的路;标题行的指针事件交给外框', async () => {
    const onCollapse = vi.fn()
    const onPointerDown = vi.fn()
    const { source, stop } = fakeSource({ holder: { sessionId: 's', app: '微信' }, title: '回复同事', activity: step({ app: '微信' }), frame, cursor: { x: 40, y: 30 } })
    await act(async () => void render(<ComputerMini source={source} t={t} onCollapse={onCollapse} head={{ onPointerDown }} />))
    expect(screen.getByText('正在操控 微信')).toBeTruthy()
    expect(screen.getByText('来自《回复同事》')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(screen.queryByRole('button', { name: '回到会话' })).toBeNull()
    expect(stop).toHaveBeenCalled()
    expect(onCollapse).toHaveBeenCalled()
    fireEvent.pointerDown(screen.getByText('正在操控 微信'))
    expect(onPointerDown).toHaveBeenCalled()
    expect(screen.getByText('点「7」')).toBeTruthy()
  })

  it('等你确认:整扇窗换成确认的样子,底部出「允许 / 拒绝」,答的是那同一张卡', async () => {
    const ask = { sessionId: 's', runId: 'r', requestId: 'p1', toolCallId: null, title: 'x', effects: ['computer_consequential'], alwaysLabel: null }
    const { source, answer } = fakeSource({ holder: { sessionId: 's', app: 'Calc' }, activity: step({ phase: 'asking', text: '点「发送」' }), frame, cursor: { x: 1, y: 1 }, ask })
    await act(async () => void render(<ComputerMini source={source} t={t} onCollapse={() => undefined} />))
    expect(screen.getByTestId('computer-mini').getAttribute('data-tone')).toBe('asking')
    expect(screen.getByText('等你确认:点「发送」')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '允许' }))
    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))
    expect(answer.mock.calls).toEqual([['allow'], ['deny']])
  })

  it('还没有画面时说一句为什么;这一轮结束之后底部说已经结束', async () => {
    const { source } = fakeSource({})
    await act(async () => void render(<ComputerMini source={source} t={t} onCollapse={() => undefined} />))
    expect(screen.getByText(t('computer.mini.empty'))).toBeTruthy()
    expect(screen.getByText(t('computer.mini.idle'))).toBeTruthy()
    expect(screen.getByRole('button', { name: '停止' }).hasAttribute('disabled')).toBe(true)
  })
})
