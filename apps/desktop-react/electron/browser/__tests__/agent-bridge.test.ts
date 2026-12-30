import { describe, expect, it } from 'vitest'
import { AGENT_USER_QUIET_MS, AgentBrowserBridge, type AgentTabFacts, type AgentTabOps, type BrowserRequest } from '../agent-bridge.js'
import { inspectedFrom, pageFrom } from '../agent-page.js'
import { chordOf } from '../agent-keys.js'

const PAGE = { url: 'https://example.com/', title: 'Example', lines: ['你好'], links: [], controls: [], atEnd: true }

/** 页内脚本按开头的特征认:替身按它答,不真跑脚本(真跑在 agent-page-scripts.test.ts)。 */
type ScriptAnswer = (code: string) => unknown

function rig(answer: ScriptAnswer = () => PAGE) {
  const tabs = new Map<string, AgentTabFacts>([
    ['mine', { id: 'mine', url: 'https://mail.example.com/', title: '我的邮箱', loading: false, profile: 'default' }],
  ])
  const calls: string[] = []
  const touched = new Map<string, number>()
  let now = 100_000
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
    evaluate: (_id, code) => Promise.resolve({ ok: true, value: answer(code) }),
    capture: () => Promise.resolve('data:image/png;base64,AAAA'),
    click: (id, x, y) => { calls.push(`click ${id} ${x},${y}`) },
    insertText: (id, text) => { calls.push(`insert ${id} ${text}`); return Promise.resolve() },
    key: (id, chord) => { calls.push(`key ${id} ${[...chord.modifiers, chord.keyCode].join('+')}${chord.char === null ? '' : ` char=${JSON.stringify(chord.char)}`}`) },
    lastUserInputAt: (id) => touched.get(id),
  }
  const bridge = new AgentBrowserBridge({
    link: { call: () => Promise.resolve({}), stream: async function* () { /* 不连 */ } },
    ops,
    clientId: 'c1',
    log: { info: () => undefined, warn: () => undefined },
    sleep: () => Promise.resolve(),
    now: () => now,
  })
  const request = (patch: Partial<BrowserRequest>): BrowserRequest => ({
    requestId: 'r1', clientId: 'c1', sessionId: 's1', op: 'tabs', tabId: null, url: null, direction: null, ref: null, text: null, replace: null, submit: null, keys: null, ...patch,
  })
  const agentTab = (): void => { tabs.set('a1', { id: 'a1', url: 'https://example.com/', title: 'Example', loading: false, profile: 'agent' }) }
  return { bridge, calls, tabs, request, touched, agentTab, setNow: (value: number) => { now = value } }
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

