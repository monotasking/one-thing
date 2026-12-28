import { release } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { ComputerAction, ComputerActOptions, ComputerAppInfo, ComputerAppState, ComputerCallFacts, ComputerDriver, ComputerDriverAvailability, ComputerDriverProvider, ComputerEffect, ComputerElement, ComputerFrame, ComputerLookOptions, ComputerPermissions, ComputerScreenshot, ComputerWindowInfo } from './computer-driver.js'
import { NATIVE_PROTOCOL_VERSION, NativeHelperError, NativeLink } from './computer-native-link.js'

export const NATIVE_DRIVER_ID = 'onething'

/** 小程序的文件名;桌面构建把它放在 backend-next.cjs 旁边(dist-electron 整个目录解包在 asar 外)。 */
export const NATIVE_HELPER_NAME = 'onething-computer'

/** 开发或测试时指一只别处编好的小程序。 */
export const NATIVE_HELPER_ENV = 'ONETHING_COMPUTER_HELPER'

/** macOS 14 的 Darwin 内核大版本是 23;按窗口截图的接口从 14 起才有。 */
export const NATIVE_MIN_DARWIN = 23

/**
 * 小程序在哪:环境变量指的那一只;否则先找「自己旁边」(打包后与开发时的 dist-electron 都是这里),
 * 再找源码旁边 `swift build` 的产物(直接从源码跑后端、跑测试时)。
 */
export function nativeHelperCandidates(moduleUrl: string = import.meta.url, env: Readonly<Record<string, string | undefined>> = process.env): readonly string[] {
  const fromEnv = env[NATIVE_HELPER_ENV]?.trim()
  if (fromEnv !== undefined && fromEnv !== '') return [path.resolve(fromEnv)]
  const here = path.dirname(fileURLToPath(moduleUrl))
  return [path.join(here, NATIVE_HELPER_NAME), path.join(here, 'native', '.build', 'release', NATIVE_HELPER_NAME)]
}

export interface NativeProbe {
  readonly platform: NodeJS.Platform
  /** Darwin 内核大版本(os.release() 的第一段);不是 macOS 时是 0。 */
  readonly darwinMajor: number
  readonly candidates: readonly string[]
  exists(file: string): Promise<boolean>
}

export const realNativeProbe = (api: Pick<ExtensionApi, 'files'>): NativeProbe => ({
  platform: process.platform,
  darwinMajor: process.platform === 'darwin' ? Number.parseInt(release().split('.')[0] ?? '0', 10) || 0 : 0,
  candidates: nativeHelperCandidates(),
  exists: async (file) => (await api.files.stat(file)) !== null,
})

/** 第一个存在的候选;都不在时为 null。 */
export async function locateNativeHelper(probe: NativeProbe): Promise<string | null> {
  for (const candidate of probe.candidates) if (await probe.exists(candidate)) return candidate
  return null
}

export function createNativeDriverProvider(probe: () => NativeProbe): ComputerDriverProvider {
  const located = { path: null as string | null }
  return {
    id: NATIVE_DRIVER_ID,
    name: 'onething 自带',
    priority: 50,
    async detect(): Promise<ComputerDriverAvailability> {
      const facts = probe()
      if (facts.platform !== 'darwin') return { available: false, reason: '只在 macOS 上用' }
      if (facts.darwinMajor < NATIVE_MIN_DARWIN) return { available: false, reason: '要 macOS 14 或更新' }
      located.path = await locateNativeHelper(facts)
      if (located.path === null) return { available: false, reason: '这个版本没带 onething 自带的驱动(开发时先跑一次桌面构建,或在 native 目录里 swift build)' }
      return { available: true, reason: null }
    },
    create(api: ExtensionApi): ComputerDriver {
      const helper = located.path ?? nativeHelperCandidates()[0] ?? NATIVE_HELPER_NAME
      const link = new NativeLink({ spawn: () => api.process.spawn(helper, []), clock: api.clock, log: api.log })
      return new NativeComputerDriver({ link, log: api.log })
    },
  }
}

export interface NativeDriverDeps {
  readonly link: Pick<NativeLink, 'call' | 'close'>
  readonly log: ExtensionApi['log']
}

/** 最近一次 look / act 交回的快照:动作按它的编号找元素,按它那扇窗口找坐标。 */
interface NativeSnapshot {
  readonly snapshot: number
  readonly window: number | null
}

