import type { CallToolResult, ElicitRequest, ElicitResult, Tool as McpRemoteTool } from '@modelcontextprotocol/client'
import { imageFactsOf } from '@onething/contract/image-size'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { McpClientExports, McpOpenedClient, McpStdioServerSettings } from '../mcp/mcp-extension.js'
import type { ComputerAction, ComputerAppInfo, ComputerAppState, ComputerCallFacts, ComputerDriver, ComputerDriverAvailability, ComputerDriverProvider, ComputerElement, ComputerLookOptions, ComputerPermissions, ComputerTarget } from './computer-driver.js'
import { ComputerMcpLink, mcpImageOf, mcpTextOf } from './computer-mcp-link.js'

export const CUA_DRIVER_ID = 'cua'

/** Cua Driver 的安装脚本把 app 放在 /Applications;辅助功能与录屏权限给的是这只 app。 */
export const CUA_DRIVER_BINARY = '/Applications/CuaDriver.app/Contents/MacOS/cua-driver'

/** 系统设置的列表里那一项叫什么(权限记在这只 app 名下)。 */
export const CUA_DRIVER_APP = 'CuaDriver.app'

/** 值太长(文本框里的整篇字)时元素表里只留开头。 */
const VALUE_PREVIEW = 120

export interface CuaProbe {
  readonly platform: NodeJS.Platform
  exists(file: string): Promise<boolean>
}

export const realCuaProbe = (api: Pick<ExtensionApi, 'files'>): CuaProbe => ({ platform: process.platform, exists: async (file) => (await api.files.stat(file)) !== null })

/**
 * 缺省的 `cua-driver mcp` 只交 apps / computer 两只合并工具;`--legacy-mcp` 才交逐只的
 * list_apps、list_windows、get_window_state、click……下面按这一套拼参数。
 * 不加 `--direct`:动作由 CuaDriver.app 的常驻进程做,系统权限记在它名下,不记在 onething 名下。
 */
export function cuaServerSettings(): McpStdioServerSettings {
  return {
    id: 'computer-cua',
    name: 'Cua Driver(computer 驱动)',
    enabled: true,
    approval: 'ask',
    transport: 'stdio',
    command: CUA_DRIVER_BINARY,
    args: ['mcp', '--legacy-mcp'],
  }
}

export function createCuaDriverProvider(probe: () => CuaProbe): ComputerDriverProvider {
  return {
    id: CUA_DRIVER_ID,
    name: 'Cua Driver',
    priority: 40,
    async detect(): Promise<ComputerDriverAvailability> {
      const facts = probe()
      if (facts.platform !== 'darwin') return { available: false, reason: '只在 macOS 上用' }
      if (!await facts.exists(CUA_DRIVER_BINARY)) return { available: false, reason: '没装 CuaDriver.app' }
      return { available: true, reason: null }
    },
    create(api: ExtensionApi): ComputerDriver {
      const settings = cuaServerSettings()
      return new CuaComputerDriver({ open: (options) => api.extensions.use<McpClientExports>('mcp').openClient(settings, options), clock: api.clock, log: api.log })
    },
  }
}

export interface CuaDriverDeps {
  open(options: { onElicit(params: ElicitRequest['params']): Promise<ElicitResult> }): Promise<McpOpenedClient>
  readonly clock: ExtensionApi['clock']
  readonly log: ExtensionApi['log']
  readonly idleMs?: number
}

interface CuaWindow {
  readonly pid: number
  readonly windowId: number
}

interface CuaSnapshot extends CuaWindow {
  readonly snapshotId: string
  /** 元素中心落在截图上的像素;滚动、拖拽按序号时用它。 */
  readonly centers: ReadonlyMap<number, { readonly x: number; readonly y: number }>
}

/**
 * Cua Driver:先用无障碍接口对元素下动作,不行再按窗口像素发事件,缺省都是后台投递
 * (delivery_mode background),不抢前台、不动用户的鼠标。
 *
 * 元素按 get_window_state 交回的 snapshot 绑定:序号 N 发出去是 `<snapshot_id>:N`;
 * 按坐标时坐标就是那次截图的像素(驱动自己换算缩放),所以截图的 pointsPerPixel 记 1、原点记 0。
 * Cua 不会经 elicitation 反问;万一问了一律 decline。
 */
export class CuaComputerDriver implements ComputerDriver {
  private readonly link: ComputerMcpLink
  private readonly snapshots = new Map<string, CuaSnapshot>()

  constructor(private readonly deps: CuaDriverDeps) {
    this.link = new ComputerMcpLink({ label: 'Cua Driver ', open: deps.open, answer: (params) => this.decline(params), clock: deps.clock, log: deps.log, ...(deps.idleMs === undefined ? {} : { idleMs: deps.idleMs }) })
  }

