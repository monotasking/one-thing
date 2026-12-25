import { describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { ToolDeniedError, type ToolQuestion } from '@onething/backend-next/extension'
import { appRuleOf, appVerdictOf } from '../computer-apps.js'
import { parse } from '../computer-command.js'
import { CodexComputerDriver, mentionsApp, parseApps, xdotoolKeys } from '../computer-codex-driver.js'
import type { ComputerAction, ComputerAppState, ComputerDriver, ComputerElement } from '../computer-driver.js'
import { ElementMemory, elementsFromText, renderElements } from '../computer-elements.js'
import { ComputerGrants } from '../computer-grants.js'
import { ComputerBusyError, ComputerLease } from '../computer-lease.js'
import { COMPUTER_CONSEQUENTIAL_EFFECT, COMPUTER_VIEW_EFFECT, ComputerOperator, ComputerRefusedError, type ComputerCaller } from '../computer-operator.js'
import { judgeSensitive } from '../computer-sensitive.js'
import { computerSettingsSchema, type ComputerSettings } from '../computer-settings.js'

const el = (index: number, label: string, extra: Partial<ComputerElement> = {}): ComputerElement => ({ index, role: 'AXButton', label, secure: false, depth: 0, ...extra })

describe('分级表', () => {
  it('onething 自己、钥匙串永不操控;系统设置默认拒、放开后可用;浏览器只许看;终端不许打字', () => {
    expect(appVerdictOf(appRuleOf('1Password'), false).kind).toBe('refused')
    expect(appVerdictOf(appRuleOf('com.apple.keychainaccess'), false).kind).toBe('refused')
    expect(appVerdictOf(appRuleOf('系统设置'), false).kind).toBe('refused')
    expect(appVerdictOf(appRuleOf('系统设置'), true).kind).toBe('usable')
    expect(appVerdictOf(appRuleOf('Safari'), false).kind).toBe('view-only')
    expect(appVerdictOf(appRuleOf('Terminal'), false).kind).toBe('no-typing')
    expect(appVerdictOf(appRuleOf('Calculator'), false).kind).toBe('usable')
    expect(appRuleOf('微信').tags).toEqual(['messaging'])
  })
})

describe('敏感判定:只升不降', () => {
  const messaging = appRuleOf('Messages')
  const plain = appRuleOf('Calculator')
  it('通讯类 app 里回车、cmd+enter、带换行的输入算敏感;普通 app 里不算', () => {
    expect(judgeSensitive({ action: { kind: 'key', keys: 'return' }, rule: messaging, element: null, modelAsked: false }).sensitive).toBe(true)
    expect(judgeSensitive({ action: { kind: 'key', keys: 'cmd + enter' }, rule: messaging, element: null, modelAsked: false }).sensitive).toBe(true)
    expect(judgeSensitive({ action: { kind: 'type', text: '你好\n' }, rule: messaging, element: null, modelAsked: false }).sensitive).toBe(true)
    expect(judgeSensitive({ action: { kind: 'type', text: '你好' }, rule: messaging, element: null, modelAsked: false }).sensitive).toBe(false)
    expect(judgeSensitive({ action: { kind: 'key', keys: 'return' }, rule: plain, element: null, modelAsked: false }).sensitive).toBe(false)
  })
  it('按钮文字是发送、删除、Pay 算;通讯类 app 里没文字的按钮、按坐标点也算;模型能升不能降', () => {
    const click: ComputerAction = { kind: 'click', target: { element: 1 }, button: 'left', count: 1 }
    expect(judgeSensitive({ action: click, rule: plain, element: el(1, '删除'), modelAsked: false }).sensitive).toBe(true)
    expect(judgeSensitive({ action: click, rule: plain, element: el(1, 'Pay now'), modelAsked: false }).sensitive).toBe(true)
    expect(judgeSensitive({ action: click, rule: plain, element: el(1, 'Payload'), modelAsked: false }).sensitive).toBe(false)
    expect(judgeSensitive({ action: click, rule: messaging, element: el(1, ''), modelAsked: false }).sensitive).toBe(true)
    expect(judgeSensitive({ action: { kind: 'click', target: { x: 1, y: 2 }, button: 'left', count: 1 }, rule: messaging, element: null, modelAsked: false }).sensitive).toBe(true)
    expect(judgeSensitive({ action: click, rule: plain, element: el(1, '7'), modelAsked: true }).sensitive).toBe(true)
    expect(judgeSensitive({ action: click, rule: plain, element: el(1, '7'), modelAsked: false }).sensitive).toBe(false)
  })
})

describe('元素表', () => {
  it('渲染带序号、深度与密码框;超过上限写还有几个', () => {
    expect(renderElements([el(1, '确定'), el(2, '', { role: 'AXSecureTextField', secure: true, depth: 1 })])).toBe('[1] AXButton "确定"\n  [2] AXSecureTextField (密码框)')
    expect(renderElements([el(1, 'a'), el(2, 'b'), el(3, 'c')], 2)).toContain('…还有 1 个元素未列出')
  })
  it('从文字树认序号、角色、引号里的文字;认不出的行跳过', () => {
    expect(elementsFromText('Window "Calculator"\n  [12] AXButton "发送"\n    3 AXSecureTextField password\nnoise')).toEqual([
      { index: 12, role: 'AXButton', label: '发送', secure: false, depth: 1 },
      { index: 3, role: 'AXSecureTextField', label: 'password', secure: true, depth: 2 },
    ])
  })
  it('序号只对最近一次 look 有效', () => {
    const memory = new ElementMemory()
    expect(() => memory.element('s', 'A', 1)).toThrow(/先 look/)
    memory.remember('s', 'A', { elements: [el(1, 'x')] })
    expect(memory.element('s', 'a', 1).label).toBe('x')
    expect(() => memory.element('s', 'A', 2)).toThrow(/重新 look/)
  })
})

describe('租约锁', () => {
  it('一次一个会话;那一轮结束还、空闲 60 秒还', () => {
    const clock = createManualClock(0)
    const changes: string[] = []
    const lease = new ComputerLease(clock, () => { changes.push(lease.current()?.sessionId ?? '-') })
    lease.take('a', 'Calculator')
    expect(() => { lease.take('b', 'Notes') }).toThrow(ComputerBusyError)
    lease.release('a')
    lease.take('b', 'Notes')
    clock.advance(60_000)
    expect(lease.current()).toBeNull()
    expect(changes).toEqual(['a', '-', 'b', '-'])
  })
})

describe('命令参数', () => {
  it('子命令、app、序号、坐标、开关、标准输入', () => {
    expect(parse(['click', 'Calculator', '12', '--double'], '')).toMatchObject({ verb: 'click', app: 'Calculator', positional: ['12'] })
    expect(parse(['type', 'Notes', '-'], '两行\n文字')).toMatchObject({ positional: ['两行\n文字'] })
    expect(parse(['click', 'A', '--x', '10', '--y', '20'], '').numbers.get('--x')).toBe(10)
    expect(() => parse(['look'], '')).toThrow(/app 的名字/)
    expect(() => parse(['fly', 'A'], '')).toThrow(/不认识的子命令/)
    expect(() => parse(['click', 'A', '--bogus'], '')).toThrow(/不认识的选项/)
  })
})

class FakeDriver implements ComputerDriver {
  readonly acted: Array<{ app: string; action: ComputerAction; approved: boolean }> = []
  constructor(public state: ComputerAppState) {}
  listApps() { return Promise.resolve([{ name: 'Calculator', bundleId: 'com.apple.calculator', running: true }]) }
  look() { return Promise.resolve(this.state) }
  act(call: { app: string; approved: boolean }, action: ComputerAction) { this.acted.push({ app: call.app, action, approved: call.approved }); return Promise.resolve(null) }
  close() { return Promise.resolve() }
}

function setup(state: ComputerAppState, settingsPatch: Partial<ComputerSettings> = {}) {
  let settings: ComputerSettings = { ...computerSettingsSchema.parse({}), ...settingsPatch }
  const driver = new FakeDriver(state)
  const clock = createManualClock(0)
  const grants = new ComputerGrants({ settings: () => settings, patch: (patch) => { settings = { ...settings, ...patch }; return Promise.resolve() } })
  const operator = new ComputerOperator({ driver: () => Promise.resolve(driver), settings: () => settings, grants, lease: new ComputerLease(clock, () => undefined), memory: new ElementMemory(), log: noopLogger, say: (key, values) => `${key}${values === undefined ? '' : ` ${JSON.stringify(values)}`}` })
  return { operator, driver, settings: () => settings }
}

function caller(answers: Array<'allow' | 'always' | 'deny'>, extra: Partial<ComputerCaller> = {}): ComputerCaller & { asked: ToolQuestion[] } {
  const asked: ToolQuestion[] = []
  return {
    sessionId: 's', signal: new AbortController().signal, remote: false, asked,
    ask: async (question) => {
      asked.push(question)
      const answer = answers.shift() ?? 'deny'
      if (answer === 'deny') throw new ToolDeniedError('user')
      if (answer === 'always') await question.always?.remember()
    },
    ...extra,
  }
}

describe('ComputerOperator', () => {
  const state: ComputerAppState = { elements: [el(1, '7'), el(2, 'Send'), el(3, '', { role: 'AXSecureTextField', secure: true }), el(4, '8'), el(5, '9')] }

  it('第一次看出卡,本会话再看不问;「以后不再问」写进设置;结果包成外部内容', async () => {
    const { operator, settings } = setup(state)
    const c = caller(['allow'])
    const first = await operator.look(c, 'Calculator', undefined)
    await operator.look(c, 'Calculator', undefined)
    expect(c.asked.map((q) => [q.kind, q.title, q.always?.label])).toEqual([[COMPUTER_VIEW_EFFECT, '让模型查看 Calculator', '以后不再问 Calculator']])
    expect(first.text).toContain('<untrusted-content source="app:Calculator">')
    expect(first.text).toContain('[2] AXButton "Send"')
    expect(first.screenshot).toBeNull()
    operator.settled('s')
    const other = caller(['always'], { sessionId: 't' })
    await operator.look(other, 'Notes', undefined)
    expect(settings().alwaysView).toEqual(['notes'])
  })

  it('按到「Send」:先过操作授权,再按敏感问一次,而且声明 YOLO 下也要问、不带 always;拒了驱动不动', async () => {
    const { operator, driver } = setup(state)
    const c = caller(['allow', 'allow', 'deny'])
    await operator.look(c, 'Calculator', undefined)
    await expect(operator.act(c, 'Calculator', { kind: 'click', target: { element: 2 }, button: 'left', count: 1 })).rejects.toBeInstanceOf(ToolDeniedError)
    const consequential = c.asked.at(-1)
    expect(consequential).toMatchObject({ kind: COMPUTER_CONSEQUENTIAL_EFFECT, waivable: false })
    expect(consequential?.always).toBeUndefined()
    expect(driver.acted).toEqual([])
  })

  it('密码框不输入;过期序号让重看;远程会话的卡没有「以后不再问」', async () => {
    const { operator } = setup(state)
    const c = caller(['allow', 'allow'])
    await operator.look(c, 'Calculator', undefined)
    await expect(operator.act(c, 'Calculator', { kind: 'set_value', element: 3, value: 'x' })).rejects.toThrow(/secure-field/)
    await expect(operator.act(c, 'Calculator', { kind: 'click', target: { element: 99 }, button: 'left', count: 1 })).rejects.toThrow(/stale-element/)
    operator.settled('s')
    const remote = caller(['allow'], { sessionId: 'w', remote: true })
    await operator.look(remote, 'Notes', undefined)
    expect(remote.asked[0]?.always).toBeUndefined()
  })

  it('分级表在出卡之前拦:浏览器里点击、终端里打字直接拒,不问', async () => {
    const { operator } = setup(state)
    const c = caller([])
    await expect(operator.act(c, 'Safari', { kind: 'click', target: { element: 1 }, button: 'left', count: 1 })).rejects.toBeInstanceOf(ComputerRefusedError)
    await expect(operator.act(c, 'Terminal', { kind: 'type', text: 'rm -rf ~' })).rejects.toBeInstanceOf(ComputerRefusedError)
    expect(c.asked).toEqual([])
  })

  it('坐标按截图像素换成屏幕点;元素稀时缺省带截图', async () => {
    const shot = { bytes: new Uint8Array([1]), mime: 'image/png', width: 100, height: 50, pointsPerPixel: 0.5, origin: { x: 10, y: 20 } }
    const { operator, driver } = setup({ elements: [el(1, 'a')], screenshot: shot })
    const c = caller(['allow', 'allow'])
    const looked = await operator.look(c, 'Paint', undefined)
    expect(looked.screenshot).toBe(shot)
    await operator.act(c, 'Paint', { kind: 'click', target: { x: 40, y: 10 }, button: 'left', count: 1 })
    expect(driver.acted[0]).toEqual({ app: 'Paint', action: { kind: 'click', target: { x: 30, y: 25 }, button: 'left', count: 1 }, approved: true })
  })
})

describe('Codex 驱动', () => {
  it('cmd+s 换成 xdotool 的 super+s;原话里认 app 名;list_apps 的文字认名字与 bundle id', () => {
    expect(xdotoolKeys('cmd+shift+s')).toBe('super+shift+s')
    expect(xdotoolKeys('enter')).toBe('Return')
    expect(mentionsApp('Allow ChatGPT to use Calculator?', 'calculator', null)).toBe(true)
    expect(mentionsApp('Allow ChatGPT to use Mail?', 'com.apple.calculator', 'Calculator')).toBe(false)
    expect(parseApps('Calculator — com.apple.calculator (running)\nNotes — com.apple.Notes')).toEqual([
      { name: 'Calculator', bundleId: 'com.apple.calculator', running: true },
      { name: 'Notes', bundleId: 'com.apple.Notes', running: false },
    ])
  })

  it('代答:没获准、app 对不上、带字段的表单一律 decline;获准且名字对得上才 accept;参数名照它的参数表找', async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = []
    const elicit: { answer: ((p: Parameters<CodexComputerDriver['answer']>[0]) => Promise<unknown>) | null } = { answer: null }
    const answers: unknown[] = []
    const driver = new CodexComputerDriver({
      clock: createManualClock(0), log: noopLogger,
      open: (options) => {
        elicit.answer = options.onElicit
        const schema = (props: string[]) => ({ type: 'object' as const, properties: Object.fromEntries(props.map((p) => [p, { type: 'string' }])) })
        return Promise.resolve({
          tools: [{ name: 'get_app_state', inputSchema: schema(['app']) }, { name: 'click', inputSchema: schema(['app', 'element_index', 'x', 'y']) }],
          call: async (name, args) => {
            calls.push({ name, args })
            answers.push(await options.onElicit({ message: 'Allow ChatGPT to use Calculator?', requestedSchema: { type: 'object', properties: {} } }))
            return { content: [{ type: 'text', text: '[1] AXButton "7"' }] }
          },
          close: () => Promise.resolve(),
          onClose: () => undefined,
        })
      },
    })
    const signal = new AbortController().signal
    await driver.look({ sessionId: 's', app: 'Calculator', approved: true, signal }, { screenshot: true, maxLongEdge: 1568 })
    await driver.look({ sessionId: 's', app: 'Mail', approved: true, signal }, { screenshot: true, maxLongEdge: 1568 })
    await driver.act({ sessionId: 's', app: 'Calculator', approved: false, signal }, { kind: 'click', target: { element: 1 }, button: 'left', count: 1 }, { screenshot: true, maxLongEdge: 1568 })
    expect(answers).toEqual([{ action: 'accept', content: {} }, { action: 'decline' }, { action: 'decline' }])
    expect(calls.map((c) => c.args)).toEqual([{ app: 'Calculator' }, { app: 'Mail' }, { app: 'Calculator', element_index: 1 }])
    expect(await elicit.answer?.({ message: 'x', requestedSchema: { type: 'object', properties: { a: { type: 'string' } } } })).toEqual({ action: 'decline' })
    await expect(driver.act({ sessionId: 's', app: 'Calculator', approved: true, signal }, { kind: 'type', text: 'x' }, { screenshot: true, maxLongEdge: 1568 })).rejects.toThrow(/没有 type_text/)
    await driver.close()
  })
})
