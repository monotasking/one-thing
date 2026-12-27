import { describe, expect, it } from 'vitest'
import {
  AT_BOTTOM_EPS,
  FOLLOW_PINNED,
  followFace,
  followShouldStick,
  reduceFollow,
  type FollowState,
} from '../follow'

const VIEW = 600

const browsing = (unseen: FollowState['unseen'] = 'none', far = false): FollowState => ({
  mode: 'browsing',
  unseen,
  far,
})

const scrolled = (gap: number) => ({ type: 'scrolled', gap, view: VIEW }) as const

describe('贴底与浏览', () => {
  it('进会话 → 贴底', () => {
    expect(reduceFollow(browsing('reply'), { type: 'enter' })).toEqual(FOLLOW_PINNED)
  })

  it('贴底时滚动离底 → 浏览;滚回底 → 贴底且未读清空', () => {
    expect(reduceFollow(FOLLOW_PINNED, scrolled(AT_BOTTOM_EPS + 1))).toEqual(browsing())
    expect(reduceFollow(browsing('reply', true), scrolled(AT_BOTTOM_EPS))).toEqual(FOLLOW_PINNED)
  })

  it('恰好在容差上算在底', () => {
    expect(reduceFollow(browsing('reply'), scrolled(AT_BOTTOM_EPS)).mode).toBe('pinned')
    expect(reduceFollow(FOLLOW_PINNED, scrolled(AT_BOTTOM_EPS + 0.5)).mode).toBe('browsing')
  })

  it.each(['grew', 'sent', 'reply'] as const)('贴底时 %s 返回同一个对象', (type) => {
    expect(reduceFollow(FOLLOW_PINNED, { type })).toBe(FOLLOW_PINNED)
    expect(followShouldStick(FOLLOW_PINNED)).toBe(true)
  })
})

describe('浏览时攒着的未读', () => {
  it('长高与回复都翻成 reply,不改变贴底与否', () => {
    expect(reduceFollow(browsing(), { type: 'grew' })).toEqual(browsing('reply'))
    expect(reduceFollow(browsing(), { type: 'reply' })).toEqual(browsing('reply'))
  })

  it('发送翻成 sent,之后的长高不冲掉它,回复到了才换成 reply', () => {
    const sent = reduceFollow(browsing('none', true), { type: 'sent' })
    expect(sent).toEqual(browsing('sent', true))
    expect(reduceFollow(sent, { type: 'grew' })).toBe(sent)
    expect(reduceFollow(sent, { type: 'reply' })).toEqual(browsing('reply', true))
  })

  it('已经是 reply 了,再来一段返回同一个对象', () => {
    const state = browsing('reply')
    expect(reduceFollow(state, { type: 'reply' })).toBe(state)
  })

  it('再滚一下不改未读;没跨过半屏时返回同一个对象', () => {
    const state = browsing('reply')
    expect(reduceFollow(state, scrolled(VIEW / 2))).toBe(state)
    expect(reduceFollow(state, scrolled(VIEW / 2 + 1))).toEqual(browsing('reply', true))
  })

  it('点回到底 = 贴底,按钮收起', () => {
    const next = reduceFollow(browsing('sent', true), { type: 'jumpToBottom' })
    expect(next).toEqual(FOLLOW_PINNED)
    expect(followShouldStick(next)).toBe(true)
  })
})

describe('按钮此刻的样子', () => {
  it('贴底不画', () => {
    expect(followFace(FOLLOW_PINNED, false)).toBeUndefined()
    expect(followFace(FOLLOW_PINNED, true)).toBeUndefined()
  })

  it('没有新东西时,离底超过半屏才画', () => {
    expect(followFace(browsing(), false)).toBeUndefined()
    expect(followFace(browsing('none', true), false)).toBe('far')
  })

  it('有未读或正在生成时,一离底就画', () => {
    expect(followFace(browsing('sent'), false)).toBe('sent')
    expect(followFace(browsing('reply'), false)).toBe('reply')
    expect(followFace(browsing(), true)).toBe('streaming')
    expect(followFace(browsing('sent', true), true)).toBe('streaming')
  })
})
