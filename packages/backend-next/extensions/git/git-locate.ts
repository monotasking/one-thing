import path from 'node:path'
import type { ExtensionApi } from '@onething/backend-next/extension'

export const MACOS_GIT_SHIM = '/usr/bin/git'
export const XCODE_SELECT = '/usr/bin/xcode-select'
export const MACOS_EXTRA_GIT_DIRS: readonly string[] = ['/opt/homebrew/bin', '/usr/local/bin']

export interface GitLocateIO {
  readonly platform: NodeJS.Platform
  readonly pathEnv: string
  realpath(file: string): Promise<string | null>
  developerDir(): Promise<string | null>
}

export type GitLocation = { readonly found: true; readonly git: string } | { readonly found: false; readonly reason: string }

export async function locateGit(io: GitLocateIO): Promise<GitLocation> {
  const executable = io.platform === 'win32' ? 'git.exe' : 'git'
  const dirs = [...io.pathEnv.split(path.delimiter).filter((dir) => dir !== ''), ...(io.platform === 'darwin' ? MACOS_EXTRA_GIT_DIRS : [])]
  let sawShim = false
  for (const dir of dirs) {
    const real = await io.realpath(path.join(dir, executable))
    if (real === null) continue
    if (io.platform !== 'darwin' || real !== MACOS_GIT_SHIM) return { found: true, git: real }
    if (sawShim) continue
    sawShim = true
    const developer = await io.developerDir()
    const bundled = developer === null ? null : await io.realpath(path.join(developer, 'usr', 'bin', 'git'))
    if (bundled !== null && bundled !== MACOS_GIT_SHIM) return { found: true, git: bundled }
  }
  return { found: false, reason: sawShim ? '只有 macOS 自带的 /usr/bin/git 占位程序,没装命令行开发者工具(xcode-select -p 答不出目录),调它会弹安装框' : 'PATH 里找不到 git' }
}

export function systemGitIO(api: Pick<ExtensionApi, 'files' | 'process'>): GitLocateIO {
  return {
    platform: process.platform,
    pathEnv: process.env.PATH ?? '',
    realpath: async (file) => {
      const real = await api.files.realpath(file)
      return real !== null && (await api.files.stat(real))?.kind === 'file' ? real : null
    },
    developerDir: async () => {
      const outcome = await api.process.run(XCODE_SELECT, ['-p'], { timeoutMs: 5_000 })
      const dir = outcome.exitCode === 0 ? outcome.stdout.toString('utf8').trim() : ''
      return dir === '' ? null : dir
    },
  }
}
