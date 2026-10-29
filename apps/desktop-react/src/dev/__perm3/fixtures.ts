/**
 * **新后端**的审批夹具。
 *
 * 照 `packages/backend-next` 今天实际发的东西造:
 *   · `PermissionRequest{ title, effects, alwaysLabel }`(`permission-desk.ts`)
 *   · `askTitle` 缺省是 `` `${id} ${clipped(JSON.stringify(rawArgs))}` ``,
 *     bash 自己覆写成命令原文(`toolkit-tool-bash.ts`)
 *   · 效果词表 `fs_read / fs_write / shell_exec / mcp_call / mcp_consent / session_write`
 *
 * **没有 diff、没有 path、没有 metadata** —— 这是今天的事实,不是我省略。
 */

export type AskEffect = 'fs_write' | 'shell_exec' | 'fs_read' | 'mcp_call' | 'mcp_consent'

export interface Ask {
  /** 新后端的效果名(卡上按它分型)。 */
  effect: AskEffect
  /** 后端原话。今天卡上唯一的正文。 */
  title: string
  /** `alwaysLabel`:工具给的那颗「以后不问」的字;null/缺席 = 不画那一颗。 */
  alwaysLabel?: string | null
  /** 下面两格**新后端今天没有**,是补上之后的画法。 */
  path?: string
  diff?: string
  add?: number
  del?: number
}

const PATH = '/Users/yitiansong/data/code/start-electron/packages/backend/permission/permission-policy.ts'

/** 一次真改动的样子(给 diff 预览用)。 */
export const DEMO_DIFF = `@@ -221,8 +221,12 @@ function titleForEffect(input: EnforcePermissionPolicyInput, effect: PermissionEffect): string {
   if (effect.kind === 'bash') return String(effect.metadata?.command || 'Run bash command')
   if (effect.kind === 'mcp') return \`Run MCP tool: \${input.toolName}\`
-  if (effect.kind === 'file_write') return \`Write file: \${String(effect.metadata?.path || effect.resources[0] || '')}\`
+  if (effect.kind === 'file_write') {
+    const target = String(effect.metadata?.path || effect.resources[0] || '')
+    return target ? \`Write file: \${target}\` : 'Write file'
+  }
   if (effect.kind === 'file_destructive_edit') {
     return \`Overwrite file: \${String(effect.metadata?.path || '')}\`
   }
   return \`Use \${input.toolName}\`
`

/** write:今天后端发来的原样 —— `write {"path":…,"content":…}`,80 字截断。 */
export const WRITE_TODAY: Ask = {
  effect: 'fs_write',
  title:
    'write {"path":"/Users/yitiansong/data/code/start-electron/packages/backend/permission/permission-policy.ts","content":"import { enforcePermissionPolicy }',
}

/** write:后端补上 path / diff 之后(同一次调用,同一张卡)。 */
export const WRITE_RICH: Ask = {
  effect: 'fs_write',
  title: 'write permission-policy.ts',
  path: PATH,
  diff: DEMO_DIFF,
  add: 12,
  del: 3,
}

/** bash:`askTitle` = 命令原文;alwaysLabel 由命令规则算出(这里是一句代表性的)。 */
export const BASH: Ask = {
  effect: 'shell_exec',
  title: 'rm -rf dist && npm run build',
  alwaysLabel: '以后不问:允许 rm、npm 命令',
}

/** read:fs_read 缺省自动放行(`autoAllowEffects ?? ['fs_read']`),策略要求时才弹。 */
export const READ: Ask = {
  effect: 'fs_read',
  title: 'read {"path":"/Users/yitiansong/data/code/start-electron/CLAUDE.md"}',
}

/** send-file:效果也是 fs_read。 */
export const SEND_FILE: Ask = {
  effect: 'fs_read',
  title:
    'send-file {"path":"/Users/yitiansong/data/code/start-electron/reports/2026-10-permission-audit.pdf"}',
}

/** 远端工具调用的 id 形如 `mcp__<服务器>__<工具>`,`alwaysLabel` = 「这台以后自动」。 */
export const MCP_CALL: Ask = {
  effect: 'mcp_call',
  title: 'mcp__github__create_issue {"title":"审批卡重做","body":"把 diff 段併进卡里"}',
  alwaysLabel: '这台以后自动',
}

/** elicitation/create:标题是服务器那句原话,没有「以后自动」。 */
export const MCP_CONSENT: Ask = {
  effect: 'mcp_consent',
  title: '这台服务器想用计算器算一下 12 × 37,可以吗?',
}
