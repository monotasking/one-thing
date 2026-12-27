import { Client, type CallToolResult, type ElicitRequest, type ElicitResult, type Tool as McpRemoteTool } from '@modelcontextprotocol/client'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { MCP_CALL_TIMEOUT_MS } from './mcp-connection.js'
import type { McpServerSettings, McpSettings } from './mcp-settings.js'
import type { McpTransportOpener } from './mcp-transport.js'

/**
 * 别的扩展借 MCP 扩展的连接代码起一只自己的客户端(不进 mcp.servers、不生成 SKILL.md、不登记命令)。
 * computer 扩展的 Codex 驱动用它;询问由借用方自己答。
 */
export interface McpOpenedClient {
  readonly tools: readonly McpRemoteTool[]
  call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<CallToolResult>
  close(): Promise<void>
  /** 连接断了(子进程退出、连接掉了);带一句原因。 */
  onClose(listener: (reason: string) => void): void
}

export interface McpOpenClientOptions {
  onElicit(params: ElicitRequest['params']): Promise<ElicitResult>
}

export interface McpClientExports extends Record<string, unknown> {
  openClient(server: McpServerSettings, options: McpOpenClientOptions): Promise<McpOpenedClient>
  /** 设置 mcp.servers 现在配了哪些服务器(只读);借用方用来提示「两只客户端占着同一个服务」。 */
  configured(): readonly McpServerSettings[]
}

export function mcpClientExports(api: ExtensionApi, openTransport: McpTransportOpener): McpClientExports {
  return {
    configured: () => api.settings.get<McpSettings>().servers,
    async openClient(server, options) {
      const client = new Client({ name: 'onething', version: '0.0.0' }, { capabilities: { elicitation: { form: {} } } })
      client.setRequestHandler('elicitation/create', (request) => options.onElicit(request.params))
      const listeners: Array<(reason: string) => void> = []
      const handle = openTransport(server)
      const state = { closing: false }
      client.onclose = () => {
        if (state.closing) return
        const tail = handle.stderrTail().split('\n').map((line) => line.trim()).filter((line) => line !== '').at(-1)
        for (const listener of listeners) listener(tail === undefined ? '连接断了' : `连接断了;stderr 最后一行:${tail.slice(0, 300)}`)
      }
      client.onerror = (err) => { api.log.debug('borrowed mcp client error', { serverId: server.id, err }) }
      try {
        await client.connect(handle.transport)
        const { tools } = await client.listTools()
        api.log.info('borrowed mcp client connected', { serverId: server.id, pid: handle.pid(), tools: tools.length })
        return {
          tools,
          call: (name, args, signal) => client.callTool({ name, arguments: args }, { signal, timeout: MCP_CALL_TIMEOUT_MS }) as Promise<CallToolResult>,
          close: async () => {
            state.closing = true
            await client.close().catch(() => undefined)
          },
          onClose: (listener) => { listeners.push(listener) },
        }
      } catch (err) {
        state.closing = true
        await client.close().catch(() => undefined)
        throw err
      }
    },
  }
}
