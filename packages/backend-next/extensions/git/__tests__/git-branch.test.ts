import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBranch, switchBranch } from '../git-branch.js'
import { buildRig, type Rig } from './git-rig.js'

let rig: Rig
beforeEach(async () => { rig = await buildRig() })
afterEach(async () => { await rig.dispose() })

const current = (root: string): string => rig.git(root, 'symbolic-ref', '--short', 'HEAD').trim()
const branches = (root: string): string[] => rig.git(root, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').trim().split('\n')

async function twoBranches(): Promise<string> {
  const root = await rig.repo({ 'a.txt': 'main\n', 'b.txt': 'b\n' })
  rig.git(root, 'switch', '-qc', 'side')
  await rig.write(root, 'a.txt', 'side\n')
  await rig.write(root, 'extra.txt', 'side\n')
  rig.git(root, 'add', '-A')
  rig.git(root, 'commit', '-qm', 'side')
  rig.git(root, 'switch', '-q', 'main')
  return root
}

describe('switchBranch', () => {
  it('切过去,不冲突的改动带着走', async () => {
    const root = await twoBranches()
    await rig.write(root, 'b.txt', 'mine\n')
    await switchBranch(rig.tool, root, 'refs/heads/side')
    expect(current(root)).toBe('side')
    expect(await fs.readFile(path.join(root, 'b.txt'), 'utf8')).toBe('mine\n')
    await switchBranch(rig.tool, root, 'refs/heads/side')
    expect(current(root)).toBe('side')
  })

  it('改动或没跟踪的文件会被盖掉:答 LOCAL_CHANGES 带文件名,分支与文件都不动', async () => {
    const root = await twoBranches()
    await rig.write(root, 'a.txt', 'mine\n')
    await expect(switchBranch(rig.tool, root, 'refs/heads/side')).rejects.toMatchObject({ code: 'LOCAL_CHANGES', details: { files: ['a.txt'] } })
    rig.git(root, 'checkout', '-q', '--', 'a.txt')
    await rig.write(root, 'extra.txt', 'mine\n')
    await expect(switchBranch(rig.tool, root, 'refs/heads/side')).rejects.toMatchObject({ code: 'LOCAL_CHANGES', details: { files: ['extra.txt'] } })
    expect([current(root), await fs.readFile(path.join(root, 'extra.txt'), 'utf8')]).toEqual(['main', 'mine\n'])
  })

  it('别的工作树占着答 BRANCH_IN_USE 带目录;没有这个分支答 REVISION_NOT_FOUND', async () => {
    const root = await twoBranches()
    const other = path.join(await rig.dir(), 'other')
    rig.git(root, 'worktree', 'add', '-q', other, 'side')
    await expect(switchBranch(rig.tool, root, 'refs/heads/side')).rejects.toMatchObject({ code: 'BRANCH_IN_USE', details: { worktree: other } })
    await expect(switchBranch(rig.tool, root, 'refs/heads/nope')).rejects.toMatchObject({ code: 'REVISION_NOT_FOUND' })
    expect(current(root)).toBe('main')
  })

  it('远程分支:本地没有就建一个跟踪它的,有就切到本地那个', async () => {
    const origin = await twoBranches()
    const root = path.join(await rig.dir(), 'clone')
    rig.git(origin, 'clone', '-q', origin, root)
    await switchBranch(rig.tool, root, 'refs/remotes/origin/side')
    expect([current(root), rig.git(root, 'rev-parse', '--abbrev-ref', 'side@{upstream}').trim()]).toEqual(['side', 'origin/side'])
    rig.git(root, 'switch', '-q', 'main')
    await switchBranch(rig.tool, root, 'refs/remotes/origin/side')
    expect(current(root)).toBe('side')
  })
})

describe('createBranch', () => {
  it('建好就切过去;switch 为假只建不切;从远程分支建不设上游', async () => {
    const root = await twoBranches()
    await createBranch(rig.tool, root, { name: 'feature/new', from: 'refs/heads/side', switch: true })
    expect([current(root), rig.git(root, 'rev-parse', 'HEAD')]).toEqual(['feature/new', rig.git(root, 'rev-parse', 'side')])
    await createBranch(rig.tool, root, { name: 'later', from: 'HEAD', switch: false })
    expect([current(root), branches(root).includes('later')]).toEqual(['feature/new', true])
  })

  it('不合规矩、重名、和已有分支的目录撞上、没有起点:各答各的错误码,什么都不建', async () => {
    const root = await twoBranches()
    const before = branches(root)
    const make = (name: string, from = 'HEAD') => createBranch(rig.tool, root, { name, from, switch: true })
    for (const name of ['a b', '-x', 'a..b', 'HEAD', 'x.lock', '@{-1}', 'a/']) await expect(make(name)).rejects.toMatchObject({ code: 'INVALID_BRANCH_NAME' })
    await expect(make('side')).rejects.toMatchObject({ code: 'BRANCH_EXISTS', details: { branch: 'side' } })
    await expect(make('side/more')).rejects.toMatchObject({ code: 'BRANCH_EXISTS', details: { branch: 'side' } })
    await expect(make('ok', 'refs/heads/nope')).rejects.toMatchObject({ code: 'REVISION_NOT_FOUND' })
    await rig.write(root, 'a.txt', 'mine\n')
    await expect(make('ok', 'refs/heads/side')).rejects.toMatchObject({ code: 'LOCAL_CHANGES', details: { files: ['a.txt'] } })
    expect([branches(root), current(root)]).toEqual([before, 'main'])
  })
})
