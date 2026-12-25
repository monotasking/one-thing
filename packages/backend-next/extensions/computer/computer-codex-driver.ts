import { homedir } from 'node:os'
import path from 'node:path'
import type { CallToolResult, ElicitRequest, ElicitResult, Tool as McpRemoteTool } from '@modelcontextprotocol/client'
import { imageFactsOf } from '@onething/contract/image-size'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { McpClientExports, McpOpenedClient, McpStdioServerSettings } from '../mcp/mcp-extension.js'
import type { ComputerAction, ComputerAppInfo, ComputerAppState, ComputerCallFacts, ComputerDriver, ComputerDriverAvailability, ComputerDriverProvider, ComputerLookOptions, ComputerTarget } from './computer-driver.js'

export const CODEX_DRIVER_ID = 'codex'

/** ChatGPT.app 自带的签名 codex:Codex 的服务只认祖先进程里有 OpenAI 签名的来访者,所以拿它当跳板。 */
export const CODEX_SIGNED_LAUNCHER = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'

/** Codex 的服务把「客户端连着」当作「正占着这些 app」:空闲这么久就断开,下次调用再连。 */
export const CODEX_IDLE_DISCONNECT_MS = 60_000

export interface CodexProbe {
  readonly platform: NodeJS.Platform
  readonly env: Readonly<Record<string, string | undefined>>
  readonly homeDir: string
  exists(file: string): Promise<boolean>
}

export const realCodexProbe = (api: Pick<ExtensionApi, 'files'>): CodexProbe => ({ platform: process.platform, env: process.env, homeDir: homedir(), exists: async (file) => (await api.files.stat(file)) !== null })

export function codexHomeOf(probe: CodexProbe): string {
  const configured = probe.env.CODEX_HOME?.trim()
  return configured === undefined || configured === '' ? path.join(probe.homeDir, '.codex') : configured
}

/** 旧后端设计文档 docs/design/computer-use-2026-10.md §3.1 的配方:默认 seatbelt 会杀客户端,所以关沙箱。 */
export function codexServerSettings(codexHome: string): McpStdioServerSettings {
  const client = codexClientPath(codexHome)
  return {
    id: 'computer-codex',
    name: 'Codex 电脑操控(computer 驱动)',
    enabled: true,
    approval: 'ask',
    transport: 'stdio',
    command: CODEX_SIGNED_LAUNCHER,
    args: ['sandbox', '-c', 'sandbox_mode="danger-full-access"', '--', client, 'mcp'],
    cwd: path.join(codexHome, 'computer-use'),
    env: { CODEX_HOME: codexHome },
  }
}

export function codexClientPath(codexHome: string): string {
  return path.join(codexHome, 'computer-use', 'Codex Computer Use.app', 'Contents', 'SharedSupport', 'SkyComputerUseClient.app', 'Contents', 'MacOS', 'SkyComputerUseClient')
}

export function createCodexDriverProvider(probe: () => CodexProbe): ComputerDriverProvider {
  return {
    id: CODEX_DRIVER_ID,
    name: 'Codex 电脑操控',
    priority: 30,
    async detect(): Promise<ComputerDriverAvailability> {
      const facts = probe()
      if (facts.platform !== 'darwin') return { available: false, reason: '只在 macOS 上有' }
      if (!await facts.exists(CODEX_SIGNED_LAUNCHER)) return { available: false, reason: '没装 ChatGPT.app' }
      if (!await facts.exists(codexClientPath(codexHomeOf(facts)))) return { available: false, reason: '没装 Codex 的电脑操控(在 Codex 里打开一次 Computer Use)' }
      return { available: true, reason: null }
    },
    create(api: ExtensionApi): ComputerDriver {
      const settings = codexServerSettings(codexHomeOf(probe()))
      return new CodexComputerDriver({ open: (options) => api.extensions.use<McpClientExports>('mcp').openClient(settings, options), clock: api.clock, log: api.log })
    },
  }
}

