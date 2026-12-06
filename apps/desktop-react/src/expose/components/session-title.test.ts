import { describe, expect, it } from 'vitest'
import { sessionTitleOf } from './session-title'
import type { TFn } from '../../i18n'

/**
 * 新会话的推送卡片先到、后端默认名后到 —— 这一行不能先露一格没有名字的空行
 * (真机:新行先以空串出现,约 50ms 后才变成「New chat」,看起来就是新建会话
 * 时列表闪一下)。判据因此是「trim 之后还有没有字」,不是 `??`。
 */
const t: TFn = (key) => key

describe('sessionTitleOf:还没有名字的会话显示什么', () => {
  it('null 与空白串都给占位名 —— 两种缺席是同一句话', () => {
    expect(sessionTitleOf({ title: null, kind: 'chat' }, t)).toBe('sessionSidebar.untitledChat')
    expect(sessionTitleOf({ title: '', kind: 'chat' }, t)).toBe('sessionSidebar.untitledChat')
    expect(sessionTitleOf({ title: '   ', kind: 'chat' }, t)).toBe('sessionSidebar.untitledChat')
    expect(sessionTitleOf({ title: '', kind: 'coding' }, t)).toBe('sessionSidebar.untitledCoding')
    expect(sessionTitleOf({ title: null, kind: 'project' }, t)).toBe('sessionSidebar.untitledProject')
  })

  it('有名字就原样用(不去空格 —— 名字是数据)', () => {
    expect(sessionTitleOf({ title: ' 修登录 ', kind: 'chat' }, t)).toBe(' 修登录 ')
  })
})
