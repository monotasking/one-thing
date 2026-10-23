import type { ToolResultData } from '@onething/contract/stages'
import { Tool, defineExtension, type ExtensionApi, type ToolContext } from '@onething/backend-next/extension'
import type { RunExecutor } from '../session-run.js'

export const RELAY_EXTENSION_ID = 'relay'
export const BOOM_SESSION = 'boom'
export const SILENT_SESSION = 'silent'

export interface RelayExports extends Record<string, unknown> {
  readonly api: ExtensionApi
  readonly later: Promise<unknown>[]
  readonly gate: { open: () => void; readonly opened: Promise<void>; reach: () => void; readonly reached: Promise<void> }
}

class RelaySendTool extends Tool<{ readonly to: string; readonly text: string }> {
  readonly id = 'relay_send'
  readonly description = '往另一个会话发一句话'
  readonly inputSchema = { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } }, required: ['to', 'text'] }
  readonly effects: readonly string[] = []
  constructor(private readonly api: ExtensionApi) { super() }
  parse(args: unknown): { to: string; text: string } { return { to: this.requireString(args, 'to'), text: this.requireString(args, 'text') } }
  async run(args: { to: string; text: string }): Promise<ToolResultData> {
    return { text: JSON.stringify(await this.api.sessions.send(args.to, args.text)) }
  }
}

class RelayOpenTool extends Tool<{ readonly title: string; readonly text: string }> {
  readonly id = 'relay_open'
  readonly description = '开一个 chat 子会话并发第一句话'
  readonly inputSchema = { type: 'object', properties: { title: { type: 'string' }, text: { type: 'string' } }, required: ['title', 'text'] }
  readonly effects: readonly string[] = []
  constructor(private readonly api: ExtensionApi) { super() }
  parse(args: unknown): { title: string; text: string } { return { title: this.requireString(args, 'title'), text: this.requireString(args, 'text') } }
  async run(args: { title: string; text: string }): Promise<ToolResultData> {
    const { id } = await this.api.sessions.create({ title: args.title })
    await this.api.sessions.send(id, args.text)
    return { text: id }
  }
}

class RelayLaterTool extends Tool<{ readonly to: string; readonly text: string }> {
  readonly id = 'relay_later'
  readonly description = '工具返回之后再往另一个会话发一句话'
  readonly inputSchema = { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } }, required: ['to', 'text'] }
  readonly effects: readonly string[] = []
  constructor(private readonly api: ExtensionApi, private readonly later: Promise<unknown>[]) { super() }
  parse(args: unknown): { to: string; text: string } { return { to: this.requireString(args, 'to'), text: this.requireString(args, 'text') } }
  run(args: { to: string; text: string }): Promise<ToolResultData> {
    this.later.push(new Promise((resolve, reject) => { setTimeout(() => { this.api.sessions.send(args.to, args.text).then(resolve, reject) }, 0) }))
    return Promise.resolve({ text: '稍后发' })
  }
}

class RelayNotifyTool extends Tool<{ readonly to: string; readonly text: string }> {
  readonly id = 'relay_notify'
  readonly description = '往另一个会话推一条状态通知'
  readonly inputSchema = { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } }, required: ['to', 'text'] }
  readonly effects: readonly string[] = []
  constructor(private readonly api: ExtensionApi) { super() }
  parse(args: unknown): { to: string; text: string } { return { to: this.requireString(args, 'to'), text: this.requireString(args, 'text') } }
  async run(args: { to: string; text: string }): Promise<ToolResultData> {
    await this.api.sessions.notify(args.to, { text: args.text })
    return { text: '推了' }
  }
}

class RelayWaitTool extends Tool<Record<string, never>> {
  readonly id = 'relay_wait'
  readonly description = '等测试开闸'
  readonly inputSchema = { type: 'object' }
  readonly effects: readonly string[] = []
  constructor(private readonly gate: RelayExports['gate']) { super() }
  parse(): Record<string, never> { return {} }
  async run(): Promise<ToolResultData> {
    this.gate.reach()
    await this.gate.opened
    return { text: '闸开了' }
  }
}

class RelayDeliverTool extends Tool<{ readonly path: string }> {
  readonly id = 'relay_deliver'
  readonly description = '扩展工具直接调 ctx.deliver 交一个文件'
  readonly inputSchema = { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }
  readonly effects: readonly string[] = []
  parse(args: unknown): { path: string } { return { path: this.requireString(args, 'path') } }
  async run(args: { path: string }, ctx: ToolContext): Promise<ToolResultData> {
    const delivered = await ctx.deliver({ path: args.path, caption: null })
    return { text: delivered.path }
  }
}

class RelayDangerTool extends Tool<Record<string, never>> {
  readonly id = 'relay_danger'
  readonly description = '要人放行才跑'
  readonly inputSchema = { type: 'object' }
  readonly effects: readonly string[] = ['danger']
  parse(): Record<string, never> { return {} }
  run(_args: Record<string, never>, _ctx: ToolContext): Promise<ToolResultData> { return Promise.resolve({ text: '危险的事做了' }) }
}

export const relayExtension = defineExtension({
  manifest: { id: RELAY_EXTENSION_ID, name: '转话', version: '0', description: '测试用:在工具里往别的会话发话、开子会话、稍后发、推通知、等闸、要放行' },
  activate(api) {
    const later: Promise<unknown>[] = []
    const gate = { open: () => {}, opened: Promise.resolve(), reach: () => {}, reached: Promise.resolve() }
    gate.opened = new Promise<void>((resolve) => { gate.open = resolve })
    gate.reached = new Promise<void>((resolve) => { gate.reach = resolve })
    for (const tool of [new RelaySendTool(api), new RelayOpenTool(api), new RelayLaterTool(api, later), new RelayNotifyTool(api), new RelayWaitTool(gate), new RelayDangerTool(), new RelayDeliverTool()]) api.tools.register(tool)
    api.stages.transform('environment', (environment) => (environment.sessionId === BOOM_SESSION || environment.sessionId === SILENT_SESSION ? { executor: scriptedExecutor.id } : {}))
    const exports: RelayExports = { api, later, gate }
    return exports
  },
})

export const scriptedExecutor: RunExecutor = {
  id: 'scripted',
  uses: [],
  drive: async (handle) => {
    if (handle.setup.sessionId === BOOM_SESSION) throw new Error('执行体炸了。后半句不进通知')
  },
}

export function relayCall(tool: string, args: Record<string, unknown>): string {
  return `!tool ${tool} ${JSON.stringify(args)}`
}
