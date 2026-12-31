import { describe, expect, it, vi } from 'vitest'
import type { BrowserPage, BrowserReply } from '@onething/contract/browser'
import type { FoldedMessage } from '@onething/contract/session-fold'
import type { ToolContext } from '@onething/backend-next/extension'
import type { BrowserAsk } from '../browser-desk.js'
import { BrowserTool, BROWSER_NAVIGATE_ACTION, BROWSER_SPEAK_ACTION, type BrowserToolDeps } from '../browser-tool.js'
import type { BrowserElement } from '@onething/contract/browser'

const EMPTY: BrowserReply = { tab: null, element: null, tabs: null, page: null, image: null, problem: null }

const page = (lines: string[], patch: Partial<BrowserPage> = {}): BrowserPage => ({
  url: 'https://example.com/feed', title: '信息流', lines, links: [{ ref: 'e1', text: '第一条', href: 'https://example.com/p/1' }], controls: [{ ref: 'e2', role: 'button', name: '发布' }], atEnd: false, ...patch,
})

const tab = { id: 't1', url: 'https://example.com/feed', title: '信息流', loading: false, active: true }

const element = (patch: Partial<BrowserElement> = {}): BrowserElement => ({
  ref: 'e2', tag: 'button', role: 'button', name: '展开全文', inputType: '', href: null, editable: false, secret: false, submits: false,
  inForm: false, pressed: null, disabled: false, options: [], paymentPage: false, ...patch,
})

function rig(replies: BrowserReply[], seen = 'https://example.com/feed', lease?: BrowserToolDeps['lease']) {
  const asks: BrowserAsk[] = []
  const activity: string[] = []
  const deps: BrowserToolDeps = {
    ask: (request) => {
      asks.push(request)
      const next = replies.shift()
      if (next === undefined) throw new Error('没有准备回执')
      return Promise.resolve(next)
    },
    hasShell: () => true,
    messages: () => Promise.resolve([{ role: 'user', content: seen, deleted: false } as unknown as FoldedMessage]),
    activity: (event) => { activity.push(`${event.op}:${event.phase}`) },
    ...(lease !== undefined ? { lease } : {}),
  }
  const sysAsk = vi.fn(() => Promise.resolve())
  const attachMedia = vi.fn()
  const ctx = {
    sessionId: 's1',
    sys: { ask: sysAsk },
    text: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
    keepMedia: vi.fn(() => Promise.resolve({ id: 'media-1' })),
    attachMedia,
  } as unknown as ToolContext
  const tool = new BrowserTool(deps)
  const call = async (args: Record<string, unknown>): Promise<string> => {
    const result = await tool.run(tool.parse(args), ctx)
    return 'text' in result ? String(result.text) : ''
  }
  return { call, asks, activity, sysAsk, attachMedia }
}

describe('browser 工具', () => {
  it('open 一个见过的网址不问人,结果带标签页编号、包成外部内容、列出链接和控件', async () => {
    const { call, asks, sysAsk, activity } = rig([{ ...EMPTY, tab, page: page(['第一行', '第二行']) }])
    const text = await call({ action: 'open', url: 'https://example.com/feed' })
    expect(sysAsk).not.toHaveBeenCalled()
    expect(asks[0]).toMatchObject({ sessionId: 's1', op: 'open', url: 'https://example.com/feed' })
    expect(text).toContain('result tab {"tab":"t1"}')
    expect(text).toContain('<untrusted-content source="https://example.com/feed">')
    expect(text).toContain('第二行')
    expect(text).toContain('[e1] 第一条 → https://example.com/p/1')
    expect(text).toContain('[e2] button 发布')
    expect(activity).toEqual(['open:start', 'open:done'])
  })

  it('对话里没出现过的网址先问人', async () => {
    const { call, sysAsk } = rig([{ ...EMPTY, tab, page: page(['x']) }])
    await call({ action: 'open', url: 'https://made-up.test/?q=secret' })
    expect(sysAsk).toHaveBeenCalledWith({ kind: BROWSER_NAVIGATE_ACTION, title: expect.stringContaining('https://made-up.test/?q=secret') })
  })

  it('scroll 只交新出现的行', async () => {
    const { call } = rig([
      { ...EMPTY, tab, page: page(['旧一', '旧二']) },
      { ...EMPTY, tab, page: page(['旧一', '旧二', '新三']) },
    ])
    await call({ action: 'read', tab: 't1' })
    const text = await call({ action: 'scroll', tab: 't1' })
    expect(text).toContain('新三')
    expect(text).not.toContain('旧一')
  })

  it('find 在最近一次读到的内容里找,不再发请求', async () => {
    const { call, asks } = rig([{ ...EMPTY, tab, page: page(['苹果', '香蕉']) }])
    await call({ action: 'read', tab: 't1' })
    const text = await call({ action: 'find', tab: 't1', text: '香蕉' })
    expect(text).toContain('香蕉')
    expect(text).not.toContain('苹果')
    expect(asks).toHaveLength(1)
  })

  it('桌面答 problem 时工具报错,活动记成 failed', async () => {
    const { call, activity } = rig([{ ...EMPTY, problem: 'no-tab' }])
    await expect(call({ action: 'read', tab: 'nope' })).rejects.toThrow('result problem-no-tab')
    expect(activity).toEqual(['read:start', 'read:failed'])
  })

  it('tabs 列出每一格,标出用户正在看的那格', async () => {
    const { call } = rig([{ ...EMPTY, tabs: [tab, { id: 't2', url: 'https://mail.example.com/', title: '邮箱', loading: false, active: false }] }])
    const text = await call({ action: 'tabs' })
    expect(text).toContain('[t1] 信息流 result current')
    expect(text).toContain('[t2] 邮箱\nhttps://mail.example.com/')
  })

  it('截图存成附图交给模型', async () => {
    const { call, attachMedia } = rig([{ ...EMPTY, tab, image: 'data:image/png;base64,iVBORw0KGgo=' }])
    await call({ action: 'screenshot', tab: 't1' })
    expect(attachMedia).toHaveBeenCalledWith({ name: 'result media-screenshot', ref: { id: 'media-1' } })
  })

  it('参数不全时直接拒', () => {
    const tool = new BrowserTool({} as BrowserToolDeps)
    expect(() => tool.parse({ action: 'read' })).toThrow('tab')
    expect(() => tool.parse({ action: 'open' })).toThrow('url')
    expect(() => tool.parse({ action: 'open', url: 'file:///etc/passwd' })).toThrow('http')
    expect(() => tool.parse({ action: 'hover', tab: 't1' })).toThrow('action')
    expect(() => tool.parse({ action: 'click', tab: 't1' })).toThrow('ref')
    expect(() => tool.parse({ action: 'type', tab: 't1', ref: 'e1' })).toThrow('text')
    expect(() => tool.parse({ action: 'key', tab: 't1' })).toThrow('keys')
    expect(() => tool.parse({ action: 'type', tab: 't1', ref: 'e1', text: 'x', submit: 'yes' })).toThrow('submit')
  })
})