  async listApps(call: ComputerCallFacts): Promise<readonly ComputerAppInfo[]> {
    return (await this.apps(call)).map((app) => ({ name: app.name, bundleId: app.bundle_id ?? null, running: app.running }))
  }

  async look(call: ComputerCallFacts, options: ComputerLookOptions): Promise<ComputerAppState> {
    const target = await this.windowOf(call)
    const result = await this.link.call(call, 'get_window_state', () => ({ pid: target.pid, window_id: target.windowId, tree_format: 'elements', include_screenshot: options.screenshot, max_image_dimension: options.maxLongEdge }))
    return this.remember(call.app, target, result)
  }

  async act(call: ComputerCallFacts, action: ComputerAction, _options: ComputerLookOptions): Promise<ComputerAppState | null> {
    const snapshot = this.snapshots.get(keyOf(call.app))
    const target: CuaWindow = snapshot ?? await this.windowOf(call)
    const [toolName, build] = cuaRequest(action, target, snapshot ?? null)
    const result = await this.link.call(call, toolName, build)
    const effect = (result.structuredContent as { effect?: unknown } | undefined)?.effect
    this.deps.log.info('cua action', { app: call.app, tool: toolName, effect: typeof effect === 'string' ? effect : null })
    return null
  }

  /**
   * 两项系统权限:问 Cua 的 check_permissions(只读,prompt 恒为 false,不弹系统的授权框)。
   * 权限记在「负责的那只 app」名下:常驻进程是 CuaDriver.app;Cua 报 attribution 为 caller 时记在拉起它的那只 app 名下。
   */
  async permissions(signal: AbortSignal): Promise<ComputerPermissions> {
    const facts: ComputerCallFacts = { sessionId: '', app: '', approved: false, signal }
    const result = await this.link.call(facts, 'check_permissions', (tool) => ('prompt' in propertiesOf(tool) ? { prompt: false } : {}))
    return cuaPermissionsOf(result)
  }

  async close(): Promise<void> {
    this.snapshots.clear()
    await this.link.close()
  }

  private decline(params: ElicitRequest['params']): Promise<ElicitResult> {
    this.deps.log.warn('cua elicitation declined', { message: params.message.slice(0, 200) })
    return Promise.resolve({ action: 'decline' })
  }

  private async apps(call: ComputerCallFacts): Promise<readonly CuaAppRow[]> {
    const result = await this.link.call(call, 'list_apps', () => ({}))
    const apps = (result.structuredContent as { apps?: unknown } | undefined)?.apps
    return Array.isArray(apps) ? apps.filter(isAppRow) : []
  }

  private async windowOf(call: ComputerCallFacts): Promise<CuaWindow> {
    const app = findApp(await this.apps(call), call.app)
    if (app === null) throw new Error(`Cua Driver 找不到 app「${call.app}」;先用 computer apps 看名字`)
    if (!app.running) throw new Error(`${app.name} 没在运行;请用户先打开它`)
    const result = await this.link.call(call, 'list_windows', () => ({ pid: app.pid }))
    const windows = (result.structuredContent as { windows?: unknown } | undefined)?.windows
    const picked = pickWindow(Array.isArray(windows) ? windows.filter(isWindowRow).filter((w) => w.pid === undefined || w.pid === app.pid) : [])
    if (picked === null) throw new Error(`${app.name} 现在没有能操控的窗口`)
    return { pid: app.pid, windowId: picked.window_id }
  }

  private remember(app: string, target: CuaWindow, result: CallToolResult): ComputerAppState {
    const state = (result.structuredContent ?? {}) as CuaWindowState
    const rows = (state.elements ?? []).filter(isElementRow)
    const scale = state.window_bounds !== undefined && state.screenshot_width !== undefined && state.window_bounds.width > 0 ? state.screenshot_width / state.window_bounds.width : null
    const centers = new Map<number, { x: number; y: number }>()
    for (const row of rows) {
      const center = centerOf(row, state.window_bounds ?? null, scale)
      if (center !== null) centers.set(row.element_index, center)
    }
    if (typeof state.snapshot_id === 'string') this.snapshots.set(keyOf(app), { ...target, snapshotId: state.snapshot_id, centers })
    else this.snapshots.delete(keyOf(app))
    const bytes = mcpImageOf(result)
    const facts = bytes === null ? null : imageFactsOf(bytes)
    const elements: ComputerElement[] = rows.map((row) => ({
      index: row.element_index,
      role: row.role,
      label: labelOf(row),
      secure: row.is_password === true || row.role === 'AXSecureTextField',
      depth: row.depth ?? 0,
    }))
    const note = state.degraded === true ? `(无障碍信息不全:${state.degraded_reason ?? '原因不明'};请按截图坐标操作)` : ''
    return {
      elements,
      ...(elements.length === 0 ? { text: [note, state.tree_markdown ?? mcpTextOf(result)].filter((line) => line !== '').join('\n') } : {}),
      ...(bytes === null || facts === null ? {} : { screenshot: { bytes, mime: facts.mime, width: facts.width, height: facts.height, pointsPerPixel: 1, origin: { x: 0, y: 0 } } }),
    }
  }
}

