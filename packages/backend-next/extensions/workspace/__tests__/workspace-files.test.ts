import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { noopLogger } from '@onething/backend-next/logging'
import { Picker } from '@onething/backend-next/pick'
import { nodeFileAccess } from '../../../extension/extension-files.js'
import { pinyinReadings } from '../../pinyin/pinyin-extension.js'
import { WorkspaceFileLists, pickFiles, scanWorkdir } from '../workspace-files.js'
import { findGitRepo, parseGitIndex, trackedPaths } from '../workspace-git.js'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }) })

async function tree(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-workspace-')))
  roots.push(root)
  for (const [file, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await fs.writeFile(path.join(root, file), content)
  }
  return root
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.quotepath=off', ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  })
}

const listed = async (workdir: string, maxFiles?: number): Promise<readonly string[]> => (await scanWorkdir(nodeFileAccess, workdir, 0, maxFiles === undefined ? {} : { maxFiles })).paths

describe('列工作目录的文件', () => {
  it('照 .gitignore 跳过:目录模式、通配、! 放回来;路径相对工作目录、用 /、按字典序', async () => {
    const root = await tree({
      '.gitignore': 'dist/\n*.log\n!keep.log\n/only-root.txt\n',
      'dist/out.js': '', 'a.log': '', 'keep.log': '', 'only-root.txt': '', 'src/only-root.txt': '', 'src/main.ts': '', 'README.md': '',
    })
    expect(await listed(root)).toEqual(['.gitignore', 'README.md', 'keep.log', 'src/main.ts', 'src/only-root.txt'])
  })

  it('嵌套的 .gitignore 只管自己那一层往下,深的说了算;被排除的目录不往里走,它里面的 .gitignore 也放不回来(和 git 一样)', async () => {
    const root = await tree({
      '.gitignore': '*.gen.ts\n',
      'a.gen.ts': '',
      'src/.gitignore': 'generated/\n!important.gen.ts\n',
      'src/important.gen.ts': '', 'src/other.gen.ts': '', 'src/generated/x.ts': '', 'lib/generated/y.ts': '',
      'out/.gitignore': '!*\n', 'out/bundle.js': '',
    })
    await fs.appendFile(path.join(root, '.gitignore'), 'out/\n')
    expect(await listed(root)).toEqual(['.gitignore', 'lib/generated/y.ts', 'src/.gitignore', 'src/important.gen.ts'])
  })

  it('.git、node_modules 这类目录与 .DS_Store 不是 git 仓库也照样跳过;不是 git 仓库的目录照样认它自己的 .gitignore', async () => {
    const root = await tree({
      '.gitignore': 'tmp/\n', 'tmp/a.txt': '', '.git/config': '', 'node_modules/x/index.js': '', 'src/node_modules/y.js': '', '__pycache__/a.pyc': '', '.venv/bin/python': '', '.DS_Store': '', 'src/.DS_Store': '',
      '.hg/store': '', '.svn/entries': '', 'ok.txt': '', '.github/ci.yml': '',
    })
    expect(await findGitRepo(nodeFileAccess, path.join(root, 'src'))).toMatchObject({ root })
    await fs.rm(path.join(root, '.git'), { recursive: true })
    expect(await findGitRepo(nodeFileAccess, root)).toBeNull()
    expect(await listed(root)).toEqual(['.github/ci.yml', '.gitignore', 'ok.txt'])
  })

  it('工作目录在 git 仓库里:仓库根到工作目录之间各层的 .gitignore 与 .git/info/exclude 也算;不在仓库里时外面的 .gitignore 不算', async () => {
    const repo = await tree({ '.gitignore': 'from-root/\n', 'pkg/.gitignore': '*.tmp\n', 'pkg/app/from-root/x.ts': '', 'pkg/app/a.tmp': '', 'pkg/app/b.excluded': '', 'pkg/app/main.ts': '' })
    git(repo, 'init', '-q')
    await fs.writeFile(path.join(repo, '.git', 'info', 'exclude'), '*.excluded\n')
    expect(await listed(path.join(repo, 'pkg', 'app'))).toEqual(['main.ts'])
    await fs.rm(path.join(repo, '.git'), { recursive: true })
    expect(await listed(path.join(repo, 'pkg', 'app'))).toEqual(['a.tmp', 'b.excluded', 'from-root/x.ts', 'main.ts'])
  })

  it('已经进了 git 的文件哪怕被 .gitignore 写到也照列(和 git ls-files 一样);sparse 之类不在盘上的不列', async () => {
    const root = await tree({ '.gitignore': 'vendor/\n*.lock\n', 'vendor/kept.js': '', 'vendor/untracked.js': '', 'yarn.lock': '', 'src/a.ts': '' })
    git(root, 'init', '-q')
    git(root, 'add', '-f', 'vendor/kept.js', 'yarn.lock', 'src/a.ts', '.gitignore')
    expect(await listed(root)).toEqual(['.gitignore', 'src/a.ts', 'vendor/kept.js', 'yarn.lock'])
    await fs.rm(path.join(root, 'yarn.lock'))
    expect(await listed(root)).toEqual(['.gitignore', 'src/a.ts', 'vendor/kept.js'])
  })

  it('git 索引:v2 / v3 / v4 三种格式读出的已跟踪文件一样(中文名、v4 的前缀压缩);标了 skip-worktree 的不算', async () => {
    const root = await tree({ 'a.txt': '', 'dir/b.txt': '', 'dir/deeper/c 文件.txt': '', 'skip.txt': '' })
    git(root, 'init', '-q')
    git(root, 'add', '.')
    const repo = (await findGitRepo(nodeFileAccess, root))!
    git(root, 'update-index', '--index-version', '2')
    expect(await trackedPaths(nodeFileAccess, repo)).toEqual(['a.txt', 'dir/b.txt', 'dir/deeper/c 文件.txt', 'skip.txt'])
    git(root, 'update-index', '--skip-worktree', 'skip.txt')
    for (const version of ['3', '4']) {
      git(root, 'update-index', '--index-version', version)
      expect((await fs.readFile(path.join(root, '.git', 'index'))).readUInt32BE(4)).toBe(Number(version))
      expect(await trackedPaths(nodeFileAccess, repo)).toEqual(['a.txt', 'dir/b.txt', 'dir/deeper/c 文件.txt'])
    }
    expect(parseGitIndex(Buffer.from('DIRC'))).toBeNull()
    expect(parseGitIndex(Buffer.from('nope, not an index'))).toBeNull()
  })

  it('符号链接:指向工作目录里文件的照列;指到外面的、指向目录的不列', async () => {
    const outside = await tree({ 'secret.txt': 'x', 'dir/y.txt': '' })
    const root = await tree({ 'real.txt': '', 'sub/inner.txt': '' })
    await fs.symlink(path.join(root, 'real.txt'), path.join(root, 'link-inside.txt'))
    await fs.symlink(path.join(outside, 'secret.txt'), path.join(root, 'link-outside.txt'))
    await fs.symlink(path.join(root, 'sub'), path.join(root, 'link-dir'))
    await fs.symlink(path.join(outside, 'dir'), path.join(root, 'link-outside-dir'))
    expect(await listed(root)).toEqual(['link-inside.txt', 'real.txt', 'sub/inner.txt'])
  })

  it('敏感区不列:敏感的目录整个不进去、敏感的文件不列、链接指进敏感区的不列、进了 git 的也不列;工作目录本身敏感就一个都不列', async () => {
    const root = await tree({ 'keys/id_rsa': 'k', 'keys/deep/x': 'x', 'creds.txt': 'c', 'ok/id-card.md': 'fine', '.gitignore': 'creds.txt\n' })
    const sensitive = (realPath: string): boolean => realPath === path.join(root, 'keys') || realPath.startsWith(`${path.join(root, 'keys')}${path.sep}`) || realPath === path.join(root, 'creds.txt')
    await fs.symlink(path.join(root, 'keys', 'id_rsa'), path.join(root, 'link-to-key'))
    git(root, 'init', '-q')
    git(root, 'add', '-f', 'creds.txt', 'keys/id_rsa', '.gitignore')
    const listedDirs: string[] = []
    const recording = { ...nodeFileAccess, list: async (dir: string) => { listedDirs.push(dir); return nodeFileAccess.list(dir) } }
    const listing = await scanWorkdir(recording, root, 0, { sensitive })
    expect([listing.paths, listing.sensitiveWorkdir]).toEqual([['.gitignore', 'ok/id-card.md'], false])
    expect(listedDirs.filter((dir) => dir.startsWith(path.join(root, 'keys')))).toEqual([])
    const inside = await scanWorkdir(nodeFileAccess, path.join(root, 'keys'), 0, { sensitive })
    expect([inside.paths, inside.sensitiveWorkdir, inside.truncated]).toEqual([[], true, false])
  })

  it('列到上限就停,truncated 为真', async () => {
    const root = await tree(Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`f${index}.txt`, ''])))
    const listing = await scanWorkdir(nodeFileAccess, root, 0, { maxFiles: 4 })
    expect([listing.paths.length, listing.truncated]).toEqual([4, true])
    expect((await scanWorkdir(nodeFileAccess, root, 0)).truncated).toBe(false)
  })

  it('工作目录不在了答 WORKDIR_NOT_FOUND', async () => {
    const root = await tree({ 'a.txt': '' })
    await expect(scanWorkdir(nodeFileAccess, path.join(root, 'gone'), 0)).rejects.toMatchObject({ code: 'WORKDIR_NOT_FOUND' })
    await expect(scanWorkdir(nodeFileAccess, path.join(root, 'a.txt'), 0)).rejects.toMatchObject({ code: 'WORKDIR_NOT_FOUND' })
  })
})

