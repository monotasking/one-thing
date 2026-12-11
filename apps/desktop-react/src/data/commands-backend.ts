import type { CommandEntry, CommandOutcome } from './commands-source'

export interface CommandsBackend {
  readonly builtin: readonly CommandEntry[]
  listPluginCommands: () => Promise<CommandEntry[]>
  executePluginCommand: (name: string, args: string, sessionId: string) => Promise<CommandOutcome>
  compact: (sessionId: string) => Promise<CommandOutcome>
  changeWorkdir: (sessionId: string, path: string) => Promise<CommandOutcome>
}