interface CuaAppRow {
  readonly pid: number
  readonly name: string
  readonly running: boolean
  readonly bundle_id?: string
}

interface CuaWindowRow {
  readonly window_id: number
  readonly pid?: number
  readonly is_on_screen?: boolean
  readonly z_index?: number | null
  readonly layer?: number | null
  readonly minimized?: boolean | null
}

interface CuaFrame {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

interface CuaElementRow {
  readonly element_index: number
  readonly role: string
  readonly depth?: number
  readonly label?: string
  readonly value?: string
  readonly is_password?: boolean
  readonly frame?: CuaFrame
  readonly screenshot_frame?: CuaFrame
}

interface CuaWindowState {
  readonly snapshot_id?: string
  readonly elements?: readonly unknown[]
  readonly tree_markdown?: string
  readonly degraded?: boolean
  readonly degraded_reason?: string
  readonly screenshot_width?: number
  readonly window_bounds?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isAppRow = (value: unknown): value is CuaAppRow => isObject(value) && typeof value.pid === 'number' && typeof value.name === 'string'
const isWindowRow = (value: unknown): value is CuaWindowRow => isObject(value) && typeof value.window_id === 'number'
const isElementRow = (value: unknown): value is CuaElementRow => isObject(value) && typeof value.element_index === 'number' && typeof value.role === 'string'

/** check_permissions 的结构化结果(文字里也是同一份 JSON)→ 两项权限与记在谁名下。 */
export function cuaPermissionsOf(result: CallToolResult): ComputerPermissions {
  const raw = isObject(result.structuredContent) ? result.structuredContent : parsedJson(mcpTextOf(result))
  const flag = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)
  const source = isObject(raw.source) ? raw.source : {}
  const caller = source.attribution === 'caller' ? appNameOf(source.responsible_executable) : null
  return { grantee: caller ?? CUA_DRIVER_APP, accessibility: flag(raw.accessibility), screenRecording: flag(raw.screen_recording) }
}

function parsedJson(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text)
    return isObject(value) ? value : {}
  } catch {
    return {}
  }
}

/** /Applications/Foo.app/Contents/MacOS/foo → Foo.app;不在 .app 里的可执行文件说不出系统设置里那一项,答 null。 */
function appNameOf(executable: unknown): string | null {
  if (typeof executable !== 'string') return null
  const match = /([^/]+\.app)\/Contents\//.exec(executable)
  return match?.[1] ?? null
}

export function findApp(apps: readonly CuaAppRow[], wanted: string): CuaAppRow | null {
  const name = wanted.trim().toLowerCase()
  const matches = apps.filter((app) => app.name.toLowerCase() === name || app.bundle_id?.toLowerCase() === name)
  return matches.find((app) => app.running) ?? matches[0] ?? null
}

/** 挑那个 app 最前面的一扇普通窗口:在屏上、没最小化、普通层;z_index 大的在前。 */
export function pickWindow(windows: readonly CuaWindowRow[]): CuaWindowRow | null {
  const usable = windows.filter((w) => w.minimized !== true && (w.layer ?? 0) === 0)
  const pool = usable.filter((w) => w.is_on_screen !== false)
  const ranked = [...(pool.length > 0 ? pool : usable)].sort((a, b) => (b.z_index ?? Number.NEGATIVE_INFINITY) - (a.z_index ?? Number.NEGATIVE_INFINITY))
  return ranked[0] ?? null
}

function labelOf(row: CuaElementRow): string {
  const label = row.label?.trim() ?? ''
  const value = row.value?.trim() ?? ''
  if (value === '' || value === label || row.is_password === true) return label
  const shown = value.length > VALUE_PREVIEW ? `${value.slice(0, VALUE_PREVIEW)}…` : value
  return label === '' ? shown : `${label} = ${shown}`
}

function centerOf(row: CuaElementRow, bounds: NonNullable<CuaWindowState['window_bounds']> | null, scale: number | null): { x: number; y: number } | null {
  if (row.screenshot_frame !== undefined) return { x: row.screenshot_frame.x + row.screenshot_frame.w / 2, y: row.screenshot_frame.y + row.screenshot_frame.h / 2 }
  if (row.frame === undefined || bounds === null || scale === null) return null
  return { x: (row.frame.x + row.frame.w / 2 - bounds.x) * scale, y: (row.frame.y + row.frame.h / 2 - bounds.y) * scale }
}

