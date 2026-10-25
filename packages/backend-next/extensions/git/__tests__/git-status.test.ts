import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GitLineCount, GitStatusEntry } from '@onething/contract/git'
import { GitStatuses, parsePorcelainV2, readStatus } from '../git-status.js'
import { buildRig, type Rig } from './git-rig.js'

let rig: Rig
beforeEach(async () => { rig = await buildRig() })
afterEach(async () => { await rig.dispose() })

const entry = (patch: Partial<GitStatusEntry> & Pick<GitStatusEntry, 'path'>): GitStatusEntry => ({ from: null, staged: null, unstaged: null, conflict: null, untracked: false, submodule: false, ...patch })

const counted = (patch: Partial<GitStatusEntry> & Pick<GitStatusEntry, 'path'>): GitStatusEntry => entry({ stagedLines: null, unstagedLines: null, ...patch })

const lines = (added: number, deleted: number): GitLineCount => ({ added, deleted, binary: false })

const BINARY: GitLineCount = { added: 0, deleted: 0, binary: true }

const NOTHING_SENSITIVE = (): boolean => false

describe('解析 git status --porcelain=v2 -z', () => {
  it('四种记录与分支头:普通改动、改名(原路径是下一条,哪怕它长得像一条记录)、冲突、没跟踪;路径里的空格原样', () => {
    const output = Buffer.from([
      '# branch.oid 1234', '# branch.head feature x', '# branch.upstream origin/feature', '# branch.ab +2 -3',
      '1 .M N... 100644 100644 100644 aaa bbb dir/with space.ts',
      '2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts', 'old name.ts',
      '2 R. N... 100644 100644 100644 aaa bbb R90 renamed.ts', '? looks like untracked.ts',
      'u UU N... 100644 100644 100644 100644 aaa bbb ccc both.ts',
      '1 A. S..U 160000 160000 160000 aaa bbb sub',
      '? untracked.txt', '! ignored.txt', '',
    ].join('\0'))
    expect(parsePorcelainV2(output)).toEqual({
      branch: { head: 'feature x', oid: '1234', upstream: 'origin/feature', ahead: 2, behind: 3 },
      entries: [
        entry({ path: 'dir/with space.ts', unstaged: 'modified' }),
        entry({ path: 'new name.ts', from: 'old name.ts', staged: 'renamed' }),
        entry({ path: 'renamed.ts', from: '? looks like untracked.ts', staged: 'renamed' }),
        entry({ path: 'both.ts', conflict: 'both-modified' }),
        entry({ path: 'sub', staged: 'added', submodule: true }),
        entry({ path: 'untracked.txt', untracked: true }),
      ],
      truncated: false,
    })
  })

  it('新仓库没提交(initial)与游离 HEAD 答 null;超过上限截断', () => {
    expect(parsePorcelainV2(Buffer.from('# branch.oid (initial)\0# branch.head (detached)\0')).branch).toEqual({ head: null, oid: null, upstream: null, ahead: null, behind: null })
    const many = Buffer.from(Array.from({ length: 5 }, (_, index) => `? f${index}`).join('\0'))
    expect(parsePorcelainV2(many, 3)).toMatchObject({ entries: [{ path: 'f0' }, { path: 'f1' }, { path: 'f2' }], truncated: true })
  })
})

