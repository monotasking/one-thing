import { existsSync, mkdirSync, mkdtempSync, promises as fs, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { canonicalPath } from '../permission-canonical-path.js'
import { canRead, canWrite } from '../permission-table.js'
import { loadPermissionTable, worktreeGitDirsOf } from '../permission-table-load.js'

const caseInsensitiveTmp = ((): boolean => {
  const probe = mkdtempSync(path.join(os.tmpdir(), 'permission-case-probe-'))
  mkdirSync(path.join(probe, 'Probe'))
  const insensitive = existsSync(path.join(probe, 'probe'))
  rmSync(probe, { recursive: true, force: true })
  return insensitive
})()

let root: string
beforeEach(async () => { root = await canonicalPath(await fs.mkdtemp(path.join(os.tmpdir(), 'permission-load-'))) })
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

async function dirs(...names: string[]): Promise<string[]> {
  const made = names.map((name) => path.join(root, name))
  for (const dir of made) await fs.mkdir(dir, { recursive: true })
  return made
}

describe('loadPermissionTable:按真实路径算表', () => {
  it('家目录里的敏感条目是指向别处的符号链接:按链接目标算敏感,经链接或直接读目标都不能读', async () => {
    const [home, keys, store, work] = await dirs('home', 'keys', 'store', 'work')
    await fs.writeFile(path.join(keys, 'id'), '假钥匙')
    await fs.symlink(keys, path.join(home, '.ssh'))
    const table = await loadPermissionTable({ home, platform: process.platform, storePath: store, workdir: work, alwaysReadable: [] })
    expect(canRead(table, await canonicalPath(path.join(home, '.ssh', 'id')))).toBe(false)
    expect(canRead(table, await canonicalPath(path.join(keys, 'id')))).toBe(false)
    expect(canRead(table, await canonicalPath(path.join(work, 'a.txt')))).toBe(true)
  })

  it('store 与工作目录经符号链接给出时一律换成真实路径:store 不能读、工作目录可写', async () => {
    const [home, realStore, realWork] = await dirs('home', 'store-real', 'work-real')
    for (const [target, link] of [[realStore, 'store-link'], [realWork, 'work-link']]) await fs.symlink(target, path.join(root, link))
    const table = await loadPermissionTable({ home, platform: process.platform, storePath: path.join(root, 'store-link'), workdir: path.join(root, 'work-link'), alwaysReadable: [] })
    expect(table.writable).toEqual([realWork])
    expect(canRead(table, await canonicalPath(path.join(realStore, 'settings.json')))).toBe(false)
    expect(canWrite(table, await canonicalPath(path.join(root, 'work-link', 'new', 'file.txt')))).toBe(true)
  })

  it('工作目录是 git worktree(.git 是指向主仓库的文件):worktree 自己的 git 目录与 commondir 指的共同 git 目录只用来列钩子与配置,本身不可写;worktree 的工作树可写,主仓库的工作树不可写', async () => {
    const [home, store, wt, worktreeGitDir] = await dirs('home', 'store', 'wt', 'repo/.git/worktrees/wt')
    await fs.writeFile(path.join(worktreeGitDir, 'commondir'), '../..\n')
    await fs.writeFile(path.join(wt, '.git'), 'gitdir: ../repo/.git/worktrees/wt\n')
    const commonGitDir = path.join(root, 'repo', '.git')
    expect(await worktreeGitDirsOf(wt)).toEqual([worktreeGitDir, commonGitDir])
    const table = await loadPermissionTable({ home, platform: process.platform, storePath: store, workdir: wt, alwaysReadable: [] })
    expect(table.writeProtected).toEqual([worktreeGitDir, commonGitDir].flatMap((dir) => ['hooks', 'config', 'config.worktree'].map((name) => path.join(dir, name))))
    expect(canWrite(table, path.join(wt, 'src', 'a.ts'))).toBe(true)
    expect(canWrite(table, path.join(commonGitDir, 'objects', 'ab', 'cd'))).toBe(false)
    expect(canWrite(table, path.join(worktreeGitDir, 'HEAD'))).toBe(false)
    expect(canWrite(table, path.join(root, 'repo', 'src', 'a.ts'))).toBe(false)
  })

  it('普通仓库(.git 是目录)与不是仓库的工作目录:没有额外的 git 目录', async () => {
    const [repo, plain] = await dirs('plain-repo/.git', 'plain')
    expect(await worktreeGitDirsOf(path.dirname(repo))).toEqual([])
    expect(await worktreeGitDirsOf(plain)).toEqual([])
  })

  it.skipIf(!caseInsensitiveTmp)('大小写不敏感的文件系统:换了大小写的路径按磁盘上的真写法比,~/.SSH 里的文件照样算敏感', async () => {
    const [home, store, ssh] = await dirs('home', 'store', 'home/.ssh')
    await fs.writeFile(path.join(ssh, 'id'), '假钥匙')
    const table = await loadPermissionTable({ home, platform: process.platform, storePath: store, workdir: null, alwaysReadable: [] })
    expect(await canonicalPath(path.join(home, '.SSH', 'id'))).toBe(path.join(ssh, 'id'))
    expect(canRead(table, await canonicalPath(path.join(home, '.SSH', 'id')))).toBe(false)
  })

  it('点名放行的目录在 store 里面:经符号链接给出也认得,只有它能读,store 的其余部分照旧不能读', async () => {
    const [home, realStore] = await dirs('home', 'store-real', 'store-real/sessions/s1/outputs')
    await fs.symlink(realStore, path.join(root, 'store-link'))
    const viaLink = path.join(root, 'store-link')
    const table = await loadPermissionTable({ home, platform: process.platform, storePath: viaLink, workdir: null, alwaysReadable: [path.join(viaLink, 'sessions', 's1', 'outputs')] })
    expect(canRead(table, await canonicalPath(path.join(viaLink, 'sessions', 's1', 'outputs', 'c1.log')))).toBe(true)
    expect(canRead(table, await canonicalPath(path.join(viaLink, 'sessions', 's1', 'ledger.jsonl')))).toBe(false)
  })
})
