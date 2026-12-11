import type { ContractClient } from '@onething/client-next/client-next-client'
import { historyCompactContract, type HistoryCompactContract } from '@onething/contract/history-compact'
import { sessionContract, type SessionContract } from '@onething/contract/session'
import { SHARED_SLASH_COMMANDS } from '@shared/slash-commands'
import { t } from '../../i18n'
import { retractNotify, notify } from '../../services/notify'
import type { CommandsBackend } from '../commands-backend'
import { argHintOf } from '../commands-source'
import type { CommandEntry, CommandOutcome } from '../commands-source'
import { messageOf } from '../kernel'
import { readSessionBranch } from '../session-view-state'
import { nextApi } from './next-connection'


const NEXT_BUILTIN_REQUIRES: Readonly<Record<string, string>> = {
  new: sessionContract.id,
  cd: sessionContract.id,
  compact: historyCompactContract.id,
}

let nextBuiltin: readonly CommandEntry[] | undefined
export function nextBuiltinCommands(): readonly CommandEntry[] {
  nextBuiltin ??= SHARED_SLASH_COMMANDS.filter((command) => command.id in NEXT_BUILTIN_REQUIRES).map((command) => ({
    id: command.id,
    name: command.displayLabel,
    desc: command.description,
    usage: command.usage,
    kind: 'builtin' as const,
    insertText: command.insertText,
    allowArgs: command.allowArgs === true,
    argHint: command.allowArgs === true ? argHintOf(command.usage) : undefined,
    requires: NEXT_BUILTIN_REQUIRES[command.id],
  }))
  return nextBuiltin
}

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code
}

export function compactFailureText(error: unknown): string {
  switch (codeOf(error)) {
    case 'SESSION_RUNNING':
      return t('command.nextCompactRunning')
    case 'NOTHING_TO_COMPACT':
      return t('command.nextCompactNothing')
    case 'COMPACT_STALE':
      return t('command.nextCompactStale')
    case 'COMPACT_FAILED':
      return t('command.nextCompactFailed')
    default:
      return messageOf(error)
  }
}

export function workdirFailureText(error: unknown): string {
  switch (codeOf(error)) {
    case 'WORKDIR_NOT_ABSOLUTE':
      return t('command.nextCdNotAbsolute')
    case 'WORKDIR_NOT_FOUND':
      return t('command.nextCdNotFound')
    case 'CHAT_WITH_WORKDIR':
      return t('command.nextCdChat')
    case 'WORKDIR_FOLLOWS_PROJECT':
      return t('command.nextCdThread')
    case 'SESSION_HAS_CHILDREN':
      return t('command.nextCdProject')
    case 'SESSION_RUNNING':
      return t('command.nextCdRunning')
    default:
      return messageOf(error)
  }
}

export interface NextCommandsDeps {
  readonly session: () => Promise<ContractClient<SessionContract>>
  readonly historyCompact: () => Promise<ContractClient<HistoryCompactContract>>
}

const DEFAULT_DEPS: NextCommandsDeps = {
  session: () => nextApi(sessionContract),
  historyCompact: () => nextApi(historyCompactContract),
}

export class NextCommandsBackend implements CommandsBackend {
  readonly #deps: NextCommandsDeps

  constructor(deps: NextCommandsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  get builtin(): readonly CommandEntry[] {
    return nextBuiltinCommands()
  }

  async listPluginCommands(): Promise<CommandEntry[]> {
    return []
  }

  async executePluginCommand(name: string): Promise<CommandOutcome> {
    return { kind: 'failed', error: t('command.failed', { name }) }
  }

  async compact(sessionId: string): Promise<CommandOutcome> {
    const branchId = readSessionBranch(sessionId)
    const pending = notify({ level: 'info', source: 'composer.command', title: t('command.nextCompacting') })
    try {
      const client = await this.#deps.historyCompact()
      await client.commands.compact({ sessionId, ...(branchId ? { branchId } : {}) })
      return { kind: 'done', message: t('command.nextCompactDone') }
    } catch (error) {
      return { kind: 'failed', error: compactFailureText(error) }
    } finally {
      retractNotify(pending)
    }
  }

  async changeWorkdir(sessionId: string, path: string): Promise<CommandOutcome> {
    try {
      const client = await this.#deps.session()
      const answer = await client.commands.setWorkdir({ sessionId, workdir: path })
      return { kind: 'done', message: t('command.cdDone', { path: answer.workdir }) }
    } catch (error) {
      return { kind: 'failed', error: workdirFailureText(error) }
    }
  }
}