describe('agent 浏览器第二期:点击、输入、选择、按键', () => {
  const ELEMENT = { ref: 'e2', tag: 'button', role: 'button', name: '发布', inputType: '', href: null, editable: false, secret: false, submits: false, inForm: false, pressed: null, disabled: false, options: [], paymentPage: false }

  it('inspect 交回元素事实;按编号找不到答 stale-ref;用户自己的标签页碰不到', async () => {
    const { bridge, request, agentTab } = rig((code) => (code.includes('"e2"') ? { element: ELEMENT, paymentPage: false } : { missing: true }))
    agentTab()
    const reply = await bridge.handle(request({ op: 'inspect', tabId: 'a1', ref: 'e2' }))
    expect(reply.element).toEqual(ELEMENT)
    await expect(bridge.handle(request({ op: 'inspect', tabId: 'a1', ref: 'e9' }))).rejects.toMatchObject({ problem: 'stale-ref' })
    await expect(bridge.handle(request({ op: 'inspect', tabId: 'mine', ref: 'e2' }))).rejects.toMatchObject({ problem: 'no-tab' })
  })

  it('click:量出中心点发真鼠标事件,探针说点到了就不走兜底,然后交回页面', async () => {
    const { bridge, request, agentTab, calls } = rig((code) => {
      if (code.includes('elementFromPoint')) return { x: 40, y: 12 }
      if (code.includes('__onethingClicked === true')) return true
      return PAGE
    })
    agentTab()
    const reply = await bridge.handle(request({ op: 'click', tabId: 'a1', ref: 'e2' }))
    expect(calls).toEqual(['click a1 40,12'])
    expect(reply.page).toEqual(PAGE)
  })

  it('click:真鼠标事件没落到元素上就退回页内 el.click()', async () => {
    const scripts: string[] = []
    const { bridge, request, agentTab } = rig((code) => {
      scripts.push(code)
      if (code.includes('elementFromPoint')) return { x: 1, y: 1 }
      if (code.includes('__onethingClicked === true')) return false
      if (code.includes('el.click()')) return { ok: true }
      return PAGE
    })
    agentTab()
    await bridge.handle(request({ op: 'click', tabId: 'a1', ref: 'e2' }))
    expect(scripts.some((code) => code.includes('el.click()'))).toBe(true)
  })

  it('click:被弹窗挡住答 covered,不发鼠标事件', async () => {
    const { bridge, request, agentTab, calls } = rig((code) => (code.includes('elementFromPoint') ? { covered: true } : PAGE))
    agentTab()
    await expect(bridge.handle(request({ op: 'click', tabId: 'a1', ref: 'e2' }))).rejects.toMatchObject({ problem: 'covered' })
    expect(calls).toEqual([])
  })

  it('用户 10 秒内在标签页里动过手:点击、输入、inspect 都答 user-active;读照常', async () => {
    const { bridge, request, agentTab, touched, setNow, calls } = rig((code) => (code.includes('elementFromPoint') ? { x: 1, y: 1 } : PAGE))
    agentTab()
    setNow(50_000)
    touched.set('a1', 50_000 - 1_000)
    await expect(bridge.handle(request({ op: 'click', tabId: 'a1', ref: 'e2' }))).rejects.toMatchObject({ problem: 'user-active' })
    await expect(bridge.handle(request({ op: 'inspect', tabId: 'a1', ref: 'e2' }))).rejects.toMatchObject({ problem: 'user-active' })
    expect((await bridge.handle(request({ op: 'read', tabId: 'a1' }))).page).toEqual(PAGE)
    setNow(50_000 - 1_000 + AGENT_USER_QUIET_MS + 1)
    await bridge.handle(request({ op: 'click', tabId: 'a1', ref: 'e2' }))
    expect(calls.filter((line) => line.startsWith('click'))).toHaveLength(1)
  })

  it('type:聚焦后 insertText,值变了就不兜底;submit 再按回车', async () => {
    let value = ''
    const { bridge, request, agentTab, calls } = rig((code) => {
      if (code.includes('el.focus();') && code.includes('unfocused')) return { value }
      if (code.includes('return { value:')) return { value: (value = '你好') }
      return PAGE
    })
    agentTab()
    await bridge.handle(request({ op: 'type', tabId: 'a1', ref: 'e3', text: '你好', replace: true, submit: true }))
    expect(calls).toEqual(['insert a1 你好', `key a1 Return char=${JSON.stringify('\r')}`])
  })

  it('type:insertText 没进去(值没变)就退回页内脚本写值', async () => {
    const scripts: string[] = []
    const { bridge, request, agentTab } = rig((code) => {
      scripts.push(code)
      if (code.includes('unfocused')) return { value: '' }
      if (code.includes('getOwnPropertyDescriptor')) return { ok: true }
      if (code.includes('return { value:')) return { value: '' }
      return PAGE
    })
    agentTab()
    await bridge.handle(request({ op: 'type', tabId: 'a1', ref: 'e3', text: '你好', replace: true, submit: false }))
    expect(scripts.some((code) => code.includes('getOwnPropertyDescriptor'))).toBe(true)
  })

  it('select:没有这个选项答 no-option', async () => {
    const { bridge, request, agentTab } = rig((code) => (code.includes('noOption') ? { noOption: true } : PAGE))
    agentTab()
    await expect(bridge.handle(request({ op: 'select', tabId: 'a1', ref: 'e4', text: '火星' }))).rejects.toMatchObject({ problem: 'no-option' })
  })

  it('key:认不出的组合答 bad-key;认得的发 keyDown / keyUp', async () => {
    const { bridge, request, agentTab, calls } = rig()
    agentTab()
    await expect(bridge.handle(request({ op: 'key', tabId: 'a1', keys: 'Hyper+Q' }))).rejects.toMatchObject({ problem: 'bad-key' })
    await bridge.handle(request({ op: 'key', tabId: 'a1', keys: 'Control+A' }))
    expect(calls).toEqual(['key a1 control+A'])
  })
})

describe('按键组合', () => {
  it('网页的键名换成 Electron 的 keyCode,能出字的键带 char', () => {
    expect(chordOf('Enter')).toEqual({ keyCode: 'Return', modifiers: [], char: '\r' })
    expect(chordOf('ArrowDown')).toEqual({ keyCode: 'Down', modifiers: [], char: null })
    expect(chordOf('Shift+Tab')).toEqual({ keyCode: 'Tab', modifiers: ['shift'], char: '\t' })
    expect(chordOf('Meta + Enter')).toEqual({ keyCode: 'Return', modifiers: ['meta'], char: null })
    expect(chordOf('cmd+a')).toEqual({ keyCode: 'A', modifiers: ['meta'], char: null })
    expect(chordOf('a')).toEqual({ keyCode: 'A', modifiers: [], char: 'a' })
    expect(chordOf('F5')).toEqual({ keyCode: 'F5', modifiers: [], char: null })
    expect(chordOf('Hyper+Q')).toBeNull()
    expect(chordOf('Bogus')).toBeNull()
    expect(chordOf('')).toBeNull()
  })
})

describe('页内脚本返回值的收形', () => {
  it('inspect 的返回值逐格收形', () => {
    expect(inspectedFrom(null)).toBeNull()
    expect(inspectedFrom({ missing: true })).toEqual({ missing: true })
    expect(inspectedFrom({ element: null, paymentPage: true })).toEqual({ missing: false, element: null, paymentPage: true })
    expect(inspectedFrom({ element: { ref: 'e1', tag: 'input', editable: 'yes', options: ['a', 2] } })).toMatchObject({
      missing: false, element: { ref: 'e1', tag: 'input', editable: false, options: ['a'], pressed: null, href: null },
    })
  })

  it('不是对象或没有 lines 就答 null,多余的格丢掉', () => {
    expect(pageFrom(null)).toBeNull()
    expect(pageFrom({ title: 'x' })).toBeNull()
    expect(pageFrom({ url: 'u', title: 't', lines: ['a', 1], links: [{ ref: 'e1', text: 'x', href: 'h', extra: 1 }], controls: 'bad', atEnd: 'yes' })).toEqual({
      url: 'u', title: 't', lines: ['a'], links: [{ ref: 'e1', text: 'x', href: 'h' }], controls: [], atEnd: false,
    })
  })
})
