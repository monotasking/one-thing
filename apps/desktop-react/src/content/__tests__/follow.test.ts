import { describe, expect, it } from 'vitest'
import {
  AT_BOTTOM_EPS,
  FOLLOW_PINNED,
  followPillVisible,
  followShouldStick,
  reduceFollow,
  type FollowState,
} from '../follow'

const browsing = (unseen: FollowState['unseen'] = 'none'): FollowState => ({ mode: 'browsing', unseen })

describe('八条转移(§5.1)', () => {
  it('① 进会话 → pinned', () => {
    expect(reduceFollow(browsing('reply'), { type: 'enter' })).toEqual(FOLLOW_PINNED)
  })

  it('② pinned + 滚动离底 → browsing', () => {
    const next = reduceFollow(FOLLOW_PINNED, { type: 'scrolled', gap: AT_BOTTOM_EPS + 1 })
    expect(next).toEqual({ mode: 'browsing', unseen: 'none' })
  })

  it('③ browsing + 滚回底 → pinned,未读清空', () => {
    const next = reduceFollow(browsing('reply'), { type: 'scrolled', gap: AT_BOTTOM_EPS })
    expect(next).toEqual(FOLLOW_PINNED)
  })

  it('④ pinned + 内容长高 → 还是 pinned(要滚的是调用方)', () => {
    const next = reduceFollow(FOLLOW_PINNED, { type: 'grew' })
    expect(next).toBe(FOLLOW_PINNED)
    expect(followShouldStick(next)).toBe(true)
  })

  it('⑤ browsing + 内容长高 → 不滚,只把未读翻成 reply', () => {
    const next = reduceFollow(browsing(), { type: 'grew' })
    expect(next).toEqual({ mode: 'browsing', unseen: 'reply' })
    expect(followShouldStick(next)).toBe(false)
  })

  it('⑥ pinned + 发送 → 还是 pinned(自己那条靠长高落进视口)', () => {
    expect(reduceFollow(FOLLOW_PINNED, { type: 'sent' })).toBe(FOLLOW_PINNED)
  })

  it('⑦ browsing + 发送 → 不滚,未读 = sent', () => {
    expect(reduceFollow(browsing(), { type: 'sent' })).toEqual({ mode: 'browsing', unseen: 'sent' })
  })

  it('⑧ 点丸 → pinned,滚到底', () => {
    const next = reduceFollow(browsing('sent'), { type: 'jumpToBottom' })
    expect(next).toEqual(FOLLOW_PINNED)
    expect(followShouldStick(next)).toBe(true)
  })
})

describe('容差与闩', () => {
  it('恰好 EPS 算在底(缩放 / 亚微像素行高不该被当成上翻)', () => {
    expect(reduceFollow(browsing('reply'), { type: 'scrolled', gap: AT_BOTTOM_EPS }).mode).toBe('pinned')
    expect(reduceFollow(FOLLOW_PINNED, { type: 'scrolled', gap: AT_BOTTOM_EPS + 0.5 }).mode).toBe('browsing')
  })

  it('已经在浏览,再滚一下不改未读(攒着的东西不该被一次滚动抹掉)', () => {
    const state = browsing('reply')
    expect(reduceFollow(state, { type: 'scrolled', gap: 500 })).toBe(state)
  })

  it('发送之后的那次长高不冲掉「已发送」', () => {
    const sent = reduceFollow(browsing(), { type: 'sent' })
    expect(reduceFollow(sent, { type: 'grew' })).toBe(sent)
  })

  it('「已发送」的闩由回到底解除', () => {
    const sent = browsing('sent')
    expect(reduceFollow(sent, { type: 'jumpToBottom' })).toEqual(FOLLOW_PINNED)
    expect(reduceFollow(sent, { type: 'scrolled', gap: 0 })).toEqual(FOLLOW_PINNED)
    expect(reduceFollow(sent, { type: 'enter' })).toEqual(FOLLOW_PINNED)
  })

  it('「已发送」→ 回复到了 → 「回到最新」', () => {
    const sent = reduceFollow(browsing(), { type: 'sent' })
    expect(sent).toEqual({ mode: 'browsing', unseen: 'sent' })
    expect(reduceFollow(sent, { type: 'reply' })).toEqual({ mode: 'browsing', unseen: 'reply' })
  })

  it('浏览中什么都没攒时,回复到了也翻成 reply', () => {
    expect(reduceFollow(browsing(), { type: 'reply' })).toEqual({ mode: 'browsing', unseen: 'reply' })
  })

  it('pinned 下回复到了什么都不改,而且返回同一个对象', () => {
    expect(reduceFollow(FOLLOW_PINNED, { type: 'reply' })).toBe(FOLLOW_PINNED)
  })

  it('已经是 reply 了,再来一段 delta 也返回同一个对象', () => {
    const state = browsing('reply')
    expect(reduceFollow(state, { type: 'reply' })).toBe(state)
  })
})

describe('丸挂不挂', () => {
  it('pinned 一律不画', () => {
    expect(followPillVisible(FOLLOW_PINNED)).toBe(false)
  })

  it('browsing 就画 —— 下面还什么都没长也画(2026-11-14:离底当帧出钮,不等下一段回复)', () => {
    expect(followPillVisible(browsing())).toBe(true)
  })

  it('browsing + 有未读照样画', () => {
    expect(followPillVisible(browsing('sent'))).toBe(true)
    expect(followPillVisible(browsing('reply'))).toBe(true)
  })
})
