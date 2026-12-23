import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GIT_SUBJECT_MAX_CHARS } from '@onething/contract/git'
import { readAuthors, readLog } from '../git-log.js'
import { buildRig, type Rig } from './git-rig.js'

let rig: Rig
beforeEach(async () => { rig = await buildRig() })
afterEach(async () => { await rig.dispose() })

const oidOf = (root: string, rev: string): string => rig.git(root, 'rev-parse', rev).trim()

async function commit(root: string, file: string, message: string, author = 't <t@t>', at = '2026-01-01T00:00:00Z'): Promise<string> {
  await rig.write(root, file, `${message}\n`)
  rig.git(root, 'add', '.')
  rig.git(root, '-c', `user.name=${author}`, 'commit', '-qm', message, '--author', author, '--date', at)
  return oidOf(root, 'HEAD')
}

const subjects = async (root: string, filter: Parameters<typeof readLog>[2], page = {}): Promise<string[]> => (await readLog(rig.tool, root, filter, page)).commits.map((row) => row.subject)

describe('readLog', () => {
  it('列全部分支、父提交排在后面、合并提交有两个父;别的工具的引用与 stash 不进来', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n' })
    rig.git(root, 'switch', '-qc', 'side')
    const side = await commit(root, 's.txt', 'side')
    rig.git(root, 'switch', '-q', 'main')
    const main = await commit(root, 'm.txt', 'main')
    rig.git(root, 'merge', '-q', '--no-ff', '-m', 'merge', 'side')
    const hidden = rig.git(root, 'commit-tree', 'HEAD^{tree}', '-m', 'hidden').trim()
    rig.git(root, 'update-ref', 'refs/t3/checkpoint', hidden)
    await rig.write(root, 'a.txt', 'dirty\n')
    rig.git(root, 'stash', '-q')
    const { commits, next } = await readLog(rig.tool, root, {}, {})
    expect(next).toBeNull()
    expect(commits.map((row) => row.subject).sort()).toEqual(['init', 'main', 'merge', 'side'])
    expect(commits[0]).toMatchObject({ subject: 'merge', parents: [main, side] })
    const at = new Map(commits.map((row, index) => [row.oid, index]))
    for (const row of commits) for (const parent of row.parents) expect(at.get(parent)).toBeGreaterThan(at.get(row.oid)!)
  })

  it('分页接得上;只看一个分支;不存在的分支答 REVISION_NOT_FOUND', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n' })
    for (const name of ['1', '2', '3', '4']) await commit(root, `${name}.txt`, name)
    rig.git(root, 'branch', 'old', 'HEAD~3')
    const first = await readLog(rig.tool, root, {}, { limit: 2 })
    expect([first.commits.map((row) => row.subject), first.next]).toEqual([['4', '3'], 2])
    const second = await readLog(rig.tool, root, {}, { limit: 2, skip: 2 })
    expect([second.commits.map((row) => row.subject), second.next]).toEqual([['2', '1'], 4])
    expect(await readLog(rig.tool, root, {}, { limit: 2, skip: 4 })).toMatchObject({ commits: [{ subject: 'init' }], next: null })
    expect(await subjects(root, { ref: 'refs/heads/old' })).toEqual(['1', 'init'])
    await expect(readLog(rig.tool, root, { ref: 'refs/heads/nope' }, {})).rejects.toMatchObject({ code: 'REVISION_NOT_FOUND' })
  })

  it('筛选:说明按字面不分大小写、提交号排最前、作者、时间、路径', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n' })
    const fix = await commit(root, 'src/x.ts', 'Fix [a.b] thing', 'Ann <ann@x>')
    await commit(root, 'docs/y.md', 'docs only', 'Bob <bob@x>')
    expect(await subjects(root, { search: 'fix [A.B]' })).toEqual(['Fix [a.b] thing'])
    expect(await subjects(root, { search: 'fix .a.b.' })).toEqual([])
    expect(await subjects(root, { search: fix.slice(0, 10) })).toEqual(['Fix [a.b] thing'])
    expect(await subjects(root, { author: 'bob' })).toEqual(['docs only'])
    expect(await subjects(root, { path: 'src' })).toEqual(['Fix [a.b] thing'])
    expect(await subjects(root, { since: Date.now() + 86_400_000 })).toEqual([])
    expect(await subjects(root, { until: Date.now() - 86_400_000 })).toEqual([])
    expect((await subjects(root, { since: Date.now() - 86_400_000 })).length).toBe(3)
    expect(await readAuthors(rig.tool, root)).toEqual(expect.arrayContaining(['Ann', 'Bob', 't']))
  })

  it('说明第一段很长时截断;没有提交答空', async () => {
    const root = await rig.repo()
    expect(await readLog(rig.tool, root, {}, {})).toEqual({ commits: [], next: null })
    expect(await readAuthors(rig.tool, root)).toEqual([])
    await commit(root, 'a.txt', '长'.repeat(1000))
    expect((await subjects(root, {}))[0]).toHaveLength(GIT_SUBJECT_MAX_CHARS)
  })
})
