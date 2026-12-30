import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ComputerCallFacts } from '../computer-driver.js'
import { createNativeDriverProvider, humanError, NATIVE_ACT_INTERRUPTED, NATIVE_HELPER_ENV, nativeHelperCandidates, NativeComputerDriver, nativeStateOf, type NativeProbe } from '../computer-native-driver.js'
import { NATIVE_PROTOCOL_VERSION, NativeHelperError, NativeLink, type NativeChild } from '../computer-native-link.js'

type ChildExit = Awaited<NativeChild['exited']>

/** 一只假小程序:按方法名查表回答;answer 返回 null 表示不回(模拟卡住),'exit' 表示当场退出。 */
class FakeHelper implements NativeChild {
  readonly id = 1
  readonly pid = 4242
  readonly lines: string[] = []
  readonly exited: Promise<ChildExit>
  killed = false
  private listeners = new Set<(line: string) => void>()
  private finish!: (exit: ChildExit) => void

  constructor(private readonly answer: (method: string, params: Record<string, unknown>) => unknown) {
    this.exited = new Promise((resolve) => { this.finish = resolve })
  }

  write(text: string): void {
    this.lines.push(text)
    const request = JSON.parse(text) as { id: number; method: string; params: Record<string, unknown> }
    const reply = this.answer(request.method, request.params)
    if (reply === null) return
    if (reply === 'exit') { queueMicrotask(() => this.finish({ code: 1, signal: null })); return }
    const line = reply instanceof NativeHelperError ? { id: request.id, error: { code: reply.code, message: reply.message } } : { id: request.id, result: reply }
    queueMicrotask(() => { for (const listener of this.listeners) listener(JSON.stringify(line)) })
  }

  onLine(listener: (line: string) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  kill(): void {
    this.killed = true
    this.finish({ code: null, signal: 'SIGTERM' })
  }
}

/** 手拨的时钟:timers 里的回调由测试自己触发。 */
function manualClock() {
  const timers = new Map<number, { readonly ms: number; readonly run: () => void }>()
  let next = 1
  return {
    clock: { now: () => 0, setTimeout: (run: () => void, ms: number) => { const id = next++; timers.set(id, { ms, run }); return () => { timers.delete(id) } } },
    fire(ms: number) { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.run() } },
    pending: () => [...timers.values()].map((timer) => timer.ms),
  }
}

const log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child: () => log }
const signal = (): AbortSignal => new AbortController().signal
const call = (app: string): ComputerCallFacts => ({ sessionId: 's1', app, approved: true, signal: signal() })
const HELLO = { protocol: NATIVE_PROTOCOL_VERSION, macos: '15.2.0', skyLight: { postToPid: true, postEventRecord: true, delivery: 'skylight' }, actions: true, accessibility: true, screenRecording: true, grantee: 'onething' }

function linkWith(answer: (method: string, params: Record<string, unknown>) => unknown) {
  const helpers: FakeHelper[] = []
  const time = manualClock()
  const link = new NativeLink({ spawn: () => { const helper = new FakeHelper(answer); helpers.push(helper); return helper }, clock: time.clock as never, log: log as never, idleMs: 60_000, callTimeoutMs: 15_000 })
  return { link, helpers, time }
}

describe('NativeLink:和 onething-computer 一行一个 JSON', () => {
  it('懒起、按 id 对号;空闲到点才关,关了下次再起', async () => {
    const { link, helpers, time } = linkWith((method) => ({ method }))
    expect(helpers).toHaveLength(0)
    expect(await link.call('apps', {}, signal())).toEqual({ method: 'apps' })
    expect(await link.call('permissions', {}, signal())).toEqual({ method: 'permissions' })
    expect(helpers).toHaveLength(1)
    expect(helpers[0]!.lines.map((line) => JSON.parse(line).id)).toEqual([1, 2])
    expect(time.pending()).toEqual([60_000])
    time.fire(60_000)
    expect(helpers[0]!.killed).toBe(true)
    await link.call('apps', {}, signal())
    expect(helpers).toHaveLength(2)
  })

  it('小程序答的错带着 code;卡住 15 秒就杀掉,这一次答超时', async () => {
    const { link, helpers, time } = linkWith((method) => (method === 'look' ? null : new NativeHelperError('no_window', '没有窗口')))
    await expect(link.call('windows', {}, signal())).rejects.toMatchObject({ code: 'no_window' })
    const stuck = link.call('look', {}, signal())
    await Promise.resolve()
    time.fire(15_000)
    await expect(stuck).rejects.toMatchObject({ code: 'timeout' })
    expect(helpers[0]!.killed).toBe(true)
  })

  it('请求半路小程序退了:可重试的自动重来一次,不可重试的答 helper_exited', async () => {
    let crashes = 1
    const { link, helpers } = linkWith((method) => (method === 'apps' && crashes-- > 0 ? 'exit' : { ok: true }))
    expect(await link.call('apps', {}, signal(), { retry: true })).toEqual({ ok: true })
    expect(helpers).toHaveLength(2)
    crashes = 1
    await expect(link.call('apps', {}, signal())).rejects.toMatchObject({ code: 'helper_exited' })
  })

  it('中止的调用当场拒;close 收掉进程', async () => {
    const { link, helpers } = linkWith(() => null)
    const controller = new AbortController()
    const waiting = link.call('look', {}, controller.signal)
    controller.abort(new Error('用户停了'))
    await expect(waiting).rejects.toThrow('用户停了')
    await link.close()
    expect(helpers[0]!.killed).toBe(true)
  })
})

