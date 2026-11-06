import { describe, expect, it } from 'vitest'
import type { ChatSourceState } from './chat-backend'
import type { ProjectedMessage } from './chat-view-types'
import { lastReplyExcerpt, lastUserExcerpt, plainExcerpt } from './session-excerpt'

const message = (role: ProjectedMessage['role'], content: string, over: Partial<ProjectedMessage> = {}): ProjectedMessage => ({
  id: `${role}-${content}`,
  role,
  content,
  timestamp: 0,
  ...over,
})

const stateOf = (...messages: ProjectedMessage[]) => ({ messages }) as unknown as ChatSourceState

describe('plainExcerpt', () => {
  it('去掉 Markdown 记号,只留文字', () => {
    const text = '# 标题\n\n- **第一条** 看 [文档](https://x.y) 和 `code`\n> 引用\n1. 第二条 ~~旧~~'
    expect(plainExcerpt(text)).toBe('标题 第一条 看 文档 和 code 引用 第二条 旧')
  })

  it('整段代码块不进摘要', () => {
    expect(plainExcerpt('改好了\n```ts\nconst a = 1\n```\n跑过了')).toBe('改好了 跑过了')
  })

  it('没收尾的代码块也不进摘要', () => {
    expect(plainExcerpt('改好了\n```ts\nconst a = 1')).toBe('改好了')
  })

  it('表格只留单元格里的字', () => {
    expect(plainExcerpt('| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |')).toBe('甲 乙 1 2')
  })

  it('下划线不当记号,文件名保持原样', () => {
    expect(plainExcerpt('看 __init__.py 和 snake_case')).toBe('看 __init__.py 和 snake_case')
  })

  it('很长的文字按字符截断,不切开表情', () => {
    const excerpt = plainExcerpt('😀'.repeat(400))
    expect(Array.from(excerpt)).toHaveLength(240)
    expect(excerpt.endsWith('😀')).toBe(true)
  })

  it('全是代码时答空串', () => {
    expect(plainExcerpt('```\ncode\n```')).toBe('')
  })
})

describe('最后一轮的摘要', () => {
  it('答最后一句用户消息与它后面的回复', () => {
    const state = stateOf(message('user', '旧问题'), message('assistant', '旧回答'), message('user', '新问题'), message('assistant', '新回答'))
    expect(lastUserExcerpt(state)).toBe('新问题')
    expect(lastReplyExcerpt(state)).toBe('新回答')
  })

  it('新问题还没有回复时,回复为空,不拿上一轮的回答顶替', () => {
    const state = stateOf(message('user', '旧问题'), message('assistant', '旧回答'), message('user', '新问题'))
    expect(lastUserExcerpt(state)).toBe('新问题')
    expect(lastReplyExcerpt(state)).toBe('')
  })

  it('一轮里有多段文字时,回复取最后一段', () => {
    const reply = message('assistant', '先看看。全部改完了。', {
      contentParts: [
        { type: 'text', content: '先看看。' },
        { type: 'reasoning', content: '想一想' },
        { type: 'text', content: '全部改完了。' },
      ],
    })
    expect(lastReplyExcerpt(stateOf(message('user', '改一下'), reply))).toBe('全部改完了。')
  })

  it('只有工具调用没有文字的回复,往前找上一段文字', () => {
    const state = stateOf(message('user', '改一下'), message('assistant', '改好了'), message('assistant', ''))
    expect(lastReplyExcerpt(state)).toBe('改好了')
  })

  it('只带附件的用户消息没有文字,摘要取更早的那句', () => {
    expect(lastUserExcerpt(stateOf(message('user', '看这个'), message('user', '')))).toBe('看这个')
  })

  it('错误与系统消息不算回复', () => {
    expect(lastReplyExcerpt(stateOf(message('user', '问'), message('error', '出错了'), message('system', '提示')))).toBe('')
  })

  it('没有消息时都答空串', () => {
    expect(lastUserExcerpt(stateOf())).toBe('')
    expect(lastReplyExcerpt(stateOf())).toBe('')
  })
})
