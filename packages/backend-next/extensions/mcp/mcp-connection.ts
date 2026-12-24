import { Client, type CallToolResult, type Tool as McpRemoteTool } from '@modelcontextprotocol/client'
import { imageMimeOf } from '@onething/contract/image-size'
import type { McpServerCard, McpServerStatus } from '@onething/contract/mcp'
import type { ToolMedia } from '@onething/contract/session-records'
import type { ToolResultData } from '@onething/contract/stages'
import type { ExtensionApi, ToolContext } from '@onething/backend-next/extension'
import type { McpApprovals } from './mcp-approvals.js'
import { answerMcpElicitation } from './mcp-elicitation.js'
import { mcpServerName, type McpApproval, type McpServerSettings } from './mcp-settings.js'
import { McpTool, allocateMcpToolIds, type McpToolDefinition, type McpToolServer } from './mcp-tool.js'
import type { McpTransportHandle, McpTransportOpener } from './mcp-transport.js'

export const MCP_CALL_TIMEOUT_MS = 2_147_483_647

const CLIENT_INFO = { name: 'onething', version: '0.0.0' }

const REASON_MAX_CHARS = 300

/** 一张图的 base64 最多 5MB(Claude 接口的单图上限,read 工具同一个数),超了不交给模型、写一句说明。 */
const MCP_IMAGE_BASE64_LIMIT = 5 * 1024 * 1024

interface RegisteredTool {
  readonly fingerprint: string
  readonly unregister: () => void
}

export class McpConnection implements McpToolServer {
  private status: McpServerStatus
  private error: string | null = null
  private client: Client | null = null
  private handle: McpTransportHandle | null = null
  private generation = 0
  private toolIds = new Map<string, string>()
  private toolOrder: readonly string[] = []
  private readonly registered = new Map<string, RegisteredTool>()
  private unregisterSet: () => void = () => {}
  private inFlight: ToolContext | null = null
  private calls: Promise<void> = Promise.resolve()

  constructor(readonly settings: McpServerSettings, private readonly api: ExtensionApi, private readonly openTransport: McpTransportOpener, private readonly approvals: McpApprovals) {
    this.status = settings.enabled ? 'connecting' : 'disabled'
  }

  get id(): string {
    return this.settings.id
  }

  get name(): string {
    return mcpServerName(this.settings)
  }

  card(): McpServerCard {
    return { id: this.id, name: this.name, enabled: this.settings.enabled, status: this.status, error: this.error, tools: [...this.toolOrder] }
  }

  async connect(): Promise<void> {
    this.generation += 1
    const generation = this.generation
    this.setStatus('connecting', null)
    const client = this.createClient(generation)
    this.client = client
    this.handle = null
    try {
      this.handle = this.openTransport(this.settings)
      await client.connect(this.handle.transport)
      const { tools } = await client.listTools()
      if (generation !== this.generation) return
      this.applyTools(tools)
      this.setStatus('connected', null)
      this.api.log.info('mcp server connected', { serverId: this.id, pid: this.handle.pid(), tools: tools.length })
    } catch (err) {
      await this.fail(generation, reasonOf(err, this.handle?.stderrTail() ?? ''), err)
    }
  }

  async disconnect(): Promise<void> {
    this.generation += 1
    const client = this.client
    this.client = null
    this.dropTools()
    await closeQuietly(client)
  }

  announce(): void {
    this.api.sessions.invalidate()
    this.api.signals.emit('mcp.status', { id: this.id, status: this.status, error: this.error })
  }

  approval(): McpApproval {
    return this.approvals.of(this.id)
  }

  approveAutomatically(): Promise<void> {
    return this.approvals.setAuto(this.id)
  }

