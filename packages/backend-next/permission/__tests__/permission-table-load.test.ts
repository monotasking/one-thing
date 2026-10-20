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
    const [home, keys, store, tmp, work] = await dirs('home', 'keys', 'store', 'tmp', 'work')
    await fs.writeFile(path.join(keys, 'id'), '假钥匙')
    await fs.symlink(keys, path.join(home, '.ssh'))
    const table = await loadPermissionTable({ home, platform: process.platform, storePath: store, tmpdir: tmp, sessionId: 's1', workdir: work })
    expect(canRead(table, await canonicalPath(path.join(home, '.ssh', 'id')))).toBe(false)
    expect(canRead(table, await canonicalPath(path.join(keys, 'id')))).toBe(false)
    expect(canRead(table, await canonicalPath(path.join(work, 'a.txt')))).toBe(true)
  })

  it('临时目录、store 与工作目录经符号链接给出时一律换成真实路径:本会话临时目录可写、store 不能读、工作目录可写', async () => {
    const [home, realTmp, realStore, realWork] = await dirs('home', 'tmp-real', 'store-real', 'work-real')
    for (const [target, link] of [[realTmp, 'tmp-link'], [realStore, 'store-link'], [realWork, 'work-link']]) await fs.symlink(target, path.join(root, link))
    const table = await loadPermissionTable({ home, platform: process.platform, storePath: path.join(root, 'store-link'), tmpdir: path.join(root, 'tmp-link'), sessionId: 's1', workdir: path.join(root, 'work-link') })
    expect(canWrite(table, await canonicalPath(path.join(root, 'tmp-link', 'onething-sandbox', 's1', 'x')))).toBe(true)
    expect(canWrite(table, await canonicalPath(path.join(realTmp, 'onething-sandbox', 's2', 'x')))).toBe(false)
    expect(canRead(table, await canonicalPath(path.join(realStore, 'settings.json')))).toBe(false)
    expect(canWrite(table, await canonicalPath(path.join(root, 'work-link', 'new', 'file.txt')))).toBe(true)
  })

  it('工作目录是 git worktree(.git 是指向主仓库的文件):worktree 自己的 git 目录与 commondir 指的共同 git 目录都可写,主仓库的工作树不可写', async () => {
    const [home, store, tmp, wt, worktreeGitDir] = await dirs('home', 'store', 'tmp', 'wt', 'repo/.git/worktrees/wt')
    await fs.writeFile(path.join(worktreeGitDir, 'commondir'), '../..\n')
    await fs.writeFile(path.join(wt, '.git'), 'gitdir: ../repo/.git/worktrees/wt\n')
    expect(await worktreeGitDirsOf(wt)).toEqual([worktreeGitDir, path.join(root, 'repo', '.git')])
    const table = await loadPermissionTable({ home, platform: process.platform, storePath: store, tmpdir: tmp, sessionId: 's1', workdir: wt })
    expect(canWrite(table, path.join(root, 'repo', '.git', 'objects', 'ab', 'cd'))).toBe(true)
    expect(canWrite(table, path.join(worktreeGitDir, 'HEAD'))).toBe(true)
    expect(canWrite(table, path.join(root, 'repo', 'src', 'a.ts'))).toBe(false)
  })

  it('普通仓库(.git 是目录)与不是仓库的工作目录:没有额外的 git 目录', async () => {
    const [repo, plain] = await dirs('plain-repo/.git', 'plain')
    expect(await worktreeGitDirsOf(path.dirname(repo))).toEqual([])
    expect(await worktreeGitDirsOf(plain)).toEqual([])
  })

  it.skipIf(!caseInsensitiveTmp)('大小写不敏感的文件系统:换了大小写的路径按磁盘上的真写法比,~/.SSH 里的文件照样算敏感', async () => {
    const [home, store, tmp, ssh] = await dirs('home', 'store', 'tmp', 'home/.ssh')
    await fs.writeFile(path.join(ssh, 'id'), '假钥匙')
    const table = await loadPermissionTable({ home, platform: process.platform, storePath: store, tmpdir: tmp, sessionId: 's1', workdir: null })
    expect(await canonicalPath(path.join(home, '.SSH', 'id'))).toBe(path.join(ssh, 'id'))
    expect(canRead(table, await canonicalPath(path.join(home, '.SSH', 'id')))).toBe(false)
  })
})
