import { describe, expect, it } from 'vitest'
import { AgentBrowserBridge, type AgentTabFacts, type AgentTabOps, type BrowserRequest } from '../agent-bridge.js'
import { inspectedFrom, pageFrom } from '../agent-page.js'
import { chordOf } from '../agent-keys.js'

const PAGE = { url: 'https://example.com/', title: 'Example', lines: ['你好'], links: [], controls: [], atEnd: true }

/** 页内脚本按开头的特征认:替身按它答,不真跑脚本(真跑在 agent-page-scripts.test.ts)。 */
type ScriptAnswer = (code: string) => unknown

function rig(answer: ScriptAnswer = () => PAGE) {
  const tabs = new Map<string, AgentTabFacts>([
    ['mine', { id: 'mine', url: 'https://mail.example.com/', title: '我的邮箱', loading: false, profile: 'default', active: true }],
  ])
  const calls: string[] = []
  const shown = new Set<string>()
  const visible = new Set<string>()
  const now = 100_000
  let seq = 0
  const ops: AgentTabOps = {
    list: () => [...tabs.values()],
    get: (id) => tabs.get(id),
    open: (url, sessionId) => {
      calls.push(`open-by ${sessionId}`)
      const tab = { id: `t${++seq}`, url, title: '', loading: false, profile: 'default', active: false }
      tabs.set(tab.id, tab)
      calls.push(`open ${url}`)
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
    wasShown: (id) => shown.has(id),
    visible: (id) => visible.has(id),
    reveal: (id, sessionId) => { calls.push(`reveal ${id} ${sessionId}`) },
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
  const agentTab = (): void => { tabs.set('a1', { id: 'a1', url: 'https://example.com/', title: 'Example', loading: false, profile: 'default', active: false }) }
  return { bridge, calls, tabs, request, agentTab, shown, visible, ops }
}

/** 换掉替身里的几口(evaluate 按脚本答整份结果,不只是 value)。 */
function rigWith(patch: { evaluate?: (code: string) => { ok: true; value: unknown } | { ok: false }; materialize?: (id: string) => void; upload?: AgentTabOps['upload']; edit?: AgentTabOps['edit'] }) {
  const made = rig()
  const { ops } = made
  if (patch.evaluate) { const evaluate = patch.evaluate; ops.evaluate = (_id, code) => Promise.resolve(evaluate(code)) }
  if (patch.materialize) { const materialize = patch.materialize; const before = ops.materialize; ops.materialize = (id) => { before(id); materialize(id) } }
  if (patch.upload) ops.upload = patch.upload
  if (patch.edit) ops.edit = patch.edit
  return made
}

describe('agent 浏览器的主进程应答方', () => {
  it('open 照用户新开标签的规矩开(不指定身份),开在前台,并交回页面', async () => {
    const { bridge, calls, request } = rig()
    const reply = await bridge.handle(request({ op: 'open', url: 'https://example.com/' }))
    expect(calls).toEqual(['open-by s1', 'open https://example.com/', 'activate t1', 'materialize t1'])
    expect(reply.tab).toMatchObject({ id: 't1', url: 'https://example.com/' })
    expect(reply.page).toEqual(PAGE)
  })

  it('tabs 列出用户看得到的每一格(不分身份),标出用户正在看的那格', async () => {
    const { bridge, request, tabs } = rig()
    tabs.set('old', { id: 'old', url: 'https://x.test/', title: '从前 agent 身份开的', loading: false, profile: 'agent', active: false })
    await bridge.handle(request({ op: 'open', url: 'https://example.com/' }))
    const reply = await bridge.handle(request({ op: 'tabs' }))
    expect(reply.tabs?.map((tab) => [tab.id, tab.active])).toEqual([['mine', true], ['old', false], ['t1', false]])
  })

  it('用户自己开的标签 agent 也读得到、操作得了;不存在的才答 no-tab', async () => {
    const { bridge, request } = rig()
    expect((await bridge.handle(request({ op: 'read', tabId: 'mine' }))).page).toEqual(PAGE)
    await expect(bridge.handle(request({ op: 'read', tabId: 'gone' }))).rejects.toMatchObject({ problem: 'no-tab' })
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

describe('一条会话里没人看过的 agent 标签最多 5 格(标签整理第二期 ③)', () => {
  it('一条会话里 agent 开着的格最多 5 格:第 6 格开之前关掉最早那一格用户此刻没在看的;别的会话开的不动', async () => {
    const { bridge, calls, tabs, request, shown, visible } = rig()
    for (let i = 1; i <= 5; i += 1) await bridge.handle(request({ op: 'open', url: `https://a.test/${i}` }))
    // 看过不再算豁免(2027-01-01:agent 开的网页一开就摆在眼前,每一格都看过)。
    shown.add('t1')
    visible.add('t2')
    await bridge.handle(request({ op: 'open', url: 'https://b.test/', sessionId: 's2' }))
    expect(calls.filter((call) => call.startsWith('close'))).toEqual([])
    await bridge.handle(request({ op: 'open', url: 'https://a.test/6' }))
    expect(calls.filter((call) => call.startsWith('close'))).toEqual(['close t1'])
    await bridge.handle(request({ op: 'open', url: 'https://a.test/7' }))
    // t2 用户正看着,跳过它关下一格。
    expect(calls.filter((call) => call.startsWith('close'))).toEqual(['close t1', 'close t3'])
    expect(tabs.has('t2')).toBe(true)
    expect(tabs.has('t6')).toBe(true)
    expect(tabs.has('t7')).toBe(true)
  })

  it('navigate / back / handoff 用上一格已经开着的网页时,告诉界面把它翻到眼前', async () => {
    const { bridge, calls, request, agentTab } = rig()
    agentTab()
    await bridge.handle(request({ op: 'navigate', tabId: 'a1', url: 'https://example.com/2' }))
    await bridge.handle(request({ op: 'back', tabId: 'a1' }))
    await bridge.handle(request({ op: 'handoff', tabId: 'a1' }))
    await bridge.handle(request({ op: 'read', tabId: 'a1' }))
    expect(calls.filter((call) => call.startsWith('reveal'))).toEqual(['reveal a1 s1', 'reveal a1 s1', 'reveal a1 s1'])
  })
})

describe('agent 浏览器第二期:点击、输入、选择、按键', () => {
  const ELEMENT = { ref: 'e2', tag: 'button', role: 'button', name: '发布', inputType: '', href: null, editable: false, secret: false, submits: false, inForm: false, pressed: null, disabled: false, options: [], paymentPage: false }

  it('inspect 交回元素事实;按编号找不到答 stale-ref;没有这格答 no-tab', async () => {
    const { bridge, request, agentTab } = rig((code) => (code.includes('"e2"') ? { element: ELEMENT, paymentPage: false } : { missing: true }))
    agentTab()
    const reply = await bridge.handle(request({ op: 'inspect', tabId: 'a1', ref: 'e2' }))
    expect(reply.element).toEqual(ELEMENT)
    await expect(bridge.handle(request({ op: 'inspect', tabId: 'a1', ref: 'e9' }))).rejects.toMatchObject({ problem: 'stale-ref' })
    await expect(bridge.handle(request({ op: 'inspect', tabId: 'gone', ref: 'e2' }))).rejects.toMatchObject({ problem: 'no-tab' })
  })

  it('click:量出中心点发真鼠标事件,探针说点到了就不走兜底,然后交回页面', async () => {
    const { bridge, request, agentTab, calls } = rig((code) => {
      if (code.includes('elementFromPoint')) return { x: 40, y: 12 }
      if (code.includes('agentStore.clicked === true')) return true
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
      if (code.includes('agentStore.clicked === true')) return false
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

  it('用户同时在标签页里动鼠标键盘,agent 照样点(不暂停)', async () => {
    const { bridge, request, calls } = rig((code) => {
      if (code.includes('elementFromPoint')) return { x: 3, y: 4 }
      if (code.includes('agentStore.clicked === true')) return true
      return PAGE
    })
    await bridge.handle(request({ op: 'click', tabId: 'mine', ref: 'e2' }))
    expect(calls).toEqual(['click mine 3,4'])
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

  it('type:insertText 没进去(值没变)就退回页内脚本写值,写完再核对一次', async () => {
    const scripts: string[] = []
    let written = ''
    const { bridge, request, agentTab } = rig((code) => {
      scripts.push(code)
      if (code.includes('unfocused')) return { value: '' }
      if (code.includes('getOwnPropertyDescriptor')) { written = '你好'; return { ok: true } }
      if (code.includes('return { value:')) return { value: written }
      return PAGE
    })
    agentTab()
    await bridge.handle(request({ op: 'type', tabId: 'a1', ref: 'e3', text: '你好', replace: true, submit: false }))
    expect(scripts.some((code) => code.includes('getOwnPropertyDescriptor'))).toBe(true)
  })

  it('type:兜底写完值还是没变,答 no-effect,不假报成功', async () => {
    const { bridge, request, agentTab } = rig((code) => {
      if (code.includes('unfocused')) return { value: '' }
      if (code.includes('getOwnPropertyDescriptor')) return { ok: true }
      if (code.includes('return { value:')) return { value: '' }
      return PAGE
    })
    agentTab()
    await expect(bridge.handle(request({ op: 'type', tabId: 'a1', ref: 'e3', text: '你好', replace: true, submit: false }))).rejects.toMatchObject({ problem: 'no-effect' })
  })

  it('type:替换成和原来一样的字,值没变也算生效', async () => {
    const { bridge, request, agentTab, calls } = rig((code) => {
      if (code.includes('unfocused') || code.includes('return { value:')) return { value: '你好' }
      return PAGE
    })
    agentTab()
    await bridge.handle(request({ op: 'type', tabId: 'a1', ref: 'e3', text: '你好', replace: true, submit: false }))
    expect(calls).toEqual(['insert a1 你好'])
  })

  it('inspect 时这一格还没建视图:先建出来、等加载完再看', async () => {
    let built = false
    const { bridge, request, agentTab, calls } = rigWith({
      evaluate: (code) => {
        if (!built) return { ok: false }
        return { ok: true, value: code.includes('element: {') ? { element: { ref: 'e3', tag: 'input' }, paymentPage: false } : PAGE }
      },
      materialize: () => { built = true },
    })
    agentTab()
    const reply = await bridge.handle(request({ op: 'inspect', tabId: 'a1', ref: 'e3' }))
    expect(calls).toContain('materialize a1')
    expect(reply.element).toMatchObject({ ref: 'e3' })
  })

  it('upload 交给桌面传文件,传完交回页面;没弹出选文件窗口答 no-chooser', async () => {
    const uploads: string[] = []
    let outcome: 'ok' | 'no-chooser' = 'ok'
    const { bridge, request, agentTab } = rigWith({
      upload: (tabId, ref, files) => { uploads.push(`${tabId} ${ref} ${files.join(',')}`); return Promise.resolve(outcome) },
    })
    agentTab()
    const reply = await bridge.handle(request({ op: 'upload', tabId: 'a1', ref: 'e7', files: ['/work/a.png', '/work/b.png'] }))
    expect(uploads).toEqual(['a1 e7 /work/a.png,/work/b.png'])
    expect(reply.page).toEqual(PAGE)
    outcome = 'no-chooser'
    await expect(bridge.handle(request({ op: 'upload', tabId: 'a1', ref: 'e7', files: ['/work/a.png'] }))).rejects.toMatchObject({ problem: 'no-chooser' })
    await expect(bridge.handle(request({ op: 'upload', tabId: 'a1', ref: 'e7', files: [] }))).rejects.toMatchObject({ problem: 'upload-failed' })
  })

  it('复制、粘贴、全选走浏览器自己的命令,不发合成按键', async () => {
    const edits: string[] = []
    const { bridge, request, agentTab, calls } = rigWith({ edit: (tabId, command) => { edits.push(`${tabId} ${command}`); return true } })
    agentTab()
    for (const keys of ['Meta+C', 'Meta+V', 'Control+A', 'Meta+Shift+Z', 'Meta+Enter']) await bridge.handle(request({ op: 'key', tabId: 'a1', keys }))
    expect(edits).toEqual(['a1 copy', 'a1 paste', 'a1 selectAll', 'a1 redo'])
    expect(calls).toEqual(['key a1 meta+Return'])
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