export interface CodexDriverDeps {
  open(options: { onElicit(params: ElicitRequest['params']): Promise<ElicitResult> }): Promise<McpOpenedClient>
  readonly clock: ExtensionApi['clock']
  readonly log: ExtensionApi['log']
  readonly idleMs?: number
}

/**
 * 经 MCP 扩展借来的客户端连 Codex 的电脑操控。Codex 每碰一个新 app 会经 elicitation 问一句
 * (原话如「Allow ChatGPT to use Calculator?」),这里代答:只在这次调用已在 onething 的卡上获准、
 * 并且原话里的 app 名与这次调用的 app 一致时答 accept,否则 decline。Codex 自己的「始终允许」名单不碰。
 *
 * Codex 的参数名没有公开文档:动作按 tools/list 给的参数表现找对应的字段,找不到就报错并列出它的参数。
 */
export class CodexComputerDriver implements ComputerDriver {
  private client: Promise<McpOpenedClient> | null = null
  private inFlight: ComputerCallFacts | null = null
  private calls: Promise<void> = Promise.resolve()
  private cancelIdle: (() => void) | null = null
  private readonly names = new Map<string, string>()

  constructor(private readonly deps: CodexDriverDeps) {}

  async listApps(call: ComputerCallFacts): Promise<readonly ComputerAppInfo[]> {
    const result = await this.call(call, 'list_apps', () => ({}))
    const apps = parseApps(textOf(result))
    for (const app of apps) if (app.bundleId !== null) this.names.set(app.bundleId.toLowerCase(), app.name)
    return apps
  }

  async look(call: ComputerCallFacts, _options: ComputerLookOptions): Promise<ComputerAppState> {
    return stateOf(await this.call(call, 'get_app_state', (tool) => ({ [field(tool, 'app', APP_FIELDS)]: call.app })))
  }

  async act(call: ComputerCallFacts, action: ComputerAction, _options: ComputerLookOptions): Promise<ComputerAppState | null> {
    const [toolName, build] = codexRequest(action)
    const result = await this.call(call, toolName, (tool) => ({ [field(tool, 'app', APP_FIELDS)]: call.app, ...build(tool) }))
    const state = stateOf(result)
    return state.screenshot === undefined && !/^\s*\[?\d+\]?\s/m.test(state.text ?? '') ? null : state
  }

  async close(): Promise<void> {
    this.cancelIdle?.()
    this.cancelIdle = null
    const client = this.client
    this.client = null
    await client?.then((opened) => opened.close(), () => undefined)
  }

  /** elicitation 的处理函数;导出给测试。 */
  async answer(params: ElicitRequest['params']): Promise<ElicitResult> {
    const call = this.inFlight
    if (params.mode === 'url' || Object.keys(params.requestedSchema.properties).length > 0) {
      this.deps.log.info('codex elicitation declined', { reason: params.mode === 'url' ? 'url-mode' : 'form-fields' })
      return { action: 'decline' }
    }
    if (call === null || !call.approved) {
      this.deps.log.warn('codex elicitation declined', { reason: call === null ? 'no-in-flight-call' : 'not-approved' })
      return { action: 'decline' }
    }
    if (!mentionsApp(params.message, call.app, this.names.get(call.app.toLowerCase()) ?? null)) {
      this.deps.log.warn('codex elicitation declined', { reason: 'app-mismatch', app: call.app, message: params.message.slice(0, 200) })
      return { action: 'decline' }
    }
    this.deps.log.info('codex elicitation accepted', { sessionId: call.sessionId, app: call.app })
    return { action: 'accept', content: {} }
  }

  private call(call: ComputerCallFacts, toolName: string, args: (tool: McpRemoteTool) => Record<string, unknown>): Promise<CallToolResult> {
    const result = this.calls.then(() => this.callNow(call, toolName, args))
    this.calls = result.then(() => undefined, () => undefined)
    return result
  }

