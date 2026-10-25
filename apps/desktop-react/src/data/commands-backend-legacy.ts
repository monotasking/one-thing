import { t } from '../i18n'
import type { CommandsBackend } from './commands-backend'
import { commandsPort } from './commands-port'
import { BUILTIN_COMMANDS, toPluginCommand } from './commands-source'
import type { CommandEntry, CommandOutcome } from './commands-source'
import { sessionsPort } from './sessions-port'

/**
 * **旧后端那一套斜杠命令实现**(S4-b 笔 9 从 `commands-source.ts` 原样搬来;冻结,只修 bug)。接缝是
 * `commands-backend.ts` 的 `CommandsBackend`,由 `data/backends.ts` 挑。
 *
 * 表 = `@shared/slash-commands` 那七条(`BUILTIN_COMMANDS`,没有一行自述 `requires` —— 旧后端什么都有);插件那一半
 * 走 `plugins.commands` / `plugins.executeCommand`;`/compact` 往会话命令总线上发一封信、只发不等;`/cd` 打会话的工作
 * 目录写面。判词(为什么只发不等、为什么 `/cd` 不开原生对话框、为什么后端的原话原样报)在 `commands-port.ts` 与
 * `commands-source.ts` 的文件头,搬家没改一个字的行为。
 *
 * 读的那两格(`BUILTIN_COMMANDS` / `toPluginCommand`)只在方法里用,不在模块求值时读 —— 它与 `commands-source.ts`
 * 互相引,求值次序不该让任何一边读到还没初始化的名字。
 */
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
    // 压缩的结果会以一张卡落在会话里(账本上的 `session/compacted`),
    // 所以这里**只发不等** —— 壳没有第二块地方去画「压缩中」。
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