describe('真仓库的 status', () => {
  it('改、加、删、改名、暂存了一半、二进制、没跟踪:分暂存区与工作区,每一侧带 numstat 的增删行数,外加两侧各自的合计', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n', 'gone.txt': 'x\n', 'old.txt': 'same content here\n'.repeat(5), 'half.txt': '1\n', 'img.bin': Buffer.from([0, 1, 2, 3]) })
    await rig.write(root, 'a.txt', 'a changed\n')
    await fs.rm(path.join(root, 'gone.txt'))
    rig.git(root, 'mv', 'old.txt', 'renamed.txt')
    await rig.write(root, 'half.txt', '1\n2\n')
    rig.git(root, 'add', 'half.txt')
    await rig.write(root, 'half.txt', '1\n2\n3\n')
    await rig.write(root, 'img.bin', Buffer.from([0, 9, 9, 9]))
    await rig.write(root, 'new.txt', 'new\n')
    rig.git(root, 'add', 'new.txt')
    await rig.write(root, 'deep/untracked.txt', '?\n')
    const status = await readStatus(rig.tool, root, 42, NOTHING_SENSITIVE)
    expect(status).toMatchObject({ root, workdir: '', truncated: false, refreshedAt: 42, branch: { head: 'main', upstream: null, ahead: null, behind: null } })
    expect(status.branch.oid).toMatch(/^[0-9a-f]{40}$/)
    expect(status.entries).toEqual([
      counted({ path: 'a.txt', unstaged: 'modified', unstagedLines: lines(1, 1) }),
      counted({ path: 'gone.txt', unstaged: 'deleted', unstagedLines: lines(0, 1) }),
      counted({ path: 'half.txt', staged: 'modified', unstaged: 'modified', stagedLines: lines(1, 0), unstagedLines: lines(1, 0) }),
      counted({ path: 'img.bin', unstaged: 'modified', unstagedLines: BINARY }),
      counted({ path: 'new.txt', staged: 'added', stagedLines: lines(1, 0) }),
      counted({ path: 'renamed.txt', from: 'old.txt', staged: 'renamed', stagedLines: lines(0, 0) }),
      counted({ path: 'deep/untracked.txt', untracked: true, unstagedLines: lines(1, 0) }),
    ])
    expect(status.lineTotals).toEqual({
      staged: { files: 3, added: 2, deleted: 0, binaryFiles: 0, uncountedFiles: 0 },
      unstaged: { files: 5, added: 3, deleted: 2, binaryFiles: 1, uncountedFiles: 0 },
    })
  })

  it('行数与 git 自己的 numstat 一条对一条:暂存的删除、改了内容的改名、只暂存了一半的文件', async () => {
    const root = await rig.repo({ 'del.txt': 'one\ntwo\nthree\n', 'move.txt': 'keep\n'.repeat(20), 'both.txt': 'a\nb\nc\n' })
    rig.git(root, 'rm', '-q', 'del.txt')
    rig.git(root, 'mv', 'move.txt', 'moved.txt')
    await rig.write(root, 'moved.txt', `${'keep\n'.repeat(19)}changed\n`)
    rig.git(root, 'add', 'moved.txt')
    await rig.write(root, 'both.txt', 'a\nB\nc\nd\n')
    rig.git(root, 'add', 'both.txt')
    await rig.write(root, 'both.txt', 'a\nB\n')
    const status = await readStatus(rig.tool, root, 0, NOTHING_SENSITIVE)
    const byPath = new Map(status.entries.map((e) => [e.path, [e.stagedLines, e.unstagedLines]]))
    const numstatOf = (...args: string[]): Map<string, GitLineCount> => new Map(rig.git(root, 'diff', '--numstat', ...args).trim().split('\n').map((line) => {
      const [added, deleted, ...rest] = line.split('\t')
      return [rest.join('\t').replace(/^.*=> /, '').replace(/[{}]/g, ''), lines(Number(added), Number(deleted))]
    }))
    const staged = numstatOf('--cached', '-M')
    const unstaged = numstatOf()
    expect(byPath.get('del.txt')).toEqual([lines(0, 3), null])
    expect(byPath.get('moved.txt')).toEqual([staged.get('moved.txt'), null])
    expect(staged.get('moved.txt')).toEqual(lines(1, 1))
    expect(byPath.get('both.txt')).toEqual([staged.get('both.txt'), unstaged.get('both.txt')])
    expect(byPath.get('both.txt')).toEqual([lines(2, 1), lines(0, 2)])
  })

  it('冲突:两边都改答 both-modified,两边都加答 both-added;冲突的两侧行数都是 null、不进合计', async () => {
    const root = await rig.repo({ 'c.txt': 'base\n' })
    rig.git(root, 'checkout', '-qb', 'other')
    await rig.write(root, 'c.txt', 'other\n')
    await rig.write(root, 'both.txt', 'other\n')
    rig.git(root, 'add', '.')
    rig.git(root, 'commit', '-qm', 'other')
    rig.git(root, 'checkout', '-q', 'main')
    await rig.write(root, 'c.txt', 'main\n')
    await rig.write(root, 'both.txt', 'main\n')
    rig.git(root, 'add', '.')
    rig.git(root, 'commit', '-qm', 'main')
    expect(() => rig.git(root, 'merge', '-q', 'other')).toThrow()
    const status = await readStatus(rig.tool, root, 0, NOTHING_SENSITIVE)
    expect(status.entries).toEqual([counted({ path: 'both.txt', conflict: 'both-added' }), counted({ path: 'c.txt', conflict: 'both-modified' })])
    expect(status.lineTotals).toEqual({ staged: { files: 0, added: 0, deleted: 0, binaryFiles: 0, uncountedFiles: 0 }, unstaged: { files: 0, added: 0, deleted: 0, binaryFiles: 0, uncountedFiles: 0 } })
  })

  it('文件换成符号链接答 typechange(行数是 git 给的那一行);新仓库还没提交 oid 为 null,暂存区的行数照样有', async () => {
    const root = await rig.repo({ 'link.txt': 'file\n' })
    await fs.rm(path.join(root, 'link.txt'))
    await fs.symlink('elsewhere', path.join(root, 'link.txt'))
    expect((await readStatus(rig.tool, root, 0, NOTHING_SENSITIVE)).entries).toEqual([counted({ path: 'link.txt', unstaged: 'typechange', unstagedLines: lines(1, 1) })])
    const fresh = await rig.repo()
    await rig.write(fresh, 'x.txt', 'x\n')
    await rig.write(fresh, 'staged.txt', 's\n')
    rig.git(fresh, 'add', 'staged.txt')
    expect(await readStatus(rig.tool, fresh, 0, NOTHING_SENSITIVE)).toMatchObject({
      branch: { head: 'main', oid: null },
      entries: [counted({ path: 'staged.txt', staged: 'added', stagedLines: lines(1, 0) }), counted({ path: 'x.txt', untracked: true, unstagedLines: lines(1, 0) })],
    })
  })

  it('工作目录在仓库的子目录里:路径照旧相对仓库根、整个仓库的改动都列,workdir 答子目录', async () => {
    const root = await rig.repo({ 'pkg/app/main.ts': 'a\n', 'other/x.ts': 'b\n' })
    await rig.write(root, 'pkg/app/main.ts', 'changed\n')
    await rig.write(root, 'other/x.ts', 'changed\n')
    const status = await readStatus(rig.tool, path.join(root, 'pkg', 'app'), 0, NOTHING_SENSITIVE)
    expect([status.root, status.workdir]).toEqual([root, 'pkg/app'])
    expect(status.entries.map((e) => e.path)).toEqual(['other/x.ts', 'pkg/app/main.ts'])
  })

  it('不在仓库里答 NOT_A_REPO,工作目录不在了答 WORKDIR_NOT_FOUND', async () => {
    const plain = await rig.dir()
    await expect(readStatus(rig.tool, plain, 0, NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'NOT_A_REPO' })
    await expect(readStatus(rig.tool, path.join(plain, 'gone'), 0, NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'WORKDIR_NOT_FOUND' })
  })

  it('只读:跑 status(连同两次 numstat)不写索引、不留锁,哪怕文件的修改时间变了(git 本来会顺手刷新索引)', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
    const index = path.join(root, '.git', 'index')
    const later = new Date(Date.now() + 60_000)
    await fs.utimes(path.join(root, 'a.txt'), later, later)
    const before = await fs.readFile(index)
    const beforeStat = await fs.stat(index)
    expect((await readStatus(rig.tool, root, 0, NOTHING_SENSITIVE)).entries).toEqual([])
    expect((await fs.readFile(index)).equals(before)).toBe(true)
    expect((await fs.stat(index)).mtimeMs).toBe(beforeStat.mtimeMs)
    await expect(fs.stat(path.join(root, '.git', 'index.lock'))).rejects.toThrow()
  })
})

