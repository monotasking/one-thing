import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { FollowPill } from '../FollowPill'
import { FOLLOW_PINNED, type FollowState } from '../follow'
import { liveRegionText, resetLiveRegions } from '../../ui/a11y/live-region'
import { useStageStore } from '../../stage/store'

const browsing = (unseen: FollowState['unseen']): FollowState => ({ mode: 'browsing', unseen })

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  resetLiveRegions()
})

afterEach(() => {
  resetLiveRegions()
})

describe('三张脸', () => {
  it('回复正在流 = 三个点,一个字不写(09-04 用户定)', () => {
    render(<FollowPill follow={browsing('reply')} streaming onJump={() => undefined} />)
    const pill = screen.getByTestId('chat-follow-pill')
    expect(pill.textContent).toBe('')
    expect(pill.getAttribute('aria-label')).toBe('正在生成,回到最新')
    expect(pill.querySelector('[aria-hidden="true"]')?.childElementCount).toBe(3)
  })

  it('自己发了一条、回复还没开始 = 「↓ 已发送」,名字与看得见的字逐字相同', () => {
    render(<FollowPill follow={browsing('sent')} streaming={false} onJump={() => undefined} />)
    const pill = screen.getByTestId('chat-follow-pill')
    expect(pill.textContent).toBe('↓ 已发送')
    expect(pill.getAttribute('aria-label')).toBe('↓ 已发送')
  })

  it('流收场了、下面还有没看的 = 「↓ 回到最新」', () => {
    render(<FollowPill follow={browsing('reply')} streaming={false} onJump={() => undefined} />)
    expect(screen.getByTestId('chat-follow-pill').textContent).toBe('↓ 回到最新')
  })

  it('生成中盖过 unseen —— 刚发出去就开始流,画的仍是三个点', () => {
    render(<FollowPill follow={browsing('sent')} streaming onJump={() => undefined} />)
    expect(screen.getByTestId('chat-follow-pill').textContent).toBe('')
  })
})

describe('挂不挂', () => {
  it('pinned 一律不画', () => {
    const { container } = render(
      <FollowPill follow={FOLLOW_PINNED} streaming onJump={() => undefined} />,
    )
    expect(container.innerHTML).toBe('')
  })

  it('browsing 但下面什么都没长 —— 也画,脸是「回到底部」(2026-11-14:离了底就该有回底的钮)', () => {
    render(<FollowPill follow={browsing('none')} streaming={false} onJump={() => undefined} />)
    expect(screen.getByTestId('chat-follow-pill').textContent).toBe('↓ 回到底部')
  })

  it('browsing 且在生成、下面还没长 —— 当帧就画三个点,不等下一段回复', () => {
    render(<FollowPill follow={browsing('none')} streaming onJump={() => undefined} />)
    expect(screen.getByTestId('chat-follow-pill').getAttribute('aria-label')).toBe('正在生成,回到最新')
  })
})

describe('无障碍:播报一次,不挂 aria-live', () => {
  it('挂载播报一句;换脸不重播(脸换了,事实没换)', async () => {
    const view = render(
      <FollowPill follow={browsing('sent')} streaming={false} onJump={() => undefined} />,
    )
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(liveRegionText('polite')).toBe('↓ 已发送')

    view.rerender(<FollowPill follow={browsing('reply')} streaming={false} onJump={() => undefined} />)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(liveRegionText('polite')).toBe('↓ 已发送')
  })

  it('人自己翻上去(下面没长东西)不播报;等下面长出东西再说那一句', async () => {
    const view = render(
      <FollowPill follow={browsing('none')} streaming={false} onJump={() => undefined} />,
    )
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(liveRegionText('polite')).toBe('')

    view.rerender(<FollowPill follow={browsing('reply')} streaming={false} onJump={() => undefined} />)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(liveRegionText('polite')).toBe('↓ 回到最新')
  })

  it('丸自己不挂 aria-live —— 流式每帧一句会念疯', () => {
    const { container } = render(
      <FollowPill follow={browsing('reply')} streaming onJump={() => undefined} />,
    )
    expect(container.querySelector('[aria-live]')).toBeNull()
  })
})

describe('交互', () => {
  it('点它 = 把回底交给外面(这一件自己不碰滚动)', () => {
    let jumped = 0
    render(<FollowPill follow={browsing('reply')} streaming={false} onJump={() => (jumped += 1)} />)
    fireEvent.click(screen.getByTestId('chat-follow-pill'))
    expect(jumped).toBe(1)
  })

  it('它是一颗真按钮(键盘可达 / 四态随 ui/Button 走,不自绘)', () => {
    render(<FollowPill follow={browsing('reply')} streaming={false} onJump={() => undefined} />)
    const pill = screen.getByTestId('chat-follow-pill')
    expect(pill.tagName).toBe('BUTTON')
    expect(pill.getAttribute('type')).toBe('button')
    expect(pill.className).toMatch(/_pill_/)
  })
})
