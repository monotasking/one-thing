import { describe, expect, it, vi } from 'vitest'
import type { BrowserPage, BrowserReply } from '@onething/contract/browser'
import type { FoldedMessage } from '@onething/contract/session-fold'
import type { ToolContext } from '@onething/backend-next/extension'
import type { BrowserAsk } from '../browser-desk.js'
import { BrowserTool, BROWSER_NAVIGATE_ACTION, type BrowserToolDeps } from '../browser-tool.js'

const EMPTY: BrowserReply = { tab: null, tabs: null, page: null, image: null, problem: null }

const page = (lines: string[], patch: Partial<BrowserPage> = {}): BrowserPage => ({
  url: 'https://example.com/feed', title: '信息流', lines, links: [{ ref: 'e1', text: '第一条', href: 'https://example.com/p/1' }], controls: [{ ref: 'e2', role: 'button', name: '发布' }], atEnd: false, ...patch,
})

const tab = { id: 't1', url: 'https://example.com/feed', title: '信息流', loading: false }

function rig(replies: BrowserReply[], seen = 'https://example.com/feed') {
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
    expect(() => tool.parse({ action: 'click', tab: 't1' })).toThrow('action')
  })
})