/**
 * onething 自带的驱动:经 stdio 和 onething-computer 说话。看是无障碍树加按窗口截图;动是先无障碍动作(AXPress、填值、
 * 选字、往焦点写字),做不了再合成键鼠事件按进程投递(SkyLight 私有接口,没有就退回公开接口)。都不抬窗口、不换前台、
 * 不动真鼠标。两项系统权限记在 onething 名下(开发时是启动它的终端),小程序自己查出名字。
 *
 * 元素序号只对某一次 look 有效:小程序每次读完一扇窗口都存一份快照、答一个编号;这里按「会话 × app」记住最近那个编号,
 * 动作带着它发过去。两个会话先后看同一个 app,各自按各自那一次的序号操作,不会按错。
 */
export class NativeComputerDriver implements ComputerDriver {
  readonly canAct = true
  private hello: Promise<NativeHello> | null = null
  private readonly snapshots = new Map<string, NativeSnapshot>()

  constructor(private readonly deps: NativeDriverDeps) {}

  async listApps(call: ComputerCallFacts): Promise<readonly ComputerAppInfo[]> {
    const answer = await this.call('apps', {}, call.signal)
    return rowsOf(answer.apps).map((row) => ({ name: stringOf(row.name) ?? '?', bundleId: stringOf(row.bundleId), running: row.running === true }))
  }

  /** 小程序第四期起能在前台做一步;协议版本已经挡住了更旧的小程序。 */
  readonly canForeground = true

  async look(call: ComputerCallFacts, options: ComputerLookOptions): Promise<ComputerAppState> {
    const answer = await this.call('look', { app: call.app, screenshot: options.screenshot, maxLongEdge: options.maxLongEdge, ...(options.window === undefined ? {} : { window: options.window }) }, call.signal)
    this.rememberSnapshot(call, answer)
    return nativeStateOf(answer, (problem) => { this.deps.log.info('computer native screenshot skipped', { app: call.app, problem }) })
  }

  /** 在后台打开 app(不激活),等它开出窗口,答它的界面;已经开着、有窗口的直接看。等窗口那几秒在小程序里。 */
  async open(call: ComputerCallFacts, options: ComputerLookOptions): Promise<ComputerAppState> {
    const answer = await this.call('open', { app: call.app, screenshot: options.screenshot, maxLongEdge: options.maxLongEdge }, call.signal, false)
    this.rememberSnapshot(call, answer)
    return nativeStateOf(answer, (problem) => { this.deps.log.info('computer native screenshot skipped', { app: call.app, problem }) })
  }

  async windows(call: ComputerCallFacts): Promise<readonly ComputerWindowInfo[]> {
    const answer = await this.call('windows', { app: call.app }, call.signal)
    return rowsOf(answer.windows).flatMap((row) => {
      const frame = isObject(row.frame) ? frameOf(row.frame) : null
      if (typeof row.id !== 'number' || frame === null || frame === undefined) return []
      return [{ id: row.id, title: typeof row.title === 'string' ? row.title : '', frame, onScreen: row.onScreen === true }]
    })
  }

  /** 放大看一块:截的是这个会话最近看过的那扇窗口(和实时画面同一条规矩)。 */
  async zoom(call: ComputerCallFacts, region: ComputerFrame, options: { readonly maxLongEdge: number }): Promise<ComputerScreenshot> {
    const remembered = this.snapshots.get(snapshotKey(call))
    const params: Record<string, unknown> = { app: call.app, region, maxLongEdge: options.maxLongEdge }
    if (remembered?.window !== null && remembered?.window !== undefined) params.window = remembered.window
    const answer = await this.call('zoom', params, call.signal)
    const shot = isObject(answer.screenshot) ? screenshotOf(answer.screenshot) : null
    if (shot === null) throw new Error(`${call.app} 这一块截不出来`)
    return shot
  }

  /**
   * 动作不重试:小程序半路退了,这一步可能已经做了一半(点下去没松开、字打了几个),重来一次会做两遍。
   * 答回来的是动作之后的新界面,带核对结果。
   */
  async act(call: ComputerCallFacts, action: ComputerAction, options: ComputerActOptions): Promise<ComputerAppState | null> {
    const remembered = this.snapshots.get(snapshotKey(call))
    const params: Record<string, unknown> = { app: call.app, action, screenshot: options.screenshot, maxLongEdge: options.maxLongEdge, ...(options.foreground === true ? { foreground: true } : {}) }
    if (remembered !== undefined) {
      params.snapshot = remembered.snapshot
      if (remembered.window !== null) params.window = remembered.window
    }
    const answer = await this.call('act', params, call.signal, false)
    this.rememberSnapshot(call, answer)
    const state = nativeStateOf(answer, (problem) => { this.deps.log.info('computer native screenshot skipped', { app: call.app, problem }) })
    this.deps.log.info('computer native action', { app: call.app, action: action.kind, method: stringOf(answer.method), delivery: stringOf(answer.delivery), effect: state.effect?.kind ?? null })
    return state
  }

