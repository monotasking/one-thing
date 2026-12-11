import { useMemo } from 'react'
import { create } from 'zustand'
import { SHARED_SLASH_COMMANDS } from '@shared/slash-commands'
import type { PluginCommandInfo } from '@shared/ipc/plugins'
import { backendHas, useBackendHas } from '../platform/backend-capabilities'
import { chooseBackend } from './backends'
import type { CommandsBackend } from './commands-backend'
import { LegacyCommandsBackend } from './commands-backend-legacy'
import { NextCommandsBackend } from './next/commands-next'
import { t } from '../i18n'
import type { CommandSpec } from '../composer/types'



export type CommandKind = 'builtin' | 'skill' | 'plugin' | 'dev' | 'agent'

export interface CommandEntry extends CommandSpec {
  id: string
  kind: CommandKind
  usage: string
  insertText: string
  allowArgs: boolean
  argHint?: string
  action?: 'ask-demo'
  requires?: string
}

export function argHintOf(usage: string): string | undefined {
  const rest = usage.replace(/^\S+/, '')
  const bracket = /\[[^\]]*\]/.exec(rest)
  const angle = /<[^>]*>/.exec(rest)
  if (bracket && angle) return bracket.index <= angle.index ? bracket[0] : angle[0]
  return bracket?.[0] ?? angle?.[0]
}

export const RUNNABLE_BUILTIN_IDS = ['new', 'compact', 'cd'] as const

export const BUILTIN_COMMANDS: CommandEntry[] = SHARED_SLASH_COMMANDS.map((command) => ({
  id: command.id,
  name: command.displayLabel,
  desc: command.description,
  usage: command.usage,
  kind: 'builtin' as const,
  insertText: command.insertText,
  allowArgs: command.allowArgs === true,
  argHint: command.allowArgs === true ? argHintOf(command.usage) : undefined,
}))


const legacyCommands = (): CommandsBackend => new LegacyCommandsBackend()
const nextCommands = (): CommandsBackend => new NextCommandsBackend()

export function commandsBackend(): CommandsBackend {
  return chooseBackend({ legacy: legacyCommands, next: nextCommands })
}

export function builtinCommands(): readonly CommandEntry[] {
  return commandsBackend().builtin.filter((entry) => backendHas(entry.requires))
}

export function useBuiltinCommands(): readonly CommandEntry[] {
  const has = useBackendHas()
  return useMemo(() => commandsBackend().builtin.filter((entry) => has(entry.requires)), [has])
}

export function toPluginCommand(info: PluginCommandInfo): CommandEntry {
  const name = info.name.startsWith('/') ? info.name : `/${info.name}`
  return {
    id: info.id,
    name,
    desc: info.description,
    usage: info.usage || name,
    kind: 'plugin',
    insertText: `${name} `,
    allowArgs: true,
    argHint: argHintOf(info.usage || name),
  }
}

export const DEV_COMMANDS_VISIBLE: boolean = import.meta.env.DEV === true

export interface CommandTables {
  builtin: readonly CommandEntry[]
  skill?: readonly CommandEntry[]
  plugin?: readonly CommandEntry[]
  dev?: readonly CommandEntry[]
  devVisible?: boolean
}

export function withoutBuiltinCollisions(
  entries: readonly CommandEntry[],
  builtin: readonly CommandEntry[] = BUILTIN_COMMANDS,
): CommandEntry[] {
  const taken = new Set(builtin.map((entry) => commandTokenOf(entry)))
  return entries.filter((entry) => !taken.has(commandTokenOf(entry)))
}

export function mergeCommands({
  builtin,
  skill = [],
  plugin = [],
  dev = [],
  devVisible = DEV_COMMANDS_VISIBLE,
}: CommandTables): CommandEntry[] {
  const merged = [
    ...builtin,
    ...dev,
    ...withoutBuiltinCollisions(skill, builtin),
    ...withoutBuiltinCollisions(plugin, builtin),
  ]
  return devVisible ? merged : merged.filter((entry) => entry.kind !== 'dev')
}

export function commandTokenOf(entry: CommandSpec): string {
  return entry.name.replace(/^\//, '').toLowerCase()
}

export function parseDraftCommand(text: string): { token: string; args: string } | null {
  const match = /^\/([a-zA-Z0-9_-]+)(?:\s+(.*))?$/.exec(text.trim())
  if (!match) return null
  return { token: match[1].toLowerCase(), args: (match[2] ?? '').trim() }
}

export function findCommand(
  commands: readonly CommandEntry[],
  token: string,
): CommandEntry | undefined {
  const normalized = token.toLowerCase()
  return commands.find((entry) => commandTokenOf(entry) === normalized)
}


export type CommandOutcome =
  | { kind: 'sendAsText' }
  | { kind: 'done'; message?: string }
  | { kind: 'failed'; error: string }

export interface CommandContext {
  sessionId: string
  startSession(): Promise<string | undefined>
}

export async function executeCommand(
  entry: CommandEntry,
  args: string,
  ctx: CommandContext,
): Promise<CommandOutcome> {
  const usage = (): CommandOutcome => ({ kind: 'failed', error: t('command.usage', { usage: entry.usage }) })
  const needsSession = (): CommandOutcome => ({ kind: 'failed', error: t('command.needsSession') })

  if (!entry.allowArgs && args) return usage()

  if (entry.kind === 'skill') return { kind: 'sendAsText' }
  if (entry.kind === 'agent') return { kind: 'sendAsText' }

  if (entry.kind === 'plugin') {
    if (!ctx.sessionId) return needsSession()
    return commandsBackend().executePluginCommand(entry.name, args, ctx.sessionId)
  }

  switch (entry.id) {
    case 'new': {
      const sessionId = await ctx.startSession()
      return sessionId ? { kind: 'done' } : { kind: 'failed', error: '' }
    }
    case 'compact': {
      if (!ctx.sessionId) return needsSession()
      return commandsBackend().compact(ctx.sessionId)
    }
    case 'cd': {
      if (!args) return usage()
      if (!ctx.sessionId) return needsSession()
      return commandsBackend().changeWorkdir(ctx.sessionId, args)
    }
    default:
      return { kind: 'sendAsText' }
  }
}


export type PluginCommandsStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface CommandsSourceState {
  pluginStatus: PluginCommandsStatus
  pluginCommands: CommandEntry[]
  ensurePluginCommands(): Promise<void>
  reset(): void
}

export const useCommandsSource = create<CommandsSourceState>()((set, get) => {
  let inflight: Promise<void> | undefined

  return {
    pluginStatus: 'idle',
    pluginCommands: [],

    ensurePluginCommands: async () => {
      if (get().pluginStatus === 'ready') return
      inflight ??= (async () => {
        set({ pluginStatus: 'loading' })
        try {
          set({ pluginStatus: 'ready', pluginCommands: await commandsBackend().listPluginCommands() })
        } catch {
          set({ pluginStatus: 'error', pluginCommands: [] })
        } finally {
          inflight = undefined
        }
      })()
      return inflight
    },

    reset: () => {
      inflight = undefined
      set({ pluginStatus: 'idle', pluginCommands: [] })
    },
  }
})
