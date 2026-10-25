import { execFileSync, spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { nodeFileAccess } from '../../../extension/extension-files.js'
import { Processes } from '../../../process/process.js'
import { locateGit } from '../git-locate.js'
import { GitTool } from '../git-run.js'

export const ISOLATED_GIT_ENV: Readonly<Record<string, string>> = { GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' }

export interface Rig {
  readonly tool: GitTool
  dir(): Promise<string>
  repo(files?: Readonly<Record<string, string | Buffer>>): Promise<string>
  git(cwd: string, ...args: string[]): string
  gitDiff(cwd: string, ...args: string[]): string
  write(root: string, file: string, content: string | Buffer): Promise<void>
  dispose(): Promise<void>
}

export async function buildRig(): Promise<Rig> {
  const dirs: string[] = []
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-git-rig-'))
  dirs.push(scratch)
  const processes = new Processes({ clock: systemClock, log: noopLogger, groupsFile: path.join(scratch, 'process-groups.json') })
  const run = (command: string, args: readonly string[], options?: Parameters<Processes['run']>[3]) => processes.run('test', command, args, { ...options, env: { ...options?.env, ...ISOLATED_GIT_ENV } })
  const tool = new GitTool({ files: nodeFileAccess }, run, () => locateGit({
    platform: process.platform,
    pathEnv: process.env.PATH ?? '',
    realpath: async (file) => {
      const real = await nodeFileAccess.realpath(file)
      return real !== null && (await nodeFileAccess.stat(real))?.kind === 'file' ? real : null
    },
    developerDir: async () => {
      const outcome = await run('/usr/bin/xcode-select', ['-p'])
      return outcome.exitCode === 0 ? outcome.stdout.toString('utf8').trim() : null
    },
  }))
  const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, ...ISOLATED_GIT_ENV },
  })
  const gitDiff = (cwd: string, ...args: string[]): string => {
    const outcome = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...ISOLATED_GIT_ENV } })
    if (outcome.status !== 0 && outcome.status !== 1) throw new Error(`git ${args.join(' ')} 退出码 ${outcome.status}:${outcome.stderr}`)
    return outcome.stdout
  }
  const write = async (root: string, file: string, content: string | Buffer): Promise<void> => {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await fs.writeFile(path.join(root, file), content)
  }
  const dir = async (): Promise<string> => {
    const created = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-git-')))
    dirs.push(created)
    return created
  }
  return {
    tool,
    dir,
    git,
    gitDiff,
    write,
    repo: async (files = {}) => {
      const root = await dir()
      git(root, 'init', '-q')
      for (const [file, content] of Object.entries(files)) await write(root, file, content)
      if (Object.keys(files).length > 0) {
        git(root, 'add', '.')
        git(root, 'commit', '-qm', 'init')
      }
      return root
    },
    dispose: async () => {
      await processes.dispose()
      for (const created of dirs) await fs.rm(created, { recursive: true, force: true })
    },
  }
}
