import { promises as fs } from 'node:fs'
import path from 'node:path'
import { canonicalPath } from './permission-canonical-path.js'
import { permissionTable, type PermissionMachine, type PermissionTable } from './permission-table.js'

export interface PermissionTableSource extends PermissionMachine {
  readonly workdir: string | null
  readonly alwaysReadable: readonly string[]
}

export async function loadPermissionTable(source: PermissionTableSource): Promise<PermissionTable> {
  const [home, storePath] = await Promise.all([source.home, source.storePath].map((dir) => canonicalPath(path.resolve(dir))))
  const workdir = source.workdir === null ? null : await canonicalPath(path.resolve(source.workdir))
  const workdirHasGitDir = workdir !== null && await isDirectory(path.join(workdir, '.git'))
  const worktreeGitDirs = workdir === null ? [] : await worktreeGitDirsOf(workdir)
  const table = permissionTable({ home, platform: source.platform, storePath, workdir, alwaysReadable: source.alwaysReadable, workdirHasGitDir, worktreeGitDirs })
  return {
    alwaysReadable: await Promise.all(table.alwaysReadable.map(canonicalPath)),
    sensitive: await Promise.all(table.sensitive.map(canonicalPath)),
    sensitiveNamePrefixes: table.sensitiveNamePrefixes,
    writable: await Promise.all(table.writable.map(canonicalPath)),
    writeProtected: await Promise.all(table.writeProtected.map(canonicalPath)),
  }
}

export async function worktreeGitDirsOf(workdir: string): Promise<readonly string[]> {
  const pointer = await fs.readFile(path.join(workdir, '.git'), 'utf8').catch(() => null)
  const gitdir = pointer === null ? null : /^gitdir:\s*(.+)$/m.exec(pointer)?.[1].trim() ?? null
  if (gitdir === null) return []
  const worktreeGitDir = await canonicalPath(path.resolve(workdir, gitdir))
  const commondir = await fs.readFile(path.join(worktreeGitDir, 'commondir'), 'utf8').catch(() => null)
  if (commondir === null) return [worktreeGitDir]
  return [worktreeGitDir, await canonicalPath(path.resolve(worktreeGitDir, commondir.trim()))]
}

function isDirectory(file: string): Promise<boolean> {
  return fs.stat(file).then((stat) => stat.isDirectory(), () => false)
}