describe('不跑仓库配置里的外部程序', () => {
  it('仓库配了 core.fsmonitor 钩子:status 与 numstat 都不跑它', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n' })
    const marker = path.join(root, 'fsmonitor-ran')
    await rig.write(root, 'hook.sh', `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`)
    await fs.chmod(path.join(root, 'hook.sh'), 0o755)
    rig.git(root, 'config', 'core.fsmonitor', path.join(root, 'hook.sh'))
    await rig.write(root, 'a.txt', 'changed\n')
    expect((await readStatus(rig.tool, root, 0, NOTHING_SENSITIVE)).entries.map((e) => e.path)).toEqual(['a.txt', 'hook.sh'])
    await expect(fs.stat(marker)).rejects.toThrow()
  })
})

describe('status 的缓存与「变了」', () => {
  it('不 refresh 就答上一次的;refresh 重刷;和上一次一样不报变了,不一样才报', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n' })
    const changed: Array<[string, number]> = []
    let now = 1
    const statuses = new GitStatuses(rig.tool, () => now, async () => NOTHING_SENSITIVE, (sessionId, status) => { changed.push([sessionId, status.entries.length]) })
    expect((await statuses.status('s1', root, false)).entries).toEqual([])
    await rig.write(root, 'a.txt', 'changed\n')
    now = 2
    expect((await statuses.status('s1', root, false)).refreshedAt).toBe(1)
    expect((await statuses.status('s1', root, true)).entries).toHaveLength(1)
    await statuses.refresh('s2', root)
    expect(changed).toEqual([['s1', 0], ['s1', 1]])
    await rig.write(root, 'b.txt', 'new\n')
    await statuses.refresh('s2', root)
    expect(changed).toEqual([['s1', 0], ['s1', 1], ['s2', 2]])
  })
})