describe('onething 自带驱动', () => {
  const probe = (extra: Partial<NativeProbe> = {}): NativeProbe => ({ platform: 'darwin', darwinMajor: 24, candidates: ['/a/onething-computer', '/b/onething-computer'], exists: (file) => Promise.resolve(file === '/b/onething-computer'), ...extra })

  it('检测:只在 macOS 14 起可用,找第一只存在的小程序;优先级 50', async () => {
    const provider = createNativeDriverProvider(() => probe())
    expect(provider.priority).toBe(50)
    expect(await provider.detect()).toEqual({ available: true, reason: null })
    expect((await createNativeDriverProvider(() => probe({ platform: 'linux' })).detect()).available).toBe(false)
    expect((await createNativeDriverProvider(() => probe({ darwinMajor: 22 })).detect()).reason).toContain('macOS 14')
    expect((await createNativeDriverProvider(() => probe({ exists: () => Promise.resolve(false) })).detect()).reason).toContain('没带')
  })

  it('小程序的位置:环境变量优先;否则自己旁边,再是源码旁边 swift build 的产物', () => {
    const here = pathToFileURL(path.join('/repo', 'dist-electron', 'backend-next.cjs')).href
    expect(nativeHelperCandidates(here, {})).toEqual([path.join('/repo', 'dist-electron', 'onething-computer'), path.join('/repo', 'dist-electron', 'native', '.build', 'release', 'onething-computer')])
    expect(nativeHelperCandidates(here, { [NATIVE_HELPER_ENV]: '/tmp/x/onething-computer' })).toEqual(['/tmp/x/onething-computer'])
  })

  it('look:先 hello 对协议,元素带屏幕点的框,截图带一像素几个点与原点', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64')
    const { link, helpers } = linkWith((method, params) => {
      if (method === 'hello') return HELLO
      if (method === 'look') return {
        app: { name: params.app },
        elements: [
          { index: 1, role: 'AXWindow', label: '备忘录', secure: false, depth: 0, frame: { x: 100, y: 50, width: 800, height: 600 } },
          { index: 2, role: 'AXTextField', subrole: 'AXSecureTextField', label: '密码', secure: true, depth: 1 },
        ],
        truncated: 0,
        screenshot: { data: jpeg, mime: 'image/jpeg', width: 400, height: 300, pointsPerPixel: 2, origin: { x: 100, y: 50 } },
      }
      return {}
    })
    const driver = new NativeComputerDriver({ link, log: log as never })
    const state = await driver.look(call('Notes'), { screenshot: true, maxLongEdge: 1568 })
    expect(helpers[0]!.lines.map((line) => JSON.parse(line).method)).toEqual(['hello', 'look'])
    expect(JSON.parse(helpers[0]!.lines[1]!).params).toEqual({ app: 'Notes', screenshot: true, maxLongEdge: 1568 })
    expect(state.elements).toEqual([
      { index: 1, role: 'AXWindow', label: '备忘录', secure: false, depth: 0, frame: { x: 100, y: 50, width: 800, height: 600 } },
      { index: 2, role: 'AXTextField', label: '密码', secure: true, depth: 1 },
    ])
    expect(state.screenshot).toMatchObject({ mime: 'image/jpeg', width: 400, height: 300, pointsPerPixel: 2, origin: { x: 100, y: 50 } })
    expect([...state.screenshot!.bytes]).toEqual([0xff, 0xd8, 0xff, 0xe0])
    await driver.look(call('Notes'), { screenshot: false, maxLongEdge: 1568 })
    expect(helpers[0]!.lines.filter((line) => JSON.parse(line).method === 'hello')).toHaveLength(1)
  })

  it('实时画面的一帧:只截这个会话最近看过的那扇窗口,不读树;截不到答 null', async () => {
    const jpeg = Buffer.from([1, 2, 3]).toString('base64')
    const { link, helpers } = linkWith((method, params) => {
      if (method === 'hello') return HELLO
      if (method === 'look') return { app: { name: params.app }, window: { id: 77 }, elements: [], truncated: 0, snapshot: 3 }
      if (method === 'frame') return params.app === 'Gone' ? {} : { window: { id: params.window ?? 1 }, screenshot: { data: jpeg, mime: 'image/jpeg', width: 480, height: 300, pointsPerPixel: 2, origin: { x: 10, y: 20 } } }
      return {}
    })
    const driver = new NativeComputerDriver({ link, log: log as never })
    await driver.look(call('Notes'), { screenshot: false, maxLongEdge: 1568 })
    const shot = await driver.frame(call('Notes'), { maxLongEdge: 960 })
    expect(JSON.parse(helpers[0]!.lines.at(-1)!).params).toEqual({ app: 'Notes', maxLongEdge: 960, window: 77 })
    expect(shot).toMatchObject({ width: 480, height: 300, pointsPerPixel: 2, origin: { x: 10, y: 20 } })
    expect([...shot!.bytes]).toEqual([1, 2, 3])
    expect(await driver.frame(call('Gone'), { maxLongEdge: 960 })).toBeNull()
    expect(JSON.parse(helpers[0]!.lines.at(-1)!).params).toEqual({ app: 'Gone', maxLongEdge: 960 })
  })

  it('协议版本对不上就不用(第一期的小程序答 1,挡在门外)', async () => {
    const { link } = linkWith((method) => (method === 'hello' ? { ...HELLO, protocol: 1 } : {}))
    const driver = new NativeComputerDriver({ link, log: log as never })
    await expect(driver.listApps(call(''))).rejects.toThrow('协议版本')
    expect(driver.canAct).toBe(true)
  })

  it('动作带着这个会话最近一次看到的快照与窗口;答回来的核对结果进状态,新快照接着用', async () => {
    let snapshot = 10
    const { link, helpers } = linkWith((method, params) => {
      if (method === 'hello') return HELLO
      if (method === 'look') return { elements: [{ index: 1, role: 'AXButton', label: '按一下', secure: false, depth: 0 }], truncated: 0, snapshot: snapshot++, window: { id: 77 } }
      if (method === 'act') return { elements: [{ index: 1, role: 'AXButton', label: '按一下', secure: false, depth: 0 }], truncated: 0, snapshot: snapshot++, window: { id: 77 }, effect: { kind: params.snapshot === 10 ? 'changed' : 'unchanged', note: params.snapshot === 10 ? null : '界面看起来没变' }, method: 'ax', delivery: null }
      return {}
    })
    const driver = new NativeComputerDriver({ link, log: log as never })
    const options = { screenshot: false, maxLongEdge: 1568 }
    await driver.look(call('Notes'), options)
    await driver.look({ ...call('Notes'), sessionId: 's2' }, options)
    const first = await driver.act(call('Notes'), { kind: 'click', target: { element: 1 }, button: 'left', count: 1 }, options)
    expect(first?.effect).toEqual({ kind: 'changed', note: null })
    const sent = helpers[0]!.lines.map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> }).filter((line) => line.method === 'act')
    expect(sent[0]!.params).toEqual({ app: 'Notes', action: { kind: 'click', target: { element: 1 }, button: 'left', count: 1 }, screenshot: false, maxLongEdge: 1568, snapshot: 10, window: 77 })
    const second = await driver.act(call('Notes'), { kind: 'key', keys: 'cmd+s' }, options)
    expect(second?.effect).toEqual({ kind: 'unchanged', note: '界面看起来没变' })
    const again = helpers[0]!.lines.map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> }).filter((line) => line.method === 'act')
    expect(again[1]!.params.snapshot).toBe(12)
  })

  it('动作做到一半小程序退了:不重来,让模型先看一眼', async () => {
    const { link, helpers } = linkWith((method) => (method === 'hello' ? HELLO : method === 'act' ? 'exit' : {}))
    const driver = new NativeComputerDriver({ link, log: log as never })
    await expect(driver.act(call('Notes'), { kind: 'type', text: 'hi' }, { screenshot: false, maxLongEdge: 1568 })).rejects.toThrow(NATIVE_ACT_INTERRUPTED)
    expect(helpers.flatMap((helper) => helper.lines.map((line) => JSON.parse(line).method)).filter((method) => method === 'act')).toHaveLength(1)
  })

  it('权限:读与请求各走自己的方法,记在小程序查出的那只 app 名下', async () => {
    const { link, helpers } = linkWith((method) => (method === 'hello' ? HELLO : method === 'permissions' ? { accessibility: false, screenRecording: false, grantee: 'Terminal', delivery: 'public' } : { accessibility: true, screenRecording: false, grantee: 'Terminal' }))
    const driver = new NativeComputerDriver({ link, log: log as never })
    expect(await driver.permissions(signal())).toEqual({ grantee: 'Terminal', accessibility: false, screenRecording: false, background: 'public' })
    expect(await driver.requestPermissions(signal())).toEqual({ grantee: 'Terminal', accessibility: true, screenRecording: false })
    expect(helpers[0]!.lines.map((line) => JSON.parse(line).method)).toEqual(['hello', 'permissions', 'request_permissions'])
  })

  it('动作之后读不到界面时写进说明;认不出的核对结果不要', () => {
    const state = nativeStateOf({ elements: [], afterError: { code: 'no_ax_window', message: '无障碍接口里找不到这扇窗口' }, effect: { kind: 'maybe' } })
    expect(state.text).toContain('动作之后读不到界面')
    expect(state.effect).toBeUndefined()
    expect(nativeStateOf({ elements: [], effect: { kind: 'unverifiable', note: '看不出' } }).effect).toEqual({ kind: 'unverifiable', note: '看不出' })
  })

  it('树被截断、长列表滚出可见区时告诉模型;选中的行带上;截图带着挡住它的那几块', () => {
    const state = nativeStateOf({
      elements: [{ index: 1, role: 'AXRow', label: '张三', secure: false, depth: 2, selected: true }, { index: 2, role: 'AXRow', label: '李四', secure: false, depth: 2 }],
      truncated: 12,
      offscreen: 30,
      screenshot: { data: Buffer.from([1]).toString('base64'), width: 10, height: 10, pointsPerPixel: 1, origin: { x: 0, y: 0 }, covers: [{ x: 1, y: 2, width: 3, height: 4 }, { x: 'bad' }] },
    })
    expect(state.elements[0]?.selected).toBe(true)
    expect(state.elements[1]?.selected).toBeUndefined()
    expect(state.notice).toContain('12 个元素没列出')
    expect(state.notice).toContain('30 个元素滚出了窗口')
    expect(state.screenshot?.covers).toEqual([{ x: 1, y: 2, width: 3, height: 4 }])
    expect(nativeStateOf({ elements: [{ index: 1, role: 'AXButton', label: 'x', secure: false, depth: 0 }], truncated: 0 }).notice).toBeUndefined()
  })

  it('没有元素时给一句说明;截图没拿到写进说明', () => {
    const problems: string[] = []
    const state = nativeStateOf({ elements: [], screenshotError: { code: 'no_screen_recording', message: '还没有屏幕录制权限' } }, (problem) => problems.push(problem))
    expect(state.elements).toEqual([])
    expect(state.text).toContain('没有交出无障碍信息')
    expect(state.text).toContain('还没有屏幕录制权限')
    expect(state.screenshot).toBeUndefined()
    expect(problems).toEqual(['还没有屏幕录制权限'])
  })

  it('错误码说人话:没权限指去设置页,没运行请用户打开', () => {
    expect(humanError(new NativeHelperError('no_accessibility', 'x'), 'Notes').message).toContain('设置 → 电脑操控')
    expect(humanError(new NativeHelperError('app_not_running', 'x'), 'Notes').message).toBe('Notes 没在运行;请用户先打开它')
    expect(humanError(new NativeHelperError('weird', '怪事'), 'Notes').message).toContain('怪事')
    expect(humanError(new NativeHelperError('stale_snapshot', '太久了'), 'Notes').message).toContain('重新 look')
    expect(humanError(new NativeHelperError('secure_input', 'x'), 'Notes').message).toContain('安全输入')
    expect(humanError(new NativeHelperError('screen_locked', 'x'), 'Notes').message).toContain('锁屏')
    expect(humanError(new NativeHelperError('outside_window', '坐标 (1, 2) 不在这扇窗口里'), 'Notes').message).toBe('坐标 (1, 2) 不在 Notes 的窗口里;坐标按最近一次截图的像素算')
    const plain = new Error('别的')
    expect(humanError(plain, 'Notes')).toBe(plain)
  })
})
