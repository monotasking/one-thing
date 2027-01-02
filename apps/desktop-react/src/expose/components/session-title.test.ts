import { describe, expect, it } from 'vitest'
import { isTitlePending, sessionTitleOf, threadTitleOf } from './session-title'
import type { TFn } from '../../i18n'

const t: TFn = (key) => key
const spoken = 1_000

describe('还没有标题的会话', () => {
  it('说过话 = 标题在路上;null 与空白串是同一件事', () => {
    for (const title of [null, '', '   ']) {
      expect(isTitlePending({ title, lastUserMessageAt: spoken })).toBe(true)
      expect(sessionTitleOf({ title, lastUserMessageAt: spoken }, t)).toBe('session.this')
    }
  })

  it('没说过话 = 新会话,没有标题在路上', () => {
    for (const lastUserMessageAt of [null, undefined]) {
      expect(isTitlePending({ title: null, lastUserMessageAt })).toBe(false)
      expect(sessionTitleOf({ title: null, lastUserMessageAt }, t)).toBe('topbar.newSession')
    }
  })

  it('有名字就原样用(不去空格 —— 名字是数据)', () => {
    expect(isTitlePending({ title: ' 修登录 ', lastUserMessageAt: spoken })).toBe(false)
    expect(sessionTitleOf({ title: ' 修登录 ', lastUserMessageAt: spoken }, t)).toBe(' 修登录 ')
  })

  it('线程没有标题时叫它的编号', () => {
    expect(threadTitleOf('数据迁移', 3, t)).toBe('数据迁移')
    expect(threadTitleOf(null, 3, t)).toBe('T3')
    expect(threadTitleOf(null, null, t)).toBe('session.this')
  })
})
