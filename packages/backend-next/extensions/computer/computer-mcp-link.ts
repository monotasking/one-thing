import type { CallToolResult, ElicitRequest, ElicitResult, Tool as McpRemoteTool } from '@modelcontextprotocol/client'
import type { ExtensionApi } from '@onething/backend-next/extension'
import type { McpOpenedClient } from '../mcp/mcp-extension.js'
import type { ComputerCallFacts } from './computer-driver.js'

/** 驱动背后的 MCP 服务把「客户端连着」当作「正占着」:空闲这么久就断开,下次调用再连。 */
export const COMPUTER_MCP_IDLE_DISCONNECT_MS = 60_000

export interface ComputerMcpLinkDeps {
  /** 错误里怎么称呼这台服务,如「Codex 的电脑操控」。 */
  readonly label: string
  open(options: { onElicit(params: ElicitRequest['params']): Promise<ElicitResult> }): Promise<McpOpenedClient>
  /** 服务反过来问一句时怎么答;inFlight 是正在跑的那次调用(没有就是 null)。 */
  answer(params: ElicitRequest['params'], inFlight: ComputerCallFacts | null): Promise<ElicitResult>
  readonly clock: ExtensionApi['clock']
  readonly log: ExtensionApi['log']
  readonly idleMs?: number
}

/**
 * 驱动借 MCP 扩展起的那一只客户端:懒连、调用排队(同一台服务一次一条)、空闲断开、断了下次重连。
 * 驱动只管「调哪只工具、参数怎么拼、结果怎么读」。
 */
export class ComputerMcpLink {
  private client: Promise<McpOpenedClient> | null = null
  private running: ComputerCallFacts | null = null
  private calls: Promise<void> = Promise.resolve()
  private cancelIdle: (() => void) | null = null

  constructor(private readonly deps: ComputerMcpLinkDeps) {}

  /** 正在跑的那次调用;服务反问时用它判断该不该答应。 */
  inFlight(): ComputerCallFacts | null {
    return this.running
  }

  call(call: ComputerCallFacts, toolName: string, args: (tool: McpRemoteTool) => Record<string, unknown>): Promise<CallToolResult> {
    const result = this.calls.then(() => this.callNow(call, toolName, args))
    this.calls = result.then(() => undefined, () => undefined)
    return result
  }

  async close(): Promise<void> {
    this.cancelIdle?.()
    this.cancelIdle = null
    const client = this.client
    this.client = null
    await client?.then((opened) => opened.close(), () => undefined)
  }

  private async callNow(call: ComputerCallFacts, toolName: string, args: (tool: McpRemoteTool) => Record<string, unknown>): Promise<CallToolResult> {
    call.signal.throwIfAborted()
    this.cancelIdle?.()
    const client = await this.connected()
    const tool = client.tools.find(({ name }) => name === toolName)
    if (tool === undefined) throw new Error(`${this.deps.label}没有 ${toolName} 这只工具(它有:${client.tools.map(({ name }) => name).join('、')})`)
    this.running = call
    try {
      const result = await client.call(toolName, args(tool), call.signal)
      if (result.isError === true) throw new Error(`${this.deps.label}的 ${toolName} 答了错误:${mcpTextOf(result).slice(0, 300)}`)
      return result
    } finally {
      this.running = null
      this.cancelIdle = this.deps.clock.setTimeout(() => { void this.close() }, this.deps.idleMs ?? COMPUTER_MCP_IDLE_DISCONNECT_MS)
    }
  }

  private connected(): Promise<McpOpenedClient> {
    if (this.client !== null) return this.client
    const opening = this.deps.open({ onElicit: (params) => this.deps.answer(params, this.running) }).then((client) => {
      client.onClose((reason) => {
        this.deps.log.warn('computer driver disconnected', { driver: this.deps.label, reason })
        if (this.client === opening) this.client = null
      })
      return client
    })
    this.client = opening
    opening.catch(() => { if (this.client === opening) this.client = null })
    return opening
  }
}

export function mcpTextOf(result: CallToolResult): string {
  return result.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
}

export function mcpImageOf(result: CallToolResult): Uint8Array | null {
  const image = result.content.find((block) => block.type === 'image')
  return image?.type === 'image' ? Buffer.from(image.data, 'base64') : null
}