  /**
   * 实时画面的一帧:只截这个会话最近看过的那扇窗口(没看过就是这个 app 最上层那扇),不读树、不存快照、不和动作排队。
   * 截不到答 null(窗口没了、没屏幕录制权限),画面留在上一帧;小程序卡住、退出照常抛,由调的那一方决定歇一会儿。
   */
  async frame(call: ComputerCallFacts, options: { readonly maxLongEdge: number }): Promise<ComputerScreenshot | null> {
    const remembered = this.snapshots.get(snapshotKey(call))
    const params: Record<string, unknown> = { app: call.app, maxLongEdge: options.maxLongEdge }
    if (remembered?.window !== null && remembered?.window !== undefined) params.window = remembered.window
    const answer = await this.call('frame', params, call.signal, false)
    return isObject(answer.screenshot) ? screenshotOf(answer.screenshot) : null
  }

  async permissions(signal: AbortSignal): Promise<ComputerPermissions> {
    return permissionsOf(await this.call('permissions', {}, signal))
  }

  /** 让系统把 onething 加进两张授权列表并弹出它自己的授权框。只在用户按设置页的按钮时调。 */
  async requestPermissions(signal: AbortSignal): Promise<ComputerPermissions> {
    return permissionsOf(await this.call('request_permissions', {}, signal))
  }

  async close(): Promise<void> {
    this.hello = null
    this.snapshots.clear()
    await this.deps.link.close()
  }

  private rememberSnapshot(call: ComputerCallFacts, answer: Record<string, unknown>): void {
    if (typeof answer.snapshot !== 'number') return
    const window = isObject(answer.window) && typeof answer.window.id === 'number' ? answer.window.id : null
    this.snapshots.set(snapshotKey(call), { snapshot: answer.snapshot, window })
  }

  private async call(method: string, params: Record<string, unknown>, signal: AbortSignal, retry = true): Promise<Record<string, unknown>> {
    try {
      await this.greeted(signal)
      return await this.deps.link.call(method, params, signal, { retry })
    } catch (err) {
      if (method === 'act' && err instanceof NativeHelperError && err.code === 'helper_exited') throw new Error(NATIVE_ACT_INTERRUPTED)
      throw humanError(err, stringOf(params.app) ?? '')
    }
  }

  private greeted(signal: AbortSignal): Promise<NativeHello> {
    if (this.hello === null) {
      const hello = this.deps.link.call('hello', {}, signal, { retry: true }).then(helloOf)
      this.hello = hello
      hello.catch(() => { if (this.hello === hello) this.hello = null })
    }
    return this.hello
  }
}

/** Electron 的窗口被别的窗口整个盖住时结果里多的那一句:界面可能停在挡住之前。 */
export const NATIVE_ELECTRON_COVERED = '这是 Electron 做的 app,它的窗口此刻被别的窗口整个挡住了:界面信息与截图可能停在挡住之前。要最新的样子,隔一会儿再看(computer wait),或请用户把它露出来一下'

/** 动作做到一半小程序退了:不知道做没做,不重来,让模型先看一眼。 */
export const NATIVE_ACT_INTERRUPTED = '做这一步时电脑操控驱动意外退出了,这一步可能做了也可能没做;先 look 看一眼再决定要不要重做'

function snapshotKey(call: ComputerCallFacts): string {
  return `${call.sessionId}\u0000${call.app.toLowerCase()}`
}

export interface NativeHello {
  readonly protocol: number
  readonly macos: string
  readonly skyLight: { readonly postToPid: boolean; readonly postEventRecord: boolean }
  /** 小程序这一版能不能动手(第一期的小程序答 false,但协议版本已经挡住它了)。 */
  readonly actions: boolean
}

