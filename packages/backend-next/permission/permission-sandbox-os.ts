import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SandboxManager, SandboxRuntimeConfig } from '@anthropic-ai/sandbox-runtime'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { canonicalPath } from './permission-canonical-path.js'
import type { SandboxRules } from './permission-sandbox-rules.js'
import { NO_SANDBOX, type CommandSandbox, type SandboxedCommand } from './permission-sandbox.js'
import { isWithin } from './permission-table.js'

type SrtManager = typeof SandboxManager

export interface OsSandboxOptions {
  readonly clock: Clock
  readonly log: Logger
}

const VIOLATION_SETTLE_MS = 100

const NOISE_VIOLATIONS = ['sysctl-read kern.iossupportversion']

const BASE_CONFIG: SandboxRuntimeConfig = {
  network: { allowedDomains: [], deniedDomains: [], allowLocalBinding: true },
  filesystem: { denyRead: [], allowWrite: [], denyWrite: [] },
  ignoreViolations: { '*': NOISE_VIOLATIONS },
}

const COMMAND_FAULT_CODES = new Set(['command_too_long', 'nul_in_path'])

export async function startOsSandbox(options: OsSandboxOptions): Promise<CommandSandbox> {
  try {
    const manager = await startSrt(options.log)
    options.log.info('command sandbox ready')
    return new OsSandbox(manager, await installRootOf(), options)
  } catch (err) {
    options.log.warn('command sandbox unavailable, every bash command will ask', { reason: messageOf(err) })
    return NO_SANDBOX
  }
}

async function startSrt(log: Logger): Promise<SrtManager> {
  if (process.platform === 'win32') throw new Error('Windows 还没接命令沙箱')
  const { SandboxManager: manager } = await import('@anthropic-ai/sandbox-runtime')
  if (!manager.isSupportedPlatform()) throw new Error(`平台 ${process.platform} 不支持命令沙箱`)
  const dependencies = manager.checkDependencies()
  for (const warning of dependencies.warnings) log.warn('command sandbox dependency warning', { warning })
  if (dependencies.errors.length > 0) throw new Error(`缺依赖:${dependencies.errors.join(';')}`)
  await manager.initialize(BASE_CONFIG, () => Promise.resolve(true), true)
  return manager
}

async function installRootOf(): Promise<string | null> {
  try {
    return await canonicalPath(path.dirname(fileURLToPath(import.meta.resolve('@anthropic-ai/sandbox-runtime/package.json'))))
  } catch {
    return null
  }
}

class OsSandbox implements CommandSandbox {
  private brokenBy: string | null = null
  private readonly warnedWritableRoots = new Set<string>()

  constructor(private readonly manager: SrtManager, private readonly installRoot: string | null, private readonly options: OsSandboxOptions) {}

  available(): boolean {
    return this.brokenBy === null
  }

  async wrap(command: string, rules: SandboxRules, commandId: string, signal: AbortSignal): Promise<SandboxedCommand> {
    if (this.brokenBy !== null) throw new Error(`命令沙箱已经停用:${this.brokenBy}`)
    this.warnIfInstallWritable(rules)
    const filesystem = { allowWrite: [...rules.allowWrite], denyWrite: [...rules.denyWrite], denyRead: [...rules.denyRead] }
    try {
      const wrapped = await this.manager.wrapWithSandbox(command, 'bash', { filesystem }, signal, { commandId })
      return { command: wrapped, finished: (failed) => this.finished(commandId, failed) }
    } catch (err) {
      if (signal.aborted) throw err
      if (!COMMAND_FAULT_CODES.has(codeOf(err))) this.breakDown(err)
      throw new Error(`命令沙箱包不了这条命令,没有跑:${messageOf(err)}`)
    }
  }

  dispose(): Promise<void> {
    return this.manager.reset()
  }

  private async finished(commandId: string, failed: boolean): Promise<readonly string[]> {
    if (failed) await new Promise<void>((resolve) => { this.options.clock.setTimeout(resolve, VIOLATION_SETTLE_MS) })
    const lines = this.manager.getSandboxViolationStore().getViolationsForCommand(commandId).map((violation) => violation.line)
    this.manager.cleanupAfterCommand()
    return lines
  }

  private breakDown(err: unknown): void {
    this.brokenBy = messageOf(err)
    this.options.log.warn('command sandbox failed, every bash command will ask from now on', { err })
  }

  private warnIfInstallWritable(rules: SandboxRules): void {
    const root = this.installRoot
    const writable = root === null ? undefined : rules.allowWrite.find((dir) => isWithin(root, dir))
    if (writable === undefined || this.warnedWritableRoots.has(writable)) return
    this.warnedWritableRoots.add(writable)
    this.options.log.warn('command sandbox runtime is writable from inside the sandbox', { installRoot: root, writable })
  }
}

function codeOf(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : ''
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
