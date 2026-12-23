import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import { GIT_SWITCH_TIMEOUT_MS } from '@onething/contract/git'
import type { ExtensionApi, RunOptions, RunOutcome } from '@onething/backend-next/extension'
import type { GitLocation } from './git-locate.js'

export const GIT_ENV: Readonly<Record<string, string>> = {
  GIT_OPTIONAL_LOCKS: '0',
  GIT_LITERAL_PATHSPECS: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_PAGER: 'cat',
  LC_ALL: 'C',
}

export const GIT_SAFE_CONFIG: readonly string[] = ['-c', 'core.fsmonitor=false', '-c', 'diff.autoRefreshIndex=false', '-c', 'core.quotepath=false', '-c', 'color.ui=false']

export const GIT_WRITE_ENV: Readonly<Record<string, string>> = { GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' }

export const GIT_WRITE_CONFIG: readonly string[] = ['-c', 'core.quotepath=false', '-c', 'color.ui=false']

export interface GitRepo {
  readonly root: string
  readonly prefix: string
}

export type RunFn = (command: string, args: readonly string[], options?: RunOptions) => Promise<RunOutcome>

export function firstLineOf(bytes: Buffer): string {
  return bytes.toString('utf8').split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
}

export class GitTool {
  private located: Promise<string> | null = null

  constructor(readonly api: Pick<ExtensionApi, 'files'>, private readonly runCommand: RunFn, private readonly locate: () => Promise<GitLocation>) {}

  private binary(): Promise<string> {
    if (this.located === null) {
      const attempt = this.verify()
      this.located = attempt
      attempt.catch(() => { if (this.located === attempt) this.located = null })
    }
    return this.located
  }

  private async verify(): Promise<string> {
    const location = await this.locate()
    if (!location.found) throw new ContractError('GIT_UNAVAILABLE', `这台机器没有能用的 git:${location.reason}`, { reason: location.reason })
    const version = await this.runCommand(location.git, ['--version'], { env: GIT_ENV, timeoutMs: 10_000 })
    if (version.exitCode !== 0) throw new ContractError('GIT_UNAVAILABLE', `这台机器没有能用的 git:${location.git} --version 跑不起来(${version.startError ?? firstLineOf(version.stderr)})`, { git: location.git })
    return location.git
  }

  run(cwd: string, args: readonly string[], options: Omit<RunOptions, 'cwd' | 'env'> = {}): Promise<RunOutcome> {
    return this.execute(cwd, GIT_SAFE_CONFIG, args, { ...options, env: GIT_ENV })
  }

  write(cwd: string, args: readonly string[]): Promise<RunOutcome> {
    return this.execute(cwd, GIT_WRITE_CONFIG, args, { timeoutMs: GIT_SWITCH_TIMEOUT_MS, env: GIT_WRITE_ENV })
  }

  private async execute(cwd: string, config: readonly string[], args: readonly string[], options: Omit<RunOptions, 'cwd'>): Promise<RunOutcome> {
    const outcome = await this.runCommand(await this.binary(), [...config, ...args], { ...options, cwd })
    if (outcome.startError !== null) throw new ContractError('GIT_FAILED', `git 起不来:${outcome.startError}`, { args: [...args] })
    if (outcome.timedOut) throw new ContractError('GIT_FAILED', `git ${args[0]} 超时`, { args: [...args] })
    return outcome
  }

  async check(cwd: string, args: readonly string[], options: Omit<RunOptions, 'cwd' | 'env'> = {}): Promise<RunOutcome> {
    const outcome = await this.run(cwd, args, options)
    if (outcome.exitCode !== 0 && !outcome.overflowed) throw new ContractError('GIT_FAILED', firstLineOf(outcome.stderr) || `git ${args[0]} 退出码 ${outcome.exitCode}`, { args: [...args], exitCode: outcome.exitCode })
    return outcome
  }

  async repoOf(workdir: string): Promise<GitRepo> {
    if ((await this.api.files.stat(workdir))?.kind !== 'directory') throw new ContractError('WORKDIR_NOT_FOUND', `会话记着的工作目录不在了:${workdir}`, { workdir })
    const outcome = await this.run(workdir, ['rev-parse', '--show-toplevel', '--show-prefix'])
    if (outcome.exitCode !== 0) {
      const message = firstLineOf(outcome.stderr)
      if (/not a git repository|must be run in a work tree/i.test(message)) throw new ContractError('NOT_A_REPO', `工作目录 ${workdir} 不在任何 git 仓库里`, { workdir })
      throw new ContractError('GIT_FAILED', message || `git rev-parse 退出码 ${outcome.exitCode}`, { workdir, exitCode: outcome.exitCode })
    }
    const [root = '', prefix = ''] = outcome.stdout.toString('utf8').split('\n')
    return { root: path.resolve(root), prefix: prefix.replace(/\/$/, '') }
  }
}
