import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useStageStore } from '../../stage/store'
import { liveRegionText, resetLiveRegions } from '../../ui/a11y/live-region'
import { FollowPill, type FollowPillProps } from '../FollowPill'

const nothing = () => undefined

const pillWith = (props: Partial<FollowPillProps>) => (
  <FollowPill face={undefined} onJump={nothing} {...props} />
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
  resetLiveRegions()
})

describe('样子', () => {
  it.each([
    ['far', '回到底部'],
    ['sent', '已发送,回到最新'],
    ['reply', '有新回复,回到最新'],
    ['streaming', '正在生成,回到最新'],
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
    view.rerender(pillWith({ face: 'sent' }))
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
  it('点了就回到底', () => {
    const onJump = vi.fn()
    render(pillWith({ face: 'far', onJump }))
    fireEvent.click(pill())
    expect(onJump).toHaveBeenCalledTimes(1)
  })
})
