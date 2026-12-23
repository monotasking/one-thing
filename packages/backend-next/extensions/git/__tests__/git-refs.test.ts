import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readRefs } from '../git-refs.js'
import { buildRig, type Rig } from './git-rig.js'

let rig: Rig
beforeEach(async () => { rig = await buildRig() })
afterEach(async () => { await rig.dispose() })

const oidOf = (root: string, rev: string): string => rig.git(root, 'rev-parse', rev).trim()

describe('readRefs', () => {
  it('本地、远程、标签各一条;上游领先落后、别的工作树、并没并进主分支都答得出;远程 HEAD 与别的工具的引用不列', async () => {
    const origin = await rig.repo({ 'a.txt': 'a\n' })
    const root = path.join(await rig.dir(), 'clone')
    rig.git(origin, 'clone', '-q', origin, root)
    rig.git(root, 'branch', 'merged')
    rig.git(root, 'switch', '-qc', 'feature/x', '--track', 'origin/main')
    await rig.write(root, 'b.txt', 'b\n')
    rig.git(root, 'add', '.')
    rig.git(root, 'commit', '-qm', 'b')
    rig.git(root, 'tag', '-a', 'v1', '-m', 'one', 'main')
    rig.git(root, 'update-ref', 'refs/t3/checkpoint', 'HEAD')
    const other = path.join(await rig.dir(), 'other')
    rig.git(root, 'worktree', 'add', '-q', other, 'merged')

    const refs = await readRefs(rig.tool, root)
    const by = Object.fromEntries(refs.refs.map((ref) => [ref.ref, ref]))
    expect(Object.keys(by).sort()).toEqual(['refs/heads/feature/x', 'refs/heads/main', 'refs/heads/merged', 'refs/remotes/origin/main', 'refs/tags/v1'])
    expect(refs).toMatchObject({ root, main: 'refs/heads/main', head: { branch: 'refs/heads/feature/x', oid: oidOf(root, 'HEAD') }, truncated: false })
    expect(by['refs/heads/feature/x']).toMatchObject({ name: 'feature/x', kind: 'branch', upstream: 'refs/remotes/origin/main', ahead: 1, behind: 0, upstreamGone: false, merged: false, worktree: root })
    expect(by['refs/heads/merged']).toMatchObject({ merged: true, worktree: other, upstream: null, ahead: null, behind: null })
    expect(by['refs/remotes/origin/main']).toMatchObject({ name: 'origin/main', kind: 'remote', merged: true, worktree: null })
    expect(by['refs/tags/v1']).toMatchObject({ name: 'v1', kind: 'tag', oid: oidOf(root, 'main'), merged: true })
    expect(by['refs/heads/main'].committedAt).toBe(Number(rig.git(root, 'log', '-1', '--format=%ct', 'main').trim()) * 1000)
  })

  it('上游没了答 upstreamGone;游离 HEAD 的 branch 为 null;没有 main 与 master 时 main 为 null', async () => {
    const origin = await rig.repo({ 'a.txt': 'a\n' })
    rig.git(origin, 'branch', '-m', 'trunk')
    const root = path.join(await rig.dir(), 'clone')
    rig.git(origin, 'clone', '-q', origin, root)
    expect((await readRefs(rig.tool, root)).main).toBe('refs/heads/trunk')
    rig.git(root, 'update-ref', '-d', 'refs/remotes/origin/trunk')
    rig.git(root, 'symbolic-ref', '-d', 'refs/remotes/origin/HEAD')
    rig.git(root, 'switch', '-q', '--detach')
    const refs = await readRefs(rig.tool, root)
    expect(refs).toMatchObject({ main: null, head: { branch: null, oid: oidOf(root, 'HEAD') } })
    expect(refs.refs).toMatchObject([{ name: 'trunk', upstreamGone: true, ahead: null, behind: null, merged: false }])
  })

  it('还没有提交的仓库答空表,当前分支照样答得出', async () => {
    const root = await rig.repo()
    expect(await readRefs(rig.tool, root)).toEqual({ root, head: { branch: 'refs/heads/main', oid: null }, main: null, refs: [], truncated: false })
  })
})
