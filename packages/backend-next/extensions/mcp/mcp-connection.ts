import { Client, type CallToolResult, type Tool as McpRemoteTool } from '@modelcontextprotocol/client'
import { imageMimeOf } from '@onething/contract/image-size'
import type { McpServerCard, McpServerStatus } from '@onething/contract/mcp'
import type { ExtensionApi, ShellCommandContext } from '@onething/backend-next/extension'
import type { McpManuals } from './mcp-manual.js'
import type { McpApprovals } from './mcp-approvals.js'
import { answerMcpElicitation } from './mcp-elicitation.js'
import { mcpServerEntry } from './mcp-environment.js'
import { mcpServerName, type McpApproval, type McpServerSettings } from './mcp-settings.js'
import type { McpTransportHandle, McpTransportOpener } from './mcp-transport.js'

export const MCP_CALL_TIMEOUT_MS = 2_147_483_647

const CLIENT_INFO = { name: 'onething', version: '0.0.0' }

const REASON_MAX_CHARS = 300

/** 一张图的 base64 最多 5MB(Claude 接口的单图上限,read 工具同一个数),超了不交给模型、写一句说明。 */
const MCP_IMAGE_BASE64_LIMIT = 5 * 1024 * 1024

export type McpCaller = Pick<ShellCommandContext, 'sessionId' | 'signal' | 'sys' | 'keepMedia' | 'attachMedia'>

export interface McpAction {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
  readonly readOnly: boolean
}

export class McpConnection {
  private status: McpServerStatus
  private error: string | null = null
  private client: Client | null = null
  private handle: McpTransportHandle | null = null
  private generation = 0
  private offered: readonly McpAction[] = []
  private manualFile: string | null = null
  private inFlight: McpCaller | null = null
  private calls: Promise<void> = Promise.resolve()

  constructor(readonly settings: McpServerSettings, private readonly api: ExtensionApi, private readonly openTransport: McpTransportOpener, private readonly approvals: McpApprovals, private readonly manuals: McpManuals) {
    this.status = settings.enabled ? 'connecting' : 'disabled'
  }

  get id(): string {
    return this.settings.id
  }

  get name(): string {
    return mcpServerName(this.settings)
  }

  card(): McpServerCard {
    return { id: this.id, name: this.name, enabled: this.settings.enabled, status: this.status, error: this.error, tools: this.offered.map(({ name }) => name) }
  }

  entry(): string {
    return mcpServerEntry(this.card(), this.manualFile)
  }

  actions(): readonly McpAction[] {
    return this.offered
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
      await this.applyTools(tools)
      if (generation !== this.generation) return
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

  call(action: string, params: Record<string, unknown>, caller: McpCaller): Promise<string> {
    const result = this.calls.then(() => this.callNow(action, params, caller))
    this.calls = result.then(() => undefined, () => undefined)
    return result
  }

  private async callNow(action: string, params: Record<string, unknown>, caller: McpCaller): Promise<string> {
    caller.signal.throwIfAborted()
    const client = this.client
    if (client === null || this.status !== 'connected') throw new Error(`MCP 服务器 ${this.name} 没连着(${this.status}${this.error === null ? '' : `:${this.error}`})`)
    this.inFlight = caller
    let result: CallToolResult
    try {
      result = await client.callTool({ name: action, arguments: params }, { signal: caller.signal, timeout: MCP_CALL_TIMEOUT_MS })
    } catch (err) {
      throw new Error(`MCP 服务器 ${this.name} 调 ${action} 出错:${firstLine(err)}`)
    } finally {
      this.inFlight = null
    }
    if (result.isError === true) throw new Error(`MCP 服务器 ${this.name} 的 ${action} 答了错误:${contentText(result, () => null)}`)
    const images: Buffer[] = []
    const text = contentText(result, (image) => images.push(image))
    for (const [i, bytes] of images.entries()) caller.attachMedia({ name: `${action} 的图片 ${i + 1}`, ref: await caller.keepMedia(bytes, imageMimeOf(bytes) ?? 'image/png') })
    return text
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
    this.applyTools(tools).then(() => {
      if (generation === this.generation) this.announce()
    }, (failure: unknown) => { this.api.log.warn('mcp manual could not be written', { serverId: this.id, err: failure }) })
  }

  private async applyTools(tools: readonly McpRemoteTool[]): Promise<void> {
    const offered = tools.map(({ name, description, inputSchema, annotations }) => ({ name, description: description ?? '', inputSchema: { ...inputSchema }, readOnly: annotations?.readOnlyHint === true }))
    const manualFile = await this.manuals.write(this.card(), offered)
    this.offered = offered
    this.manualFile = manualFile
  }

  private dropTools(): void {
    this.offered = []
    this.manualFile = null
  }

  private setStatus(status: McpServerStatus, error: string | null): void {
    this.status = status
    this.error = error
    this.announce()
  }
}

/**
 * 结果的文字:text 块原样拼起来;图片块(或带图片 blob 的 resource 块)交给 keep,由调用方存成这次 bash 调用的附图,
 * 文字里写「[图片 N]」;认不出是图片、或超过单图上限的写一句说明;别的块一句「<type> 块」。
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
