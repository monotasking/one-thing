import type { CommandEntry, CommandOutcome } from './commands-source'

/**
 * **斜杠命令这一面的接缝**(S4-b 笔 9;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.2、§6 笔 9)。
 *
 * `commands-source.ts` 里随后端而变的是三件事:**表**(内置那几条是哪几条)、**插件那一半**(有没有、怎么拉怎么跑)与
 * **动作类命令打到哪**(`/compact`、`/cd`)。这三件经这里走,各后端一套实现(旧的在 `commands-backend-legacy.ts`,新的在
 * `next/commands-next.ts`),只在 `backends.ts` 挑;判「这句话是不是命令」、合表的次序、`/new` 走建会话的编排点、
 * 用法错与没有会话的那两句话都留在 `commands-source.ts`,两套共用。
 *
 * ── 表里每行自述 `requires` ─────────────────────────────────────────────
 * 新后端的内置命令每一行写明它要哪份契约(`/compact` 要 `historyCompact`),后端没挂那份契约就不列 —— 判据只有
 * `platform/backend-capabilities.ts` 那一句,`commands-source.ts` 读表时问它。以后扩展登记的 `/` 命令就是表上多一行
 * (带它自己的 `requires`),输入框零改动。
 */
export interface CommandsBackend {
  /** 内置那几条(编译期一份表;读表的人按每行的 `requires` 筛)。 */
  readonly builtin: readonly CommandEntry[]
  /**
   * 插件命令表。这一侧没有插件命令时答空表(不是失败);拉不到时抛 —— 调用方静默降级成只剩内置那几条
   * (`commands-source.ensurePluginCommands`)。
   */
  listPluginCommands: () => Promise<CommandEntry[]>
  /** 跑一条插件命令(带斜杠的原名 + 原样的参数那一截)。 */
  executePluginCommand: (name: string, args: string, sessionId: string) => Promise<CommandOutcome>
  /** `/compact`:压一次这条会话的上下文。 */
  compact: (sessionId: string) => Promise<CommandOutcome>
  /** `/cd <路径>`:换这条会话的工作目录。 */
  changeWorkdir: (sessionId: string, path: string) => Promise<CommandOutcome>
}
