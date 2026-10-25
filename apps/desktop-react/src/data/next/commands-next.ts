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

/**
 * **新后端那一套斜杠命令**(S4-b 笔 9;接缝 `../commands-backend.ts`;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md`
 * §6 笔 9、交接 U48 ②)。
 *
 * ── 表:三条,每条自述 `requires` ─────────────────────────────────────────
 * `/new`、`/cd`、`/compact` 三条(U48 ②:`/goal` 随 goal 退役,`/kegel`、`/pomodoro` 随各自功能藏,旧插件那一半不要)。
 * 名字、说明、用法照旧取自 `@shared/slash-commands`(壳不现造);每一行写明它要哪份契约 —— `/new` 与 `/cd` 要 `session`,
 * `/compact` 要 `historyCompact`(装没装压缩扩展由后端说)—— 读表的人按它筛(`platform/backend-capabilities.ts`)。
 * 以后扩展登记自己的 `/` 命令,就是这张表上多一行。
 *
 * ── 三条动作 ─────────────────────────────────────────────────────────────
 *  · `/new`:不在这里 —— 建会话的编排点在 `expose/store.newSession`,`commands-source.executeCommand` 照旧经调用现场交来的
 *    `startSession` 走;
 *  · `/compact`:`historyCompact.compact`,压**这条会话此刻看着的那条分支**(本机记着的那条,`session-view-state`;
 *    没记过就是根分支)。新后端没有「正在压缩」的信号(压完才落一条 `session/compacted`),而一次压缩要请模型写摘要、
 *    可能要好几秒 —— 所以**在飞期间挂一条「正在压缩上下文…」**,压完撤掉;压成了屏上出折痕(折账里的那一条),
 *    没压成按错误码说一句人话;
 *  · `/cd <路径>`:`session.setWorkdir`。路径原样交(`~` 与相对路径契约说由客户端解析,壳今天不替人猜家目录;
 *    写相对路径后端答 `WORKDIR_NOT_ABSOLUTE`,这里换成一句「要写绝对路径」)。
 * 插件命令:没有,表答空(不是失败)。
 */

/** 新后端的内置命令:id → 它要哪份契约。表的次序照 `@shared/slash-commands`。 */
const NEXT_BUILTIN_REQUIRES: Readonly<Record<string, string>> = {
  new: sessionContract.id,
  cd: sessionContract.id,
  compact: historyCompactContract.id,
}

/**
 * 新后端的内置命令表。**用到才摆**(第一次读时摆一次、之后同一份):它要 `commands-source.argHintOf`,而那只文件
 * 反过来引这里的实现类 —— 模块求值时不读对方的名字,两边谁先被引都不会读到还没初始化的东西。
 */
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

/** 具名错误的码(形不对就是 undefined)。 */
function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code
}

/** `/compact` 没压成:认得出的码换一句人话,别的照抄后端原话。 */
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

/** `/cd` 没换成:认得出的码换一句人话,别的照抄后端原话。 */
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
