import { t } from '../i18n'
import type { CommandsBackend } from './commands-backend'
import { commandsPort } from './commands-port'
import { BUILTIN_COMMANDS, toPluginCommand } from './commands-source'
import type { CommandEntry, CommandOutcome } from './commands-source'
import { sessionsPort } from './sessions-port'

export class LegacyCommandsBackend implements CommandsBackend {
  get builtin(): readonly CommandEntry[] {
    return BUILTIN_COMMANDS
  }

  async listPluginCommands(): Promise<CommandEntry[]> {
    const port = await commandsPort()
    const response = await port.listPluginCommands()
    if (!response.success) throw new Error(response.error || 'plugins.commands')
    return (response.commands ?? []).map(toPluginCommand)
  }

  async executePluginCommand(name: string, args: string, sessionId: string): Promise<CommandOutcome> {
    try {
      const port = await commandsPort()
      const response = await port.executePluginCommand(name, args, sessionId)
      if (!response.success) {
        return { kind: 'failed', error: response.error || t('command.failed', { name }) }
      }
      return { kind: 'done', message: response.message }
    } catch (error) {
      return { kind: 'failed', error: error instanceof Error ? error.message : String(error) }
    }
  }

  async compact(sessionId: string): Promise<CommandOutcome> {
    try {
      const port = await commandsPort()
      const response = await port.compactContext(sessionId)
      if (!response?.success) {
        return { kind: 'failed', error: response?.error || t('command.compactFailed') }
      }
      return { kind: 'done', message: t('command.compactStarted') }
    } catch (error) {
      return { kind: 'failed', error: error instanceof Error ? error.message : String(error) }
    }
  }

  async changeWorkdir(sessionId: string, path: string): Promise<CommandOutcome> {
    try {
      const port = await sessionsPort()
      const response = await port.updateWorkingDirectory(sessionId, path)
      if (!response.success) {
        return { kind: 'failed', error: response.error || t('command.failed', { name: '/cd' }) }
      }
      return { kind: 'done', message: t('command.cdDone', { path }) }
    } catch (error) {
      return { kind: 'failed', error: error instanceof Error ? error.message : String(error) }
    }
  }
}