type ArgsBuilder = (tool: McpRemoteTool) => Record<string, unknown>

function cuaRequest(action: ComputerAction, target: CuaWindow, snapshot: CuaSnapshot | null): readonly [string, ArgsBuilder] {
  const token = (index: number): string => {
    if (snapshot === null) throw new Error('Cua Driver 按序号操作前要先看一次这个 app')
    return `${snapshot.snapshotId}:${index}`
  }
  const point = (where: ComputerTarget): { x: number; y: number } => {
    if (!('element' in where)) return { x: where.x, y: where.y }
    const center = snapshot?.centers.get(where.element)
    if (center === undefined) throw new Error(`Cua Driver 不知道序号 ${where.element} 在截图上的位置;改按坐标,或重新看一次`)
    return { x: Math.round(center.x), y: Math.round(center.y) }
  }
  switch (action.kind) {
    case 'click': return ['click', (tool) => ({ ...windowArgs(tool, target), delivery_mode: 'background', button: action.button, count: action.count, ...('element' in action.target ? { element_token: token(action.target.element) } : { x: action.target.x, y: action.target.y }) })]
    case 'set_value': return ['set_value', (tool) => ({ ...windowArgs(tool, target), element_token: token(action.element), value: action.value })]
    case 'type': return ['type_text', (tool) => ({ ...windowArgs(tool, target), ...background(tool), text: action.text })]
    case 'key': return ['press_key', (tool) => ({ ...windowArgs(tool, target), ...background(tool), ...cuaKeys(action.keys) })]
    case 'scroll': return ['scroll', (tool) => ({ ...windowArgs(tool, target), delivery_mode: 'background', ...point(action.target), direction: action.direction, amount: Math.min(50, Math.max(1, Math.round(action.amount))) })]
    case 'drag': return ['drag', (tool) => {
      const from = point(action.from)
      const to = point(action.to)
      return { ...windowArgs(tool, target), ...background(tool), from_x: from.x, from_y: from.y, to_x: to.x, to_y: to.y }
    }]
    case 'secondary_action': return ['click', (tool) => {
      if (!('action' in propertiesOf(tool))) throw new Error('这一版 Cua Driver 的 click 不收动作名,做不了 action;改用点击或右键')
      return { ...windowArgs(tool, target), delivery_mode: 'background', element_token: token(action.element), action: action.action }
    }]
    case 'select_text': return ['select_text', () => { throw new Error('Cua Driver 不支持按位置选字;改用点击加 shift+方向键') }]
  }
}

/** 收 target 的工具用 target;老式的(set_value 这类)收 pid + window_id。 */
function windowArgs(tool: McpRemoteTool, target: CuaWindow): Record<string, unknown> {
  if ('target' in propertiesOf(tool)) return { target: { kind: 'window', pid: target.pid, window_id: target.windowId } }
  return { pid: target.pid, window_id: target.windowId }
}

function background(tool: McpRemoteTool): Record<string, unknown> {
  return 'delivery_mode' in propertiesOf(tool) ? { delivery_mode: 'background' } : {}
}

function propertiesOf(tool: McpRemoteTool): Readonly<Record<string, unknown>> {
  const props = (tool.inputSchema as { properties?: unknown }).properties
  return isObject(props) ? props : {}
}

const MODIFIERS: Readonly<Record<string, string>> = {
  cmd: 'cmd', command: 'cmd', '⌘': 'cmd', meta: 'cmd', super: 'cmd',
  option: 'option', opt: 'option', alt: 'option', '⌥': 'option',
  ctrl: 'ctrl', control: 'ctrl', '⌃': 'ctrl',
  shift: 'shift', '⇧': 'shift',
  fn: 'fn',
}

/** 模型写 cmd+shift+s 这种;Cua 的 press_key 收一个键加一组修饰键。 */
export function cuaKeys(keys: string): { readonly key: string; readonly modifiers: readonly string[] } {
  const parts = keys.split('+').map((part) => part.trim()).filter((part) => part !== '')
  const modifiers = parts.slice(0, -1).map((part) => MODIFIERS[part.toLowerCase()] ?? part.toLowerCase())
  const last = parts.at(-1) ?? ''
  const key = last.length === 1 ? last.toLowerCase() : (last.toLowerCase() === 'del' ? 'delete' : last.toLowerCase())
  return { key, modifiers }
}

function keyOf(app: string): string {
  return app.trim().toLowerCase()
}