export function helloOf(answer: Record<string, unknown>): NativeHello {
  const protocol = typeof answer.protocol === 'number' ? answer.protocol : 0
  if (protocol !== NATIVE_PROTOCOL_VERSION) throw new NativeHelperError('protocol_mismatch', `onething 自带驱动的协议版本是 ${protocol},后端要 ${NATIVE_PROTOCOL_VERSION};请重新构建桌面`)
  const sky = isObject(answer.skyLight) ? answer.skyLight : {}
  return { protocol, macos: stringOf(answer.macos) ?? '', skyLight: { postToPid: sky.postToPid === true, postEventRecord: sky.postEventRecord === true }, actions: answer.actions === true }
}

export function permissionsOf(answer: Record<string, unknown>): ComputerPermissions {
  const flag = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)
  const background = answer.delivery === 'skylight' || answer.delivery === 'public' ? answer.delivery : null
  return { grantee: stringOf(answer.grantee) ?? 'onething', accessibility: flag(answer.accessibility), screenRecording: flag(answer.screenRecording), ...(background === null ? {} : { background }) }
}

/** look 的回答 → 扩展认的状态。元素的框是屏幕点;截图带「一像素几个点」与左上角原点,扩展按它把模型给的像素坐标换成屏幕点。 */
export function nativeStateOf(answer: Record<string, unknown>, onScreenshotProblem: (problem: string) => void = () => undefined): ComputerAppState {
  const elements: ComputerElement[] = rowsOf(answer.elements).map((row) => {
    const frame = isObject(row.frame) ? frameOf(row.frame) : null
    return {
      index: typeof row.index === 'number' ? row.index : 0,
      role: stringOf(row.role) ?? '',
      label: stringOf(row.label) ?? '',
      secure: row.secure === true || stringOf(row.role) === null,
      depth: typeof row.depth === 'number' ? row.depth : 0,
      ...(frame === null ? {} : { frame }),
      ...(row.selected === true ? { selected: true } : {}),
    }
  }).filter((element) => element.index > 0)
  const screenshot = isObject(answer.screenshot) ? screenshotOf(answer.screenshot) : null
  const problem = isObject(answer.screenshotError) ? stringOf(answer.screenshotError.message) : null
  if (problem !== null) onScreenshotProblem(problem)
  const truncated = typeof answer.truncated === 'number' ? answer.truncated : 0
  const offscreen = typeof answer.offscreen === 'number' ? answer.offscreen : 0
  const afterProblem = isObject(answer.afterError) ? stringOf(answer.afterError.message) : null
  const effect = isObject(answer.effect) ? effectOf(answer.effect) : null
  const covered = answer.electron === true && answer.covered === true
  const notes = [
    ...(afterProblem !== null ? [`(动作之后读不到界面:${afterProblem})`] : elements.length === 0 ? ['(这扇窗口没有交出无障碍信息)'] : []),
    ...(truncated > 0 ? [`(界面太大,还有 ${truncated} 个元素没列出)`] : []),
    ...(problem !== null && elements.length === 0 ? [`(截图没拿到:${problem})`] : []),
  ]
  return {
    elements,
    ...(elements.length === 0 ? { text: notes.join('\n') } : {}),
    ...(noticeOf({ covered, truncated: elements.length > 0 ? truncated : 0, offscreen: elements.length > 0 ? offscreen : 0 })),
    ...(screenshot === null ? {} : { screenshot }),
    ...(effect === null ? {} : { effect }),
  }
}

function effectOf(raw: Record<string, unknown>): ComputerEffect | null {
  const kind = raw.kind
  if (kind !== 'changed' && kind !== 'unchanged' && kind !== 'unverifiable') return null
  return { kind, note: stringOf(raw.note) }
}

function screenshotOf(raw: Record<string, unknown>): ComputerScreenshot | null {
  const data = stringOf(raw.data)
  const width = typeof raw.width === 'number' ? raw.width : 0
  const height = typeof raw.height === 'number' ? raw.height : 0
  if (data === null || width <= 0 || height <= 0) return null
  const origin = isObject(raw.origin) ? raw.origin : {}
  return {
    bytes: new Uint8Array(Buffer.from(data, 'base64')),
    mime: stringOf(raw.mime) ?? 'image/jpeg',
    width,
    height,
    pointsPerPixel: typeof raw.pointsPerPixel === 'number' && raw.pointsPerPixel > 0 ? raw.pointsPerPixel : 1,
    origin: { x: typeof origin.x === 'number' ? origin.x : 0, y: typeof origin.y === 'number' ? origin.y : 0 },
    covers: rowsOf(raw.covers).map(frameOf).filter((box): box is NonNullable<ReturnType<typeof frameOf>> => box !== null),
  }
}