  private async callNow(call: ComputerCallFacts, toolName: string, args: (tool: McpRemoteTool) => Record<string, unknown>): Promise<CallToolResult> {
    call.signal.throwIfAborted()
    this.cancelIdle?.()
    const client = await this.connected()
    const tool = client.tools.find(({ name }) => name === toolName)
    if (tool === undefined) throw new Error(`Codex 的电脑操控没有 ${toolName} 这只工具(它有:${client.tools.map(({ name }) => name).join('、')})`)
    this.inFlight = call
    try {
      const result = await client.call(toolName, args(tool), call.signal)
      if (result.isError === true) throw new Error(`Codex 的 ${toolName} 答了错误:${textOf(result).slice(0, 300)}`)
      return result
    } finally {
      this.inFlight = null
      this.cancelIdle = this.deps.clock.setTimeout(() => { void this.close() }, this.deps.idleMs ?? CODEX_IDLE_DISCONNECT_MS)
    }
  }

  private connected(): Promise<McpOpenedClient> {
    if (this.client !== null) return this.client
    const opening = this.deps.open({ onElicit: (params) => this.answer(params) }).then((client) => {
      client.onClose((reason) => {
        this.deps.log.warn('codex computer use disconnected', { reason })
        if (this.client === opening) this.client = null
      })
      return client
    })
    this.client = opening
    opening.catch(() => { if (this.client === opening) this.client = null })
    return opening
  }
}

const APP_FIELDS = ['app', 'app_name', 'application', 'bundle_id']
const ELEMENT_FIELDS = ['element_index', 'index', 'element', 'elementIndex', 'element_id']

type ArgsBuilder = (tool: McpRemoteTool) => Record<string, unknown>

function codexRequest(action: ComputerAction): readonly [string, ArgsBuilder] {
  switch (action.kind) {
    case 'click': return ['click', (tool) => ({ ...targetArgs(tool, action.target), ...optional(tool, ['button', 'mouse_button'], action.button === 'left' ? undefined : action.button), ...optional(tool, ['click_count', 'count', 'clicks'], action.count === 1 ? undefined : action.count) })]
    case 'set_value': return ['set_value', (tool) => ({ [field(tool, 'element', ELEMENT_FIELDS)]: action.element, [field(tool, 'value', ['value', 'text'])]: action.value })]
    case 'type': return ['type_text', (tool) => ({ [field(tool, 'text', ['text', 'value', 'string'])]: action.text })]
    case 'key': return ['press_key', (tool) => ({ [field(tool, 'key', ['key', 'keys', 'key_combo', 'combo'])]: xdotoolKeys(action.keys) })]
    case 'scroll': return ['scroll', (tool) => ({ ...targetArgs(tool, action.target), [field(tool, 'direction', ['direction'])]: action.direction, ...optional(tool, ['amount', 'pages', 'distance', 'scroll_amount', 'clicks'], action.amount) })]
    case 'drag': return ['drag', (tool) => ({ ...pointArgs(tool, action.from, 'from'), ...pointArgs(tool, action.to, 'to') })]
    case 'secondary_action': return ['perform_secondary_action', (tool) => ({ [field(tool, 'element', ELEMENT_FIELDS)]: action.element, [field(tool, 'action', ['action', 'action_name', 'name'])]: action.action })]
    case 'select_text': return ['select_text', (tool) => ({ [field(tool, 'element', ELEMENT_FIELDS)]: action.element, ...rangeArgs(tool, action.start, action.end) })]
  }
}

function targetArgs(tool: McpRemoteTool, target: ComputerTarget): Record<string, unknown> {
  if ('element' in target) return { [field(tool, 'element', ELEMENT_FIELDS)]: target.element }
  return { [field(tool, 'x', ['x'])]: target.x, [field(tool, 'y', ['y'])]: target.y }
}

function pointArgs(tool: McpRemoteTool, target: ComputerTarget, side: 'from' | 'to'): Record<string, unknown> {
  const start = side === 'from'
  if ('element' in target) return { [field(tool, `${side} element`, start ? ['from_element_index', 'start_element_index', 'source_element_index'] : ['to_element_index', 'end_element_index', 'target_element_index'])]: target.element }
  return {
    [field(tool, `${side} x`, start ? ['from_x', 'start_x', 'x1', 'source_x'] : ['to_x', 'end_x', 'x2', 'target_x'])]: target.x,
    [field(tool, `${side} y`, start ? ['from_y', 'start_y', 'y1', 'source_y'] : ['to_y', 'end_y', 'y2', 'target_y'])]: target.y,
  }
}