  call(remoteName: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResultData> {
    ctx.markQueued()
    const result = this.calls.then(() => {
      ctx.markStarted()
      return this.callNow(remoteName, args, ctx)
    })
    this.calls = result.then(() => undefined, () => undefined)
    return result
  }

  private async callNow(remoteName: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResultData> {
    const client = this.client
    if (client === null || this.status !== 'connected') throw new Error(`MCP 服务器 ${this.name} 没连着(${this.status}${this.error === null ? '' : `:${this.error}`})`)
    this.inFlight = ctx
    let result: CallToolResult
    try {
      result = await client.callTool({ name: remoteName, arguments: args }, { signal: ctx.signal, timeout: MCP_CALL_TIMEOUT_MS })
    } catch (err) {
      throw new Error(`MCP 服务器 ${this.name} 调 ${remoteName} 出错:${firstLine(err)}`)
    } finally {
      this.inFlight = null
    }
    if (result.isError === true) throw new Error(`MCP 服务器 ${this.name} 的 ${remoteName} 答了错误:${contentText(result, () => null)}`)
    const images: Buffer[] = []
    const text = contentText(result, (image) => {
      images.push(image)
      return images.length
    })
    if (images.length === 0) return { text }
    const media: ToolMedia[] = []
    for (const [i, bytes] of images.entries()) media.push({ name: `${remoteName} 的图片 ${i + 1}`, ref: await ctx.keepMedia(bytes, imageMimeOf(bytes) ?? 'image/png') })
    return { text, media }
  }

  private createClient(generation: number): Client {
    const client = new Client(CLIENT_INFO, {
      capabilities: { elicitation: { form: {} } },
      listChanged: { tools: { autoRefresh: true, onChanged: (err, tools) => { this.onToolsChanged(generation, err, tools) } } },
    })
    client.setRequestHandler('elicitation/create', (request) => answerMcpElicitation({ serverId: this.id, params: request.params, inFlight: this.inFlight, log: this.api.log }))
    client.onclose = () => {
      if (this.status === 'connecting') return
      void this.fail(generation, reasonOf(new Error('连接断了'), this.handle?.stderrTail() ?? ''))
    }
    client.onerror = (err) => { this.api.log.debug('mcp client error', { serverId: this.id, err }) }
    return client
  }

  private async fail(generation: number, reason: string, err?: unknown): Promise<void> {
    if (generation !== this.generation) return
    this.generation += 1
    const client = this.client
    this.client = null
    this.dropTools()
    this.setStatus('disconnected', reason)
    this.api.log.warn('mcp server disconnected', { serverId: this.id, reason, ...(err === undefined ? {} : { err }) })
    await closeQuietly(client)
  }

  private onToolsChanged(generation: number, err: Error | null, tools: McpRemoteTool[] | null): void {
    if (generation !== this.generation || this.status !== 'connected') return
    if (err !== null || tools === null) {
      this.api.log.warn('mcp tools refresh failed', { serverId: this.id, err })
      return
    }
    this.applyTools(tools)
    this.announce()
  }

  private applyTools(tools: readonly McpRemoteTool[]): void {
    this.toolIds = allocateMcpToolIds(this.id, tools.map((tool) => tool.name), this.toolIds)
    const wanted = new Map<string, McpToolDefinition>()
    for (const remote of tools) {
      const id = this.toolIds.get(remote.name)
      if (id === undefined || wanted.has(id)) continue
      wanted.set(id, { id, remoteName: remote.name, description: remote.description !== undefined && remote.description.length > 0 ? remote.description : `${this.name} 的 ${remote.name}`, inputSchema: { ...remote.inputSchema } })
    }
    for (const [id, entry] of [...this.registered]) {
      const next = wanted.get(id)
      if (next !== undefined && fingerprintOf(next) === entry.fingerprint) continue
      entry.unregister()
      this.registered.delete(id)
    }
    for (const [id, definition] of wanted) {
      if (this.registered.has(id)) continue
      try {
        this.registered.set(id, { fingerprint: fingerprintOf(definition), unregister: this.api.tools.register(new McpTool(definition, this)) })
      } catch (err) {
        this.api.log.warn('mcp tool not registered', { serverId: this.id, toolId: id, err })
      }
    }
    this.toolOrder = [...wanted.keys()].filter((id) => this.registered.has(id))
    this.replaceSet()
  }

  private replaceSet(): void {
    this.unregisterSet()
    this.unregisterSet = () => {}
    if (this.toolOrder.length === 0) return
    try {
      this.unregisterSet = this.api.tools.registerSet({ id: `mcp:${this.id}`, members: [...this.toolOrder] })
    } catch (err) {
      this.api.log.warn('mcp tool set not registered', { serverId: this.id, err })
    }
  }

  private dropTools(): void {
    this.unregisterSet()
    this.unregisterSet = () => {}
    for (const entry of this.registered.values()) entry.unregister()
    this.registered.clear()
    this.toolOrder = []
  }

  private setStatus(status: McpServerStatus, error: string | null): void {
    this.status = status
    this.error = error
    this.announce()
  }
}

/**
 * 结果的文字:text 块原样拼起来;图片块(或带图片 blob 的 resource 块)交给 keep 存成附图,文字里写「[图片 N]」;
 * 认不出是图片、或超过单图上限的写一句说明;别的块一句「<type> 块」。
 */
function contentText(result: CallToolResult, keep: (image: Buffer) => number | null): string {
  const parts = result.content.map((block) => {
    if (block.type === 'text') return block.text
    const data = block.type === 'image' ? block.data : block.type === 'resource' && 'blob' in block.resource && block.resource.mimeType?.startsWith('image/') === true ? block.resource.blob : null
    if (data === null) return `${block.type} 块`
    if (data.length > MCP_IMAGE_BASE64_LIMIT) return `${block.type} 块(图片超过 5MB,没交给模型)`
    const bytes = Buffer.from(data, 'base64')
    if (imageMimeOf(bytes) === null) return `${block.type} 块(不是 PNG、JPEG、GIF、WebP 图片,没交给模型)`
    const number = keep(bytes)
    return number === null ? `${block.type} 块` : `[图片 ${number}]`
  })
  return parts.length === 0 ? '(没有内容)' : parts.join('\n')
}

function fingerprintOf(definition: McpToolDefinition): string {
  return JSON.stringify([definition.remoteName, definition.description, definition.inputSchema])
}

function firstLine(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return (text.split('\n').find((line) => line.trim().length > 0) ?? text).trim().slice(0, REASON_MAX_CHARS)
}

function reasonOf(err: unknown, stderrTail: string): string {
  const lastStderr = stderrTail.split('\n').map((line) => line.trim()).filter((line) => line.length > 0).at(-1)
  return lastStderr === undefined ? firstLine(err) : `${firstLine(err)};stderr 最后一行:${lastStderr.slice(0, REASON_MAX_CHARS)}`
}

async function closeQuietly(client: Client | null): Promise<void> {
  try {
    await client?.close()
  } catch {
    return
  }
}