/**
 * 元素表之外要模型知道的几句:Electron 被挡住、树太大被截断(先序读,截掉的是排在后面的,常常是右边的聊天区、输入框)、
 * 长列表里滚出可见区没读的行。以前截断只在「一个元素都没有」时才说,模型看到半张界面不知道后面还有。
 */
export function noticeOf(facts: { readonly covered: boolean; readonly truncated: number; readonly offscreen: number }): { notice?: string } {
  const lines = [
    ...(facts.covered ? [NATIVE_ELECTRON_COVERED] : []),
    ...(facts.truncated > 0 ? [nativeTruncatedNote(facts.truncated)] : []),
    ...(facts.offscreen > 0 ? [nativeOffscreenNote(facts.offscreen)] : []),
  ]
  return lines.length === 0 ? {} : { notice: lines.join('\n') }
}

export function nativeTruncatedNote(count: number): string {
  return `界面太大,读到上限后还有 ${count} 个元素没列出(排在后面的,常是窗口右边或下面的部分)。要的东西不在表里:带 --screenshot 再看一次按坐标操作,或 zoom 那一块`
}

export function nativeOffscreenNote(count: number): string {
  return `还有 ${count} 个元素滚出了窗口的可见区域,没列出;要找的那一项不在表里就先 scroll 再看`
}

function frameOf(raw: Record<string, unknown>): ComputerElement['frame'] | null {
  const { x, y, width, height } = raw
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') return null
  return { x, y, width, height }
}

/** 小程序的错误码 → 模型接得住、用户看得懂的一句话。 */
export function humanError(err: unknown, app: string): Error {
  if (!(err instanceof NativeHelperError)) return err instanceof Error ? err : new Error(String(err))
  const who = app === '' ? '这个 app' : app
  switch (err.code) {
    case 'no_accessibility': return new Error('onething 还没有「辅助功能」权限:请用户到 设置 → 电脑操控 按「请求授权」,再在系统设置里勾上 onething(开发时是启动它的终端)')
    case 'no_screen_recording': return new Error('onething 还没有「屏幕录制」权限:请用户到 设置 → 电脑操控 按「请求授权」,勾上之后重启 onething')
    case 'app_not_found': return new Error(`找不到 app「${who}」;先用 computer apps 看名字`)
    case 'app_not_running': return new Error(`${who} 没在运行;请用户先打开它`)
    case 'no_window':
    case 'no_ax_window': return new Error(`${who} 现在没有能操作的窗口(可能最小化了,或在别的桌面空间)`)
    case 'stale_snapshot':
    case 'stale_element': return new Error(`${who} 的界面和最近一次看到的不一样了(${err.message});请先重新 look,再按新的序号操作`)
    case 'not_settable': return new Error(`${who} 里这个元素${err.message.replace(/^这个元素/, '')};试试先点它,再用 type 输入`)
    case 'no_such_action':
    case 'unknown_key':
    case 'action_failed': return new Error(`${who}:${err.message}`)
    case 'no_frame': return new Error(`${who} 里这个元素没有位置,只能按坐标操作(先 look --screenshot,再用 --x --y)`)
    case 'outside_window': return new Error(`${err.message.replace('这扇窗口', ` ${who} 的窗口`)};坐标按最近一次截图的像素算`)
    case 'secure_input': return new Error('系统的「安全输入」开着(某个密码框有焦点,或终端开了「安全键盘输入」),这时不替用户打字或按键;请用户自己输入,或关掉安全输入后再试')
    case 'secure_field': return new Error(`${who} 里焦点在密码框上,不替用户输入;请用户自己输`)
    case 'screen_locked': return new Error('Mac 已锁屏,这一步没做;onething 不会去解锁,请用户解锁后再试')
    case 'app_busy': return new Error(`${who} 1 秒内没有回答(可能卡住了,或弹出了对话框);先 look 看一眼再继续`)
    case 'not_supported': return new Error(`onething 自带驱动做不了这个动作:${err.message}`)
    case 'user_active': return new Error(`用户正在用键盘或鼠标,没有把 ${who} 切到前台(或做到一半用户接手了,停在那里);这一步可能没做完,先 look 看一眼,等用户停下再试`)
    case 'foreground_failed': return new Error(`没能把 ${who} 切到前台,这一步没做;请用户自己把它切到前台再试`)
    case 'open_failed': return new Error(`打不开 ${who}:${err.message}`)
    default: return new Error(`onething 自带驱动出错:${err.message}`)
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const stringOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const rowsOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isObject) : [])
