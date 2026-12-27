import { release } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { ComputerAction, ComputerAppInfo, ComputerAppState, ComputerCallFacts, ComputerDriver, ComputerDriverAvailability, ComputerDriverProvider, ComputerElement, ComputerLookOptions, ComputerPermissions, ComputerScreenshot } from './computer-driver.js'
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

/** 这一版只能看;动作留到下一期。扩展在出「让模型操作」的卡之前就按它拒,免得你批了卡才发现做不了。 */
export const NATIVE_ACTIONS_LATER = 'onething 自带驱动这一版只能看(apps / look);点击、输入这些动作在下一版才有。现在要动手,请用户在 设置 → 电脑操控 把驱动换成 Cua 或 Codex'

/**
 * onething 自带的驱动:经 stdio 和 onething-computer 说话。看是无障碍树加按窗口截图,都不抬窗口、不换前台;
 * 两项系统权限记在 onething 名下(开发时是启动它的终端),小程序自己查出名字。
 */
export class NativeComputerDriver implements ComputerDriver {
  readonly canAct = false
  private hello: Promise<NativeHello> | null = null

  constructor(private readonly deps: NativeDriverDeps) {}

  async listApps(call: ComputerCallFacts): Promise<readonly ComputerAppInfo[]> {
    const answer = await this.call('apps', {}, call.signal)
    return rowsOf(answer.apps).map((row) => ({ name: stringOf(row.name) ?? '?', bundleId: stringOf(row.bundleId), running: row.running === true }))
  }

  async look(call: ComputerCallFacts, options: ComputerLookOptions): Promise<ComputerAppState> {
    const answer = await this.call('look', { app: call.app, screenshot: options.screenshot, maxLongEdge: options.maxLongEdge }, call.signal)
    return nativeStateOf(answer, (problem) => { this.deps.log.info('computer native screenshot skipped', { app: call.app, problem }) })
  }

  act(_call: ComputerCallFacts, _action: ComputerAction, _options: ComputerLookOptions): Promise<ComputerAppState | null> {
    return Promise.reject(new Error(NATIVE_ACTIONS_LATER))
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
    await this.deps.link.close()
  }

  private async call(method: string, params: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>> {
    try {
      await this.greeted(signal)
      return await this.deps.link.call(method, params, signal, { retry: true })
    } catch (err) {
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

export interface NativeHello {
  readonly protocol: number
  readonly macos: string
  readonly skyLight: { readonly postToPid: boolean; readonly postEventRecord: boolean }
}

export function helloOf(answer: Record<string, unknown>): NativeHello {
  const protocol = typeof answer.protocol === 'number' ? answer.protocol : 0
  if (protocol !== NATIVE_PROTOCOL_VERSION) throw new NativeHelperError('protocol_mismatch', `onething 自带驱动的协议版本是 ${protocol},后端要 ${NATIVE_PROTOCOL_VERSION};请重新构建桌面`)
  const sky = isObject(answer.skyLight) ? answer.skyLight : {}
  return { protocol, macos: stringOf(answer.macos) ?? '', skyLight: { postToPid: sky.postToPid === true, postEventRecord: sky.postEventRecord === true } }
}

export function permissionsOf(answer: Record<string, unknown>): ComputerPermissions {
  const flag = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)
  return { grantee: stringOf(answer.grantee) ?? 'onething', accessibility: flag(answer.accessibility), screenRecording: flag(answer.screenRecording) }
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
    }
  }).filter((element) => element.index > 0)
  const screenshot = isObject(answer.screenshot) ? screenshotOf(answer.screenshot) : null
  const problem = isObject(answer.screenshotError) ? stringOf(answer.screenshotError.message) : null
  if (problem !== null) onScreenshotProblem(problem)
  const truncated = typeof answer.truncated === 'number' ? answer.truncated : 0
  const notes = [
    ...(elements.length === 0 ? ['(这扇窗口没有交出无障碍信息)'] : []),
    ...(truncated > 0 ? [`(界面太大,还有 ${truncated} 个元素没列出)`] : []),
    ...(problem !== null && elements.length === 0 ? [`(截图没拿到:${problem})`] : []),
  ]
  return {
    elements,
    ...(elements.length === 0 ? { text: notes.join('\n') } : {}),
    ...(screenshot === null ? {} : { screenshot }),
  }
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
  }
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
    case 'not_supported': return new Error(NATIVE_ACTIONS_LATER)
    default: return new Error(`onething 自带驱动出错:${err.message}`)
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const stringOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const rowsOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isObject) : [])
