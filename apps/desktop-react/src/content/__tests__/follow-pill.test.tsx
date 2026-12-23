import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { FOLLOW_RETURN_OFFER_MS } from '../../components/motion'
import { useStageStore } from '../../stage/store'
import { liveRegionText, resetLiveRegions } from '../../ui/a11y/live-region'
import { FollowPill, type FollowPillProps } from '../FollowPill'

const nothing = () => undefined

const pillWith = (props: Partial<FollowPillProps>) => (
  <FollowPill face={undefined} onJump={nothing} onReturn={nothing} onForget={nothing} {...props} />
)

const pill = () => screen.getByTestId('chat-follow-pill')

const announced = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
  return liveRegionText('polite')
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  resetLiveRegions()
})

afterEach(() => {
  vi.useRealTimers()
  resetLiveRegions()
})

describe('样子', () => {
  it.each([
    ['far', '回到底部'],
    ['sent', '已发送,回到最新'],
    ['reply', '有新回复,回到最新'],
    ['streaming', '正在生成,回到最新'],
    ['return', '返回刚才的位置'],
  ] as const)('%s 只画图标,名字是「%s」', (face, name) => {
    render(pillWith({ face }))
    expect(pill().tagName).toBe('BUTTON')
    expect(pill().textContent).toBe('')
    expect(pill().getAttribute('aria-label')).toBe(name)
  })

  it('只有生成中画弧线', () => {
    const view = render(pillWith({ face: 'streaming' }))
    expect(view.container.querySelector('[data-spin]')).not.toBeNull()
    view.rerender(pillWith({ face: 'reply' }))
    expect(view.container.querySelector('[data-spin]')).toBeNull()
  })

  it('换样子时还是同一颗按钮', () => {
    const view = render(pillWith({ face: 'far' }))
    const first = pill()
    view.rerender(pillWith({ face: 'return' }))
    expect(pill()).toBe(first)
  })
})

describe('在不在场', () => {
  it('从来没出现过时什么都不画', () => {
    expect(render(pillWith({})).container.innerHTML).toBe('')
  })

  it('收起当场就不是按钮了,只剩一个不接事件的淡出影子', () => {
    const view = render(pillWith({ face: 'far' }))
    view.rerender(pillWith({}))
    expect(screen.queryByTestId('chat-follow-pill')).toBeNull()
    expect(view.container.querySelector('button')).toBeNull()
    expect(view.container.querySelector('[data-face="far"]')?.getAttribute('aria-hidden')).toBe('true')
  })
})

describe('播报', () => {
  it('有新东西时说一次,换样子不重说', async () => {
    const view = render(pillWith({ face: 'sent' }))
    expect(await announced()).toBe('已发送,回到最新')
    view.rerender(pillWith({ face: 'reply' }))
    expect(await announced()).toBe('已发送,回到最新')
    expect(view.container.querySelector('[aria-live]')).toBeNull()
  })

  it('自己翻上去不播报,等下面长出东西再说', async () => {
    const view = render(pillWith({ face: 'far' }))
    expect(await announced()).toBe('')
    view.rerender(pillWith({ face: 'reply' }))
    expect(await announced()).toBe('有新回复,回到最新')
  })
})

describe('按下去', () => {
  it('平时回到底,能返回时返回', () => {
    const onJump = vi.fn()
    const onReturn = vi.fn()
    const view = render(pillWith({ face: 'far', onJump, onReturn }))
    fireEvent.click(pill())
    expect([onJump.mock.calls.length, onReturn.mock.calls.length]).toEqual([1, 0])
    view.rerender(pillWith({ face: 'return', onJump, onReturn }))
    fireEvent.click(pill())
    expect([onJump.mock.calls.length, onReturn.mock.calls.length]).toEqual([1, 1])
  })

  it('「返回」到点就收;指针在上面动过就重新计时', () => {
    vi.useFakeTimers()
    const onForget = vi.fn()
    render(pillWith({ face: 'return', onForget }))
    vi.advanceTimersByTime(FOLLOW_RETURN_OFFER_MS - 1)
    fireEvent.pointerMove(pill())
    vi.advanceTimersByTime(FOLLOW_RETURN_OFFER_MS - 1)
    expect(onForget).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onForget).toHaveBeenCalledTimes(1)
  })

  it('别的样子不计时', () => {
    vi.useFakeTimers()
    const onForget = vi.fn()
    render(pillWith({ face: 'far', onForget }))
    fireEvent.pointerMove(pill())
    vi.advanceTimersByTime(FOLLOW_RETURN_OFFER_MS * 2)
    expect(onForget).not.toHaveBeenCalled()
  })
})
