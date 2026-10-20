import type { SandboxRules } from './permission-sandbox-rules.js'

export interface SandboxedCommand {
  readonly command: string
  finished(failed: boolean): Promise<readonly string[]>
}

export interface CommandSandbox {
  available(): boolean
  wrap(command: string, rules: SandboxRules, commandId: string, signal: AbortSignal): Promise<SandboxedCommand>
  dispose(): Promise<void>
}

export const NO_SANDBOX: CommandSandbox = {
  available: () => false,
  wrap: () => Promise.reject(new Error('这台后端没有命令沙箱')),
  dispose: () => Promise.resolve(),
}
