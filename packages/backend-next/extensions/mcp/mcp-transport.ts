import { StreamableHTTPClientTransport, type Transport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import type { McpServerSettings } from './mcp-settings.js'

export interface McpTransportHandle {
  readonly transport: Transport
  pid(): number | null
  stderrTail(): string
}

export type McpTransportOpener = (server: McpServerSettings) => McpTransportHandle

const STDERR_TAIL_CHARS = 2_000

export function openMcpTransport(server: McpServerSettings): McpTransportHandle {
  if (server.transport === 'http') {
    const transport = new StreamableHTTPClientTransport(new URL(server.url), server.headers === undefined ? undefined : { requestInit: { headers: server.headers } })
    return { transport, pid: () => null, stderrTail: () => '' }
  }
  const transport = new StdioClientTransport({
    command: server.command,
    args: [...server.args],
    ...(server.env === undefined ? {} : { env: server.env }),
    ...(server.cwd === undefined ? {} : { cwd: server.cwd }),
    stderr: 'pipe',
  })
  const stderr = { tail: '' }
  transport.stderr?.on('data', (chunk: unknown) => { stderr.tail = `${stderr.tail}${String(chunk)}`.slice(-STDERR_TAIL_CHARS) })
  return { transport, pid: () => transport.pid, stderrTail: () => stderr.tail }
}
