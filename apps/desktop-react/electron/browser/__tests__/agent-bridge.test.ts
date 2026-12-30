import { describe, expect, it } from 'vitest'
import type { BrowserRequest } from '@onething/contract/browser'
import { AgentBrowserBridge, type AgentTabFacts, type AgentTabOps } from '../agent-bridge.js'
import { pageFrom } from '../agent-page.js'

const PAGE = { url: 'https://example.com/', title: 'Example', lines: ['你好'], links: [], controls: [], atEnd: true }

function rig() {
  const tabs = new Map<string, AgentTabFacts>([
    ['mine', { id: 'mine', url: 'https://mail.example.com/', title: '我的邮箱', loading: false, profile: 'default' }],
  ])
  const calls: string[] = []
  let seq = 0
  const ops: AgentTabOps = {
    list: () => [...tabs.values()],
    get: (id) => tabs.get(id),
    open: (url, profile) => {
      const tab = { id: `t${++seq}`, url, title: '', loading: false, profile }
      tabs.set(tab.id, tab)
      calls.push(`open ${url} ${profile}`)
      return tab
    },
    navigate: (id, url) => { calls.push(`navigate ${id} ${url}`) },
    back: (id) => { calls.push(`back ${id}`) },
    close: (id) => { tabs.delete(id); calls.push(`close ${id}`) },
    activate: (id) => { calls.push(`activate ${id}`) },
    materialize: (id) => { calls.push(`materialize ${id}`) },
    evaluate: () => Promise.resolve({ ok: true, value: PAGE }),
    capture: () => Promise.resolve('data:image/png;base64,AAAA'),
  }
  const bridge = new AgentBrowserBridge({
    link: { call: () => Promise.resolve({}), stream: async function* () { /* 不连 */ } },
    ops,
    clientId: 'c1',
    log: { info: () => undefined, warn: () => undefined },
    sleep: () => Promise.resolve(),
    now: () => 0,
  })
  const request = (patch: Partial<BrowserRequest>): BrowserRequest => ({ requestId: 'r1', clientId: 'c1', sessionId: 's1', op: 'tabs', tabId: null, url: null, direction: null, ...patch })
  return { bridge, calls, tabs, request }
}

describe('agent 浏览器的主进程应答方', () => {
  it('open 用 agent 身份开在前台,并交回页面', async () => {
    const { bridge, calls, request } = rig()
    const reply = await bridge.handle(request({ op: 'open', url: 'https://example.com/' }))
    expect(calls).toEqual(['open https://example.com/ agent', 'activate t1', 'materialize t1'])
    expect(reply.tab).toMatchObject({ id: 't1', url: 'https://example.com/' })
    expect(reply.page).toEqual(PAGE)
  })

  it('tabs 只列 agent 身份的标签页', async () => {
    const { bridge, request } = rig()
    await bridge.handle(request({ op: 'open', url: 'https://example.com/' }))
    const reply = await bridge.handle(request({ op: 'tabs' }))
    expect(reply.tabs?.map((tab) => tab.id)).toEqual(['t1'])
  })

  it('用户自己身份的标签页 agent 碰不到', async () => {
    const { bridge, request, calls } = rig()
    await expect(bridge.handle(request({ op: 'read', tabId: 'mine' }))).rejects.toMatchObject({ problem: 'no-tab' })
    await expect(bridge.handle(request({ op: 'close', tabId: 'mine' }))).rejects.toMatchObject({ problem: 'no-tab' })
    expect(calls).toEqual([])
  })

  it('页面加载失败答 load-failed,被拦的地址答 blocked', async () => {
    const { bridge, request, tabs } = rig()
    await bridge.handle(request({ op: 'open', url: 'https://example.com/' }))
    tabs.set('t1', { ...tabs.get('t1')!, error: 'Load failed (-105)' })
    await expect(bridge.handle(request({ op: 'read', tabId: 't1' }))).rejects.toMatchObject({ problem: 'load-failed' })
    tabs.set('t1', { ...tabs.get('t1')!, error: 'Blocked navigation to file:///etc' })
    await expect(bridge.handle(request({ op: 'read', tabId: 't1' }))).rejects.toMatchObject({ problem: 'blocked' })
  })
})

describe('页内脚本返回值的收形', () => {
  it('不是对象或没有 lines 就答 null,多余的格丢掉', () => {
    expect(pageFrom(null)).toBeNull()
    expect(pageFrom({ title: 'x' })).toBeNull()
    expect(pageFrom({ url: 'u', title: 't', lines: ['a', 1], links: [{ ref: 'e1', text: 'x', href: 'h', extra: 1 }], controls: 'bad', atEnd: 'yes' })).toEqual({
      url: 'u', title: 't', lines: ['a'], links: [{ ref: 'e1', text: 'x', href: 'h' }], controls: [], atEnd: false,
    })
  })
})