describe('browser 工具第二期:点击、输入、选择、按键', () => {
  it('普通的点击不问人:先 inspect,再 click,交回同一页新出现的内容', async () => {
    const { call, asks, sysAsk, activity } = rig([
      { ...EMPTY, tab, page: page(['第一段']) },
      { ...EMPTY, tab, element: element() },
      { ...EMPTY, tab, page: page(['第一段', '第二段(展开后)']) },
    ])
    await call({ action: 'read', tab: 't1' })
    const text = await call({ action: 'click', tab: 't1', ref: 'e2' })
    expect(sysAsk).not.toHaveBeenCalled()
    expect(asks.map((ask) => ask.op)).toEqual(['read', 'inspect', 'click'])
    expect(asks[1]).toMatchObject({ op: 'inspect', tabId: 't1', ref: 'e2' })
    expect(text).toContain('第二段(展开后)')
    expect(text).not.toContain('第一段\n')
    expect(text).toContain('result did')
    expect(activity).toEqual(['read:start', 'read:done', 'click:start', 'click:done'])
  })

  it('按钮文字像「发布」「点赞」「关注」的,每次出卡问人,而且不许免问(YOLO 也问)', async () => {
    for (const name of ['发布', '赞', 'Follow', '回复评论']) {
      const { call, sysAsk } = rig([{ ...EMPTY, tab, element: element({ name }) }, { ...EMPTY, tab, page: page(['x']) }])
      await call({ action: 'click', tab: 't1', ref: 'e2' })
      expect(sysAsk).toHaveBeenCalledWith({ kind: BROWSER_SPEAK_ACTION, title: expect.stringContaining(name), waivable: false })
    }
  })

  it('人拒了就不做,桌面收不到 click', async () => {
    const { call, asks, sysAsk } = rig([{ ...EMPTY, tab, element: element({ name: '发送' }) }])
    sysAsk.mockImplementationOnce(() => Promise.reject(new Error('没有放行(user)')))
    await expect(call({ action: 'click', tab: 't1', ref: 'e2' })).rejects.toThrow('没有放行')
    expect(asks.map((ask) => ask.op)).toEqual(['inspect'])
  })

  it('表单的提交按钮、输完按回车、按 Enter 都算替用户出声', async () => {
    const submitButton = rig([{ ...EMPTY, tab, element: element({ name: '下一步', submits: true, inForm: true }) }, { ...EMPTY, tab, page: page(['x']) }])
    await submitButton.call({ action: 'click', tab: 't1', ref: 'e2' })
    expect(submitButton.sysAsk).toHaveBeenCalledTimes(1)

    const field = element({ tag: 'textarea', role: 'textarea', name: '说点什么', editable: true })
    const typed = rig([{ ...EMPTY, tab, element: field }, { ...EMPTY, tab, page: page(['x']) }])
    await typed.call({ action: 'type', tab: 't1', ref: 'e2', text: '你好' })
    expect(typed.sysAsk).not.toHaveBeenCalled()
    expect(typed.asks[1]).toMatchObject({ op: 'type', text: '你好', replace: true, submit: false })

    const submitted = rig([{ ...EMPTY, tab, element: field }, { ...EMPTY, tab, page: page(['x']) }])
    await submitted.call({ action: 'type', tab: 't1', ref: 'e2', text: '你好', submit: true })
    expect(submitted.sysAsk).toHaveBeenCalledWith(expect.objectContaining({ kind: BROWSER_SPEAK_ACTION, waivable: false }))

    const enter = rig([{ ...EMPTY, tab, element: field }, { ...EMPTY, tab, page: page(['x']) }])
    await enter.call({ action: 'key', tab: 't1', keys: 'Enter' })
    expect(enter.sysAsk).toHaveBeenCalledTimes(1)
    expect(enter.asks[0]).toMatchObject({ op: 'inspect' })
    expect(enter.asks[0]?.ref).toBeUndefined()

    const arrow = rig([{ ...EMPTY, tab, element: null }, { ...EMPTY, tab, page: page(['x']) }])
    await arrow.call({ action: 'key', tab: 't1', keys: 'PageDown' })
    expect(arrow.sysAsk).not.toHaveBeenCalled()
  })

  it('type 的字原样交给桌面(行尾换行不去掉),带换行就问', async () => {
    const field = element({ tag: 'textarea', role: 'textarea', name: '', editable: true })
    const { call, asks, sysAsk } = rig([{ ...EMPTY, tab, element: field }, { ...EMPTY, tab, page: page(['x']) }])
    await call({ action: 'type', tab: 't1', ref: 'e2', text: '第一行\n' })
    expect(asks[1]?.text).toBe('第一行\n')
    expect(sysAsk).toHaveBeenCalledTimes(1)
  })

  it('模型说 consequential 就问;只能升不能降', async () => {
    const asked = rig([{ ...EMPTY, tab, element: element({ name: '' }) }, { ...EMPTY, tab, page: page(['x']) }])
    await asked.call({ action: 'click', tab: 't1', ref: 'e2', consequential: true })
    expect(asked.sysAsk).toHaveBeenCalledTimes(1)
    const lowered = rig([{ ...EMPTY, tab, element: element({ name: '发布' }) }, { ...EMPTY, tab, page: page(['x']) }])
    await lowered.call({ action: 'click', tab: 't1', ref: 'e2', consequential: false })
    expect(lowered.sysAsk).toHaveBeenCalledTimes(1)
  })

  it('密码框不输、支付页不动、不是输入框不输、找不到编号报要重读', async () => {
    const secret = rig([{ ...EMPTY, tab, element: element({ tag: 'input', inputType: 'password', editable: true, secret: true }) }])
    await expect(secret.call({ action: 'type', tab: 't1', ref: 'e2', text: 'hunter2' })).rejects.toThrow('result refused-secret')
    expect(secret.asks).toHaveLength(1)
    const pay = rig([{ ...EMPTY, tab, element: element({ name: '继续', paymentPage: true }) }])
    await expect(pay.call({ action: 'click', tab: 't1', ref: 'e2' })).rejects.toThrow('result refused-payment')
    const notField = rig([{ ...EMPTY, tab, element: element() }])
    await expect(notField.call({ action: 'type', tab: 't1', ref: 'e2', text: 'x' })).rejects.toThrow('result refused-not-editable')
    const stale = rig([{ ...EMPTY, problem: 'stale-ref' }])
    await expect(stale.call({ action: 'click', tab: 't1', ref: 'e9' })).rejects.toThrow('result problem-stale-ref')
    for (const r of [secret, pay, notField]) expect(r.sysAsk).not.toHaveBeenCalled()
  })

  it('点了以后换了一页:交回新页的第一段', async () => {
    const moved = { ...tab, url: 'https://example.com/p/1' }
    const { call } = rig([
      { ...EMPTY, tab, page: page(['列表']) },
      { ...EMPTY, tab, element: element({ tag: 'a', role: 'a', name: '第一条', href: 'https://example.com/p/1' }) },
      { ...EMPTY, tab: moved, page: page(['正文'], { url: 'https://example.com/p/1', title: '第一条' }) },
    ])
    await call({ action: 'read', tab: 't1' })
    const text = await call({ action: 'click', tab: 't1', ref: 'e1' })
    expect(text).toContain('result moved')
    expect(text).toContain('# 第一条')
  })

  it('点击输入要先拿租约:别的会话占着就不做', async () => {
    const lease = { take: vi.fn(() => { throw new Error('agent 浏览器正被会话 s0 操作着') }) }
    const { call, asks } = rig([], 'https://example.com/feed', lease)
    await expect(call({ action: 'click', tab: 't1', ref: 'e2' })).rejects.toThrow('s0')
    expect(asks).toHaveLength(0)
  })
})
