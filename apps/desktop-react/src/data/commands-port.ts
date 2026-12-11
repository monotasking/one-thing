import { pluginsRouter } from '@shared/ipc/plugins'
import type {
  ExecutePluginCommandResponse,
  GetPluginCommandsResponse,
} from '@shared/ipc/plugins'
import {
  sessionCommandRouter,
  type SessionCommandEmitResult,
} from '@shared/ipc/session-command'

export interface CommandsPort {
  ready(): Promise<unknown>
  listPluginCommands(): Promise<GetPluginCommandsResponse>
  executePluginCommand(
    commandName: string,
    args: string,
    sessionId: string,
  ): Promise<ExecutePluginCommandResponse>
  compactContext(sessionId: string): Promise<SessionCommandEmitResult>
}

let port: CommandsPort | undefined

export function configureCommandsPort(next: CommandsPort | undefined): void {
  port = next
}

async function realPort(): Promise<CommandsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const pluginsApi = client.api(pluginsRouter)
  const sessionCommands = client.api(sessionCommandRouter)
  const { SESSION_COMMAND_TYPES } = await import('@shared/events/session-commands')
  return {
    ready: () => whenConnected(),
    listPluginCommands: () => pluginsApi.commands({}),
    executePluginCommand: (commandName, args, sessionId) =>
      pluginsApi.executeCommand({ commandName, args, sessionId }),
    compactContext: (sessionId) =>
      sessionCommands.emit({
        sessionId,
        command: { type: SESSION_COMMAND_TYPES.COMPACT_CONTEXT, manual: true },
      }),
  }
}

let pending: Promise<CommandsPort> | undefined

export function commandsPort(): Promise<CommandsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
