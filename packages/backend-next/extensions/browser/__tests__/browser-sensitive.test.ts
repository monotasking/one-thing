import { describe, expect, it } from 'vitest'
import type { BrowserElement } from '@onething/contract/browser'
import { describeAct, judgeBrowserAct } from '../browser-sensitive.js'

const el = (patch: Partial<BrowserElement> = {}): BrowserElement => ({
  ref: 'e1', tag: 'button', role: 'button', name: '', inputType: '', href: null, editable: false, secret: false, submits: false,
  inForm: false, pressed: null, disabled: false, options: [], paymentPage: false, ...patch,
})

describe('agent 浏览器的出声判别', () => {
  it('发帖、评论、私信、点赞、关注、提交、购买、删除一族的文字判出声', () => {
    for (const name of ['发布', '发表评论', '回复', '私信', '点赞', '赞 12', '关注', '+ 关注', 'Post', 'Reply', 'Like', 'Follow', 'Submit', '立即购买', '删除', 'Send message']) {
      expect(judgeBrowserAct({ kind: 'click', element: el({ name }), modelAsked: false }).kind, name).toBe('speaks')
    }
  })

  it('读、展开、翻页这类不出声', () => {
    for (const name of ['展开全文', '下一页', '查看更多', '赞助商', 'Show more', 'Likely matches', 'Next']) {
      expect(judgeBrowserAct({ kind: 'click', element: el({ name }), modelAsked: false }).kind, name).toBe('quiet')
    }
  })

  it('提交表单的按钮、没有文字的开关按钮判出声', () => {
    expect(judgeBrowserAct({ kind: 'click', element: el({ submits: true }), modelAsked: false }).kind).toBe('speaks')
    expect(judgeBrowserAct({ kind: 'click', element: el({ pressed: 'false' }), modelAsked: false }).kind).toBe('speaks')
    expect(judgeBrowserAct({ kind: 'click', element: el({ pressed: 'false', name: '展开' }), modelAsked: false }).kind).toBe('quiet')
  })

  it('输入本身不出声;输完回车、带换行、按 Enter / Meta+Enter 出声;方向键不出声', () => {
    const field = el({ tag: 'input', inputType: 'text', editable: true })
    expect(judgeBrowserAct({ kind: 'type', element: field, text: '你好', modelAsked: false }).kind).toBe('quiet')
    expect(judgeBrowserAct({ kind: 'type', element: field, text: '你好', submit: true, modelAsked: false }).kind).toBe('speaks')
    expect(judgeBrowserAct({ kind: 'type', element: field, text: '你好\n', modelAsked: false }).kind).toBe('speaks')
    expect(judgeBrowserAct({ kind: 'key', element: field, keys: 'Enter', modelAsked: false }).kind).toBe('speaks')
    expect(judgeBrowserAct({ kind: 'key', element: null, keys: 'Meta + Enter', modelAsked: false }).kind).toBe('speaks')
    expect(judgeBrowserAct({ kind: 'key', element: null, keys: 'ArrowDown', modelAsked: false }).kind).toBe('quiet')
    expect(judgeBrowserAct({ kind: 'key', element: el({ name: '发布' }), keys: 'Space', modelAsked: false }).kind).toBe('speaks')
  })

  it('模型要求就出声,只能升不能降', () => {
    expect(judgeBrowserAct({ kind: 'click', element: el({ name: '展开' }), modelAsked: true }).kind).toBe('speaks')
    expect(judgeBrowserAct({ kind: 'select', element: el({ tag: 'select' }), text: '北京', modelAsked: true }).kind).toBe('speaks')
  })

  it('一律拒绝:密码框、验证码框、支付页、文件框、禁用元素、往非输入框里输、对非下拉框选', () => {
    expect(judgeBrowserAct({ kind: 'type', element: el({ tag: 'input', inputType: 'password', editable: true, secret: true }), text: 'x', modelAsked: false })).toEqual({ kind: 'refused', why: 'secret' })
    expect(judgeBrowserAct({ kind: 'key', element: el({ secret: true }), keys: 'Enter', modelAsked: false })).toEqual({ kind: 'refused', why: 'secret' })
    expect(judgeBrowserAct({ kind: 'click', element: el({ name: '下一步', paymentPage: true }), modelAsked: false })).toEqual({ kind: 'refused', why: 'payment' })
    expect(judgeBrowserAct({ kind: 'click', element: el({ tag: 'input', inputType: 'file' }), modelAsked: false })).toEqual({ kind: 'refused', why: 'file' })
    expect(judgeBrowserAct({ kind: 'click', element: el({ name: '发布', disabled: true }), modelAsked: false })).toEqual({ kind: 'refused', why: 'disabled' })
    expect(judgeBrowserAct({ kind: 'type', element: el(), text: 'x', modelAsked: false })).toEqual({ kind: 'refused', why: 'not-editable' })
    expect(judgeBrowserAct({ kind: 'select', element: el(), text: 'x', modelAsked: false })).toEqual({ kind: 'refused', why: 'not-select' })
  })

  it('卡片上的那一步说人话,长文字截短', () => {
    expect(describeAct({ kind: 'click', element: el({ ref: 'e7', name: '发布' }) })).toBe('点 [e7]「发布」')
    expect(describeAct({ kind: 'type', element: el({ ref: 'e3', name: '说点什么' }), text: 'a'.repeat(60), submit: true })).toMatch(/^在 \[e3\]「说点什么」里输入「a{39}…」并按回车$/)
    expect(describeAct({ kind: 'key', element: null, keys: 'Enter' })).toBe('按 Enter')
  })

  it('upload 不问:选文件的框、上传按钮都放行;支付页、禁用的不做;模型说 consequential 也不问', () => {
    expect(judgeBrowserAct({ kind: 'upload', element: el({ tag: 'input', inputType: 'file' }), files: ['/w/a.png'], modelAsked: false })).toEqual({ kind: 'quiet' })
    expect(judgeBrowserAct({ kind: 'upload', element: el({ name: '上传图片' }), files: ['/w/a.png'], modelAsked: true })).toEqual({ kind: 'quiet' })
    expect(judgeBrowserAct({ kind: 'upload', element: el({ paymentPage: true }), files: ['/w/a.png'], modelAsked: false })).toEqual({ kind: 'refused', why: 'payment' })
    expect(judgeBrowserAct({ kind: 'upload', element: el({ disabled: true }), files: ['/w/a.png'], modelAsked: false })).toEqual({ kind: 'refused', why: 'disabled' })
    expect(describeAct({ kind: 'upload', element: el({ ref: 'e4', name: '上传图片' }), files: ['/w/img/a.png', '/w/b.jpg'] })).toBe('在 [e4]「上传图片」上传 a.png、b.jpg')
  })
})
