import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GIT_WORKTREE } from '@onething/contract/git'
import { readChanges, readPatch } from '../git-changes.js'
import { readCommit } from '../git-commit.js'
import { buildRig, type Rig } from './git-rig.js'

let rig: Rig
beforeEach(async () => { rig = await buildRig() })
afterEach(async () => { await rig.dispose() })

const open = (): boolean => false
const oidOf = (root: string, rev: string): string => rig.git(root, 'rev-parse', rev).trim()
const commitAll = (root: string, message: string): string => {
  rig.git(root, 'add', '-A')
  rig.git(root, 'commit', '-qm', message)
  return oidOf(root, 'HEAD')
}
const TEN = Array.from({ length: 10 }, (_, index) => `line ${index}`).join('\n') + '\n'

describe('readChanges / readPatch', () => {
  it('一个提交相对第一个父提交:改、加、删、改名、二进制;第一个提交全是新加', async () => {
    const root = await rig.repo({ 'a.txt': 'one\ntwo\n', 'gone.txt': 'x\n', 'old name.txt': TEN })
    const first = oidOf(root, 'HEAD')
    await rig.write(root, 'a.txt', 'one\nTWO\n')
    await rig.write(root, '新.bin', Buffer.from([0, 1, 2]))
    await fs.rm(path.join(root, 'gone.txt'))
    rig.git(root, 'mv', 'old name.txt', 'new.txt')
    const target = commitAll(root, 'second')
    const changes = await readChanges(rig.tool, root, { target, from: null }, open)
    expect(changes).toMatchObject({ base: first, target, truncated: false })
    expect([...changes.files].sort((a, b) => (a.path < b.path ? -1 : 1))).toEqual([
      { path: 'a.txt', from: null, change: 'modified', lines: { added: 1, deleted: 1, binary: false } },
      { path: 'gone.txt', from: null, change: 'deleted', lines: { added: 0, deleted: 1, binary: false } },
      { path: 'new.txt', from: 'old name.txt', change: 'renamed', lines: { added: 0, deleted: 0, binary: false } },
      { path: '新.bin', from: null, change: 'added', lines: { added: 0, deleted: 0, binary: true } },
    ])
    const patch = await readPatch(rig.tool, root, { base: first, target, path: 'a.txt', from: null })
    expect(patch.hunks[0].lines.map((line) => `${line.kind}:${line.text}`)).toEqual(['context:one', 'delete:two', 'add:TWO'])
    expect(await readPatch(rig.tool, root, { base: first, target, path: 'new.txt', from: 'old name.txt' })).toMatchObject({ from: 'old name.txt', hunks: [], binary: false })
    expect(await readPatch(rig.tool, root, { base: first, target, path: '新.bin', from: null })).toMatchObject({ binary: true, hunks: [] })
    const root0 = await readChanges(rig.tool, root, { target: first, from: null }, open)
    expect(root0.base).toBeNull()
    expect(root0.files.map((file) => file.change)).toEqual(['added', 'added', 'added'])
    expect((await readPatch(rig.tool, root, { base: null, target: first, path: 'a.txt', from: null })).hunks[0].lines).toHaveLength(2)
  })

  it('没提交的改动:暂存与没暂存合在一起、没跟踪的算新加;不写索引', async () => {
    const root = await rig.repo({ 'a.txt': 'one\n', 'b.txt': 'b\n' })
    await rig.write(root, 'a.txt', 'staged\n')
    rig.git(root, 'add', 'a.txt')
    await rig.write(root, 'a.txt', 'one\nmore\n')
    await rig.write(root, 'dir/new.txt', 'n1\nn2\n')
    const before = await fs.readFile(path.join(root, '.git/index'))
    const changes = await readChanges(rig.tool, root, { target: GIT_WORKTREE, from: null }, open)
    expect(changes.files).toEqual([
      { path: 'a.txt', from: null, change: 'modified', lines: { added: 1, deleted: 0, binary: false } },
      { path: 'dir/new.txt', from: null, change: 'added', lines: { added: 2, deleted: 0, binary: false } },
    ])
    const at = { base: changes.base, target: GIT_WORKTREE, from: null } as const
    expect((await readPatch(rig.tool, root, { ...at, path: 'a.txt' })).hunks[0].lines.map((line) => line.kind)).toEqual(['context', 'add'])
    expect((await readPatch(rig.tool, root, { ...at, path: 'dir/new.txt' })).hunks[0].lines.map((line) => line.text)).toEqual(['n1', 'n2'])
    expect(await fs.readFile(path.join(root, '.git/index'))).toEqual(before)
  })

  it('和一个分支比较:从分开的地方起算,主分支后来的改动不算', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n' })
    const fork = oidOf(root, 'HEAD')
    rig.git(root, 'switch', '-qc', 'side')
    await rig.write(root, 's.txt', 's\n')
    commitAll(root, 'side')
    rig.git(root, 'switch', '-q', 'main')
    await rig.write(root, 'm.txt', 'm\n')
    commitAll(root, 'main')
    const changes = await readChanges(rig.tool, root, { target: 'refs/heads/side', from: 'refs/heads/main' }, open)
    expect([changes.base, changes.files.map((file) => file.path)]).toEqual([fork, ['s.txt']])
    await expect(readChanges(rig.tool, root, { target: 'refs/heads/nope', from: null }, open)).rejects.toMatchObject({ code: 'REVISION_NOT_FOUND' })
  })

  it('还没有提交的仓库,没跟踪与暂存了的都算新加', async () => {
    const root = await rig.repo()
    await rig.write(root, 'a.txt', 'a\n')
    await rig.write(root, 'b.txt', 'b\n')
    rig.git(root, 'add', 'a.txt')
    const changes = await readChanges(rig.tool, root, { target: GIT_WORKTREE, from: null }, open)
    expect([changes.base, changes.files.map((file) => `${file.change}:${file.path}`)]).toEqual([null, ['added:a.txt', 'added:b.txt']])
  })
})

describe('readCommit', () => {
  it('说明全文、作者、包含它的分支', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n' })
    rig.git(root, 'branch', 'other')
    const oid = oidOf(root, 'HEAD')
    rig.git(root, 'commit', '-q', '--allow-empty', '-m', 'title\n\nbody line\n\nmore')
    expect(await readCommit(rig.tool, root, oidOf(root, 'HEAD'))).toMatchObject({ subject: 'title', message: 'title\n\nbody line\n\nmore', messageTruncated: false, author: 't', authorEmail: 't@t', committer: 't', parents: [oid], containedIn: ['main'], containedInTruncated: false })
    expect((await readCommit(rig.tool, root, oid)).containedIn.sort()).toEqual(['main', 'other'])
    await expect(readCommit(rig.tool, root, 'f'.repeat(40))).rejects.toMatchObject({ code: 'REVISION_NOT_FOUND' })
  })
})
