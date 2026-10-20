import { promises as fs } from 'node:fs'
import { sandboxRules, type CommandSandbox, type PermissionTable } from '@onething/backend-next/permission'
import type { CallSandbox } from './toolkit-tool.js'

export const SANDBOX_STOPPED = '命令沙箱停用了,这条命令没有跑;再调一次会先问用户'

export function callSandbox(sandbox: CommandSandbox, table: PermissionTable, commandId: string, signal: AbortSignal): CallSandbox {
  return {
    enter: async (command) => {
      if (!sandbox.available()) throw new Error(SANDBOX_STOPPED)
      await fs.mkdir(table.tempDir, { recursive: true, mode: 0o700 })
      return sandbox.wrap(`export TMPDIR=${shellQuoted(table.tempDir)}\n${command}`, sandboxRules(table), commandId, signal)
    },
  }
}

function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`
}
