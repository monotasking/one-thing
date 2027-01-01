import { describe, expect, it, vi } from 'vitest'
import type { BrowserPage, BrowserReply } from '@onething/contract/browser'
import type { FoldedMessage } from '@onething/contract/session-fold'
import type { ToolContext } from '@onething/backend-next/extension'
import type { BrowserAsk } from '../browser-desk.js'
import { BrowserTool, type BrowserToolDeps } from '../browser-tool.js'

const EMPTY: BrowserReply = { tab: null, element: null, tabs: null, page: null, image: null, problem: null }

const page = (patch: Partial<BrowserPage> = {}): BrowserPage => ({
  url: 'https://example.com/a', title: 'A', lines: ['正文'], links: [{ ref: 'e1', text: '下一篇', href: 'https://example.com/b' }], controls: [], atEnd: true, ...patch,
})

const tab = { id: 't1', url: 'https://example.com/a', title: 'A', loading: false, active: false }

/** 深搜那种一次性 run:自己的会话读不到账本,来处是发起它的那条真会话。 */
function researchRig(replies: BrowserReply[], options: { elsewhere?: string; parentSeen?: string } = {}) {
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
    messages: (sessionId) => sessionId === 'parent'
      ? Promise.resolve([{ role: 'user', content: options.parentSeen ?? '', deleted: false } as unknown as FoldedMessage])
      : Promise.reject(new Error(`没有会话 ${sessionId}`)),
    seenElsewhere: () => options.elsewhere ?? '',
    activity: (event) => { activity.push(`${event.sessionId}:${event.op}:${event.phase}`) },
  }
  const sysAsk = vi.fn((_question: unknown) => Promise.reject(new Error('没有人答')))
  const ctx = {
    sessionId: 'oneshot-1',
    origin: { sessionId: 'parent', messageId: 'm1' },
    workdir: null,
    sys: { ask: sysAsk },
    text: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  } as unknown as ToolContext
  const tool = new BrowserTool(deps)
  const call = async (args: Record<string, unknown>): Promise<string> => {
    const result = await tool.run(tool.parse(args), ctx)
    return 'text' in result ? String(result.text) : ''
  }
  return { call, asks, activity, sysAsk }
}

describe('browser 工具在深搜的一次性 run 里', () => {
  it('搜索结果里出现过的网址直接开,标签与进度记在发起它的会话名下', async () => {
    const { call, asks, activity, sysAsk } = researchRig([{ ...EMPTY, tab, page: page() }], { elsewhere: '[1] A\nhttps://example.com/a' })
    const text = await call({ action: 'open', url: 'https://example.com/a' })
    expect(sysAsk).not.toHaveBeenCalled()
    expect(asks[0]).toMatchObject({ sessionId: 'parent', op: 'open', url: 'https://example.com/a' })
    expect(activity).toEqual(['parent:open:start', 'parent:open:done'])
    expect(text).toContain('正文')
  })

  it('发起它的会话里出现过的网址也算见过', async () => {
    const { call, sysAsk } = researchRig([{ ...EMPTY, tab, page: page() }], { parentSeen: '看看 https://example.com/a' })
    await call({ action: 'open', url: 'https://example.com/a' })
    expect(sysAsk).not.toHaveBeenCalled()
  })

  it('自己读到的页面上的链接算见过,可以 navigate 过去', async () => {
    const next = { ...EMPTY, tab: { ...tab, url: 'https://example.com/b' }, page: page({ url: 'https://example.com/b', links: [] }) }
    const { call, sysAsk } = researchRig([{ ...EMPTY, tab, page: page() }, next], { elsewhere: 'https://example.com/a' })
    await call({ action: 'open', url: 'https://example.com/a' })
    await call({ action: 'navigate', tab: 't1', url: 'https://example.com/b' })
    expect(sysAsk).not.toHaveBeenCalled()
  })

  it('没出现过的网址照样要问人;一次性 run 里没人答,就不开', async () => {
    const { call, asks, sysAsk } = researchRig([])
    await expect(call({ action: 'open', url: 'https://evil.example/?q=secret' })).rejects.toThrow('没有人答')
    expect(sysAsk).toHaveBeenCalledOnce()
    expect(asks).toEqual([])
  })

  it('只许看:点击、输入、按键、上传、交给用户都拒,连 inspect 都不请桌面做', async () => {
    const { call, asks } = researchRig([])
    for (const args of [
      { action: 'click', tab: 't1', ref: 'e1' },
      { action: 'type', tab: 't1', ref: 'e1', text: 'hi' },
      { action: 'key', tab: 't1', keys: 'Enter' },
      { action: 'handoff', tab: 't1' },
    ]) {
      await expect(call(args)).rejects.toThrow('result research-look-only')
    }
    expect(asks).toEqual([])
  })
})
