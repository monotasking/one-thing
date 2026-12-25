import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv'
import type { JsonSchemaValidator } from '@modelcontextprotocol/client'
import { ToolDeniedError, clipped, type ExtensionApi, type ExtensionTexts, type AnsweringCommand, type ShellCommandContext, type ShellCommandRequest, type ShellCommandResult } from '@onething/backend-next/extension'
import { McpParamsError, paramLines, paramsOf } from './mcp-call-params.js'
import type { McpAction, McpConnection } from './mcp-connection.js'
import type { McpManuals } from './mcp-manual.js'

export const MCP_CALL_COMMAND = 'mcp-call'

export const MCP_CALL_ACTION = 'mcp_call'

export const MCP_ALWAYS_LABEL = '这台以后自动'

export const MCP_CALL_TEXT_FILE = 'mcp-call.md'

const HELP = '--help'

export interface McpCallServers {
  visibleTo(sessionId: string): Promise<readonly McpConnection[]>
}

export class McpCall implements AnsweringCommand {
  readonly name = MCP_CALL_COMMAND
  private readonly validator = new AjvJsonSchemaValidator()

  constructor(private readonly servers: McpCallServers, private readonly manuals: McpManuals, private readonly texts: ExtensionTexts, private readonly log: ExtensionApi['log']) {}

  async run({ args, stdin }: ShellCommandRequest, ctx: ShellCommandContext): Promise<ShellCommandResult> {
    const [serverId, actionName, ...rest] = args
    const servers = await this.servers.visibleTo(ctx.sessionId)
    const list = this.text('servers', { servers: servers.map((server) => server.entry()).join('\n') })
    if (serverId === undefined || serverId === HELP) return answered(list)
    const server = servers.find(({ id }) => id === serverId)
    if (server === undefined) return refused(this.text('no-server', { server: serverId }), list)
    const { status, error } = server.card()
    if (status !== 'connected') return refused(this.text('not-connected', { server: serverId, status, reason: error === null ? '' : `: ${error}` }))
    if (actionName === undefined || actionName === HELP) return answered(this.manuals.body(server.id, server.actions()))
    const action = server.actions().find(({ name }) => name === actionName)
    if (action === undefined) return refused(this.text('no-action', { server: serverId, action: actionName }), this.manuals.index(server.actions()))
    if (rest.length === 1 && rest[0] === HELP) return answered(this.usage(server, action))
    return this.call(server, action, rest, stdin, ctx)
  }

  private async call(server: McpConnection, action: McpAction, args: readonly string[], stdin: string, ctx: ShellCommandContext): Promise<ShellCommandResult> {
    let params: Record<string, unknown>
    try {
      params = this.checked(action, paramsOf(action.inputSchema, args, stdin))
    } catch (err) {
      if (err instanceof McpParamsError) return refused(this.text('bad-params', { problem: err.message }), this.usage(server, action))
      throw err
    }
    try {
      if (server.approval() !== 'auto') {
        await ctx.sys.ask({ kind: MCP_CALL_ACTION, title: `${server.id} ${action.name} ${clipped(JSON.stringify(params))}`, always: { label: MCP_ALWAYS_LABEL, remember: () => server.approveAutomatically() } })
      }
      return answered(await server.call(action.name, params, ctx))
    } catch (err) {
      if (err instanceof ToolDeniedError) return refused(err.by === 'policy' ? this.text('denied-unasked') : this.text('denied', { by: err.by }))
      return refused(this.text('failed', { problem: err instanceof Error ? err.message : String(err) }))
    }
  }

  private checked(action: McpAction, params: Record<string, unknown>): Record<string, unknown> {
    const checked = this.validatorOf(action)?.(params)
    if (checked !== undefined && !checked.valid) throw new McpParamsError(checked.errorMessage)
    return params
  }

  private validatorOf(action: McpAction): JsonSchemaValidator<Record<string, unknown>> | null {
    try {
      return this.validator.getValidator<Record<string, unknown>>(action.inputSchema)
    } catch (err) {
      this.log.warn('mcp action schema could not be compiled, params are not checked', { action: action.name, err })
      return null
    }
  }

  private usage(server: McpConnection, action: McpAction): string {
    return this.text('action', { server: server.id, action: action.name, description: action.description, params: paramLines(action.inputSchema) })
  }

  private text(key: string, values?: Readonly<Record<string, string>>): string {
    return this.texts.section(MCP_CALL_TEXT_FILE, key, values)
  }
}

function answered(stdout: string): ShellCommandResult {
  return { stdout, stderr: '', exitCode: 0 }
}

function refused(...parts: readonly string[]): ShellCommandResult {
  return { stdout: '', stderr: parts.join('\n\n'), exitCode: 1 }
}