function rangeArgs(tool: McpRemoteTool, start: number, end: number): Record<string, unknown> {
  const props = propertiesOf(tool)
  const length = ['length', 'range_length'].find((name) => name in props)
  if (length !== undefined) return { [field(tool, 'start', ['location', 'start', 'start_index', 'range_start', 'offset'])]: start, [length]: end - start }
  return { [field(tool, 'start', ['start', 'start_index', 'range_start', 'location', 'offset'])]: start, [field(tool, 'end', ['end', 'end_index', 'range_end'])]: end }
}

function optional(tool: McpRemoteTool, candidates: readonly string[], value: unknown): Record<string, unknown> {
  if (value === undefined) return {}
  const name = candidates.find((candidate) => candidate in propertiesOf(tool))
  return name === undefined ? {} : { [name]: value }
}

function field(tool: McpRemoteTool, what: string, candidates: readonly string[]): string {
  const props = propertiesOf(tool)
  const name = candidates.find((candidate) => candidate in props)
  if (name === undefined) throw new Error(`Codex 的 ${tool.name} 参数表里找不到「${what}」(它的参数:${Object.keys(props).join('、') || '无'})`)
  return name
}

function propertiesOf(tool: McpRemoteTool): Readonly<Record<string, unknown>> {
  const props = (tool.inputSchema as { properties?: unknown }).properties
  return typeof props === 'object' && props !== null ? props as Record<string, unknown> : {}
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  cmd: 'super', command: 'super', '⌘': 'super', meta: 'super', option: 'alt', opt: 'alt', '⌥': 'alt', control: 'ctrl', '⌃': 'ctrl', shift: 'shift', '⇧': 'shift',
  enter: 'Return', return: 'Return', esc: 'Escape', escape: 'Escape', tab: 'Tab', space: 'space', backspace: 'BackSpace', delete: 'Delete', del: 'Delete',
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'Page_Up', pagedown: 'Page_Down',
}

/** 模型写 cmd+s 这种;Codex 的 press_key 收 xdotool 的键名(super+s)。 */
export function xdotoolKeys(keys: string): string {
  return keys.split('+').map((part) => part.trim()).filter((part) => part !== '').map((part) => KEY_NAMES[part.toLowerCase()] ?? part).join('+')
}

export function mentionsApp(message: string, app: string, knownName: string | null): boolean {
  const lower = message.toLowerCase()
  return [app, knownName].some((name) => name !== null && name.trim() !== '' && lower.includes(name.trim().toLowerCase()))
}

function textOf(result: CallToolResult): string {
  return result.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
}

function stateOf(result: CallToolResult): ComputerAppState {
  const image = result.content.find((block) => block.type === 'image')
  const bytes = image?.type === 'image' ? Buffer.from(image.data, 'base64') : null
  const facts = bytes === null ? null : imageFactsOf(bytes)
  const text = textOf(result)
  return {
    elements: [],
    text,
    ...(bytes === null || facts === null ? {} : { screenshot: { bytes, mime: facts.mime, width: facts.width, height: facts.height, pointsPerPixel: 1, origin: { x: 0, y: 0 } } }),
  }
}

/** list_apps 答的是文字,一行一个 app;bundle id 按「点分的小写串」认,其余当名字。 */
export function parseApps(text: string): ComputerAppInfo[] {
  return text.split('\n').map((line) => line.trim()).filter((line) => line !== '').flatMap((line) => {
    const bundle = /\b([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+){2,})\b/.exec(line)?.[1] ?? null
    const name = (bundle === null ? line : line.replace(bundle, '')).replace(/[[\]()—–\-:|,·]+/g, ' ').replace(/\b(running|recent|last used.*)\b/gi, '').replace(/\s+/g, ' ').trim()
    if (name === '' && bundle === null) return []
    return [{ name: name === '' ? (bundle ?? line) : name, bundleId: bundle, running: /running|运行/i.test(line) }]
  })
}