describe('挑文件', () => {
  const picker = new Picker({ log: noopLogger })
  picker.registerReadingPack({ id: 'pinyin', readings: pinyinReadings }, 'test')
  const pick = (query: string, texts: readonly string[], options: { readonly limit: number }) => picker.match(query, texts, options)

  it('文件名挑得中的排在只有整条路径挑得中的前面;命中位置是整条路径里的', async () => {
    const root = await tree({ 'main/src/foo.ts': '', 'src/main.ts': '', 'lib/domain.ts': '' })
    const listing = await scanWorkdir(nodeFileAccess, root, 0)
    const items = pickFiles(listing, 'main', 50, pick)
    expect(items.map((item) => item.path)).toEqual(['src/main.ts', 'lib/domain.ts', 'main/src/foo.ts'])
    expect(items[0].match).toEqual({ tier: 'char', ranges: [{ start: 4, end: 8 }] })
    expect(items[2].match).toEqual({ tier: 'char', ranges: [{ start: 0, end: 4 }] })
  })

  it('拼音首字母挑中文文件名;不给 query 按字典序;limit 只留前几条', async () => {
    const root = await tree({ 'docs/文件管理.md': '', 'docs/网络.md': '', 'src/a.ts': '', 'src/b.ts': '' })
    const listing = await scanWorkdir(nodeFileAccess, root, 0)
    expect(pickFiles(listing, 'wjgl', 50, pick)).toEqual([{ path: 'docs/文件管理.md', match: { tier: 'initial', ranges: [{ start: 5, end: 9 }] } }])
    expect(pickFiles(listing, undefined, 3, pick).map((item) => item.path)).toEqual(['docs/文件管理.md', 'docs/网络.md', 'src/a.ts'])
    expect(pickFiles(listing, '  ', 2, pick)).toEqual([{ path: 'docs/文件管理.md' }, { path: 'docs/网络.md' }])
    expect(pickFiles(listing, 'src/', 1, pick).map((item) => item.path)).toEqual(['src/a.ts'])
  })
})

describe('文件表缓存', () => {
  it('5 秒内复用;过了 5 秒、invalidate 或 refresh 才重扫;不同工作目录各一张', async () => {
    const root = await tree({ 'a.txt': '' })
    const other = await tree({ 'b.txt': '' })
    let now = 1000
    const lists = new WorkspaceFileLists(nodeFileAccess, () => now, async () => () => false)
    expect((await lists.listing(root)).paths).toEqual(['a.txt'])
    await fs.writeFile(path.join(root, 'new.txt'), '')
    now += 4999
    expect((await lists.listing(root)).paths).toEqual(['a.txt'])
    expect((await lists.listing(other)).paths).toEqual(['b.txt'])
    now += 1
    expect((await lists.listing(root)).paths).toEqual(['a.txt', 'new.txt'])
    await fs.rm(path.join(root, 'a.txt'))
    expect((await lists.listing(root)).paths).toEqual(['a.txt', 'new.txt'])
    lists.invalidate(root)
    expect((await lists.listing(root)).paths).toEqual(['new.txt'])
    await fs.writeFile(path.join(root, 'third.txt'), '')
    expect((await lists.listing(root, true)).paths).toEqual(['new.txt', 'third.txt'])
  })
})
