import { describe, expect, it } from 'vitest'
import type { GitChangedFile, GitRef, GitRefs } from '../../../data/git-source'
import { branchRows } from '../git-branch-tree'
import { flatFileRows, treeFileRows } from '../git-file-rows'
import { shortWhen } from '../git-when'

const branch = (name: string, extra: Partial<GitRef> = {}): GitRef => ({
  ref: `refs/heads/${name}`,
  name,
  kind: 'branch',
  oid: 'a'.repeat(40),
  upstream: null,
  ahead: null,
  behind: null,
  upstreamGone: false,
  committedAt: 1,
  worktree: null,
  merged: false,
  ...extra,
})

const refsOf = (...refs: GitRef[]): GitRefs => ({ root: '/repo', head: { branch: 'refs/heads/work', oid: 'a'.repeat(40) }, main: 'refs/heads/main', refs, truncated: false })

const labels = (refs: GitRefs, query = '', toggled: string[] = []) =>
  branchRows(refs, query, new Set(toggled)).map((row) => `${' '.repeat(row.depth)}${row.kind === 'ref' ? row.label : row.kind === 'folder' ? `${row.name}/` : row.id}`)

describe('branchRows', () => {
  const refs = refsOf(
    branch('main'),
    branch('work'),
    branch('fix/a', { committedAt: 9 }),
    branch('fix/b', { committedAt: 3 }),
    branch('solo/one', { committedAt: 5 }),
    branch('old', { merged: true }),
    branch('origin/main', { ref: 'refs/remotes/origin/main', kind: 'remote' }),
    branch('v1', { ref: 'refs/tags/v1', kind: 'tag' }),
  )

  it('当前分支和主线在最上面,没并入的按前缀归组,并入的、远程、标签先收着', () => {
    expect(labels(refs)).toEqual(['all', 'section:local', ' work', ' main', ' fix/', '  a', '  b', ' solo/one', ' section:merged', 'section:remote', 'section:tag'])
  })

  it('点开收着的那一节,再点一次收回去', () => {
    expect(labels(refs, '', ['section:merged'])).toContain('  old')
    expect(labels(refs, '', ['section:local'])).toEqual(['all', 'section:local', 'section:remote', 'section:tag'])
  })

  it('找分支时只剩找到的,收着的也展开', () => {
    expect(labels(refs, 'OLD')).toEqual(['section:local', ' section:merged', '  old'])
    expect(labels(refs, 'nothing')).toEqual([])
  })

  it('在别的目录检出的分支标出来,当前分支不算', () => {
    const rows = branchRows(refsOf(branch('work', { worktree: '/repo' }), branch('else', { worktree: '/other' })), '', new Set())
    expect(rows.flatMap((row) => (row.kind === 'ref' ? [[row.label, row.elsewhere]] : []))).toEqual([['work', false], ['else', true]])
  })
})

describe('改动文件的行', () => {
  const file = (path: string): GitChangedFile => ({ path, from: null, change: 'modified', lines: { added: 1, deleted: 0, binary: false } })
  const files = [file('README.md'), file('src/a/b/one.ts'), file('src/a/b/two.ts'), file('docs/x.md')]

  it('按目录:只有一个子目录的连成一行,目录在前、文件在后', () => {
    expect(treeFileRows(files, new Set()).map((row) => `${row.depth}${row.name}`)).toEqual(['0docs', '1x.md', '0src/a/b', '1one.ts', '1two.ts', '0README.md'])
  })

  it('收起一个目录', () => {
    expect(treeFileRows(files, new Set(['src/a/b/'])).map((row) => row.name)).toEqual(['docs', 'x.md', 'src/a/b', 'README.md'])
  })

  it('平铺:文件名后面跟着目录', () => {
    expect(flatFileRows(files).map((row) => (row.kind === 'file' ? [row.name, row.dir] : []))).toContainEqual(['one.ts', 'src/a/b'])
  })
})

describe('shortWhen', () => {
  const now = new Date(2026, 11, 23, 20, 0).getTime()

  it('今天写几点,今年写月日,再早带上年', () => {
    expect(shortWhen(new Date(2026, 11, 23, 9, 5).getTime(), now)).toBe('09:05')
    expect(shortWhen(new Date(2026, 0, 2).getTime(), now)).toBe('01-02')
    expect(shortWhen(new Date(2025, 0, 2).getTime(), now)).toBe('2025-01-02')
  })
})
