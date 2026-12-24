import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GIT_TEXT_MAX_BYTES, type GitDiffLine } from '@onething/contract/git'
import { parseUnifiedDiff, readDiff, readOriginal, readOriginalBytes } from '../git-diff.js'
import { buildRig, type Rig } from './git-rig.js'

let rig: Rig
beforeEach(async () => { rig = await buildRig() })
afterEach(async () => { await rig.dispose() })

const line = (kind: GitDiffLine['kind'], text: string, oldLine: number | null, newLine: number | null, noNewlineAtEnd = false): GitDiffLine => ({ kind, text, oldLine, newLine, noNewlineAtEnd })

describe('解析 unified diff', () => {
  it('hunk 头省略的行数当 1;逐行带新旧行号;「\\ No newline」记在上一行;以 --- / +++ 开头的内容行不当文件头', () => {
    const parsed = parseUnifiedDiff([
      'diff --git a/x b/x', 'index 1..2 100644', '--- a/x', '+++ b/x',
      '@@ -1,3 +1,3 @@ function f() {', ' keep', '--- old dashes', '+++ new pluses', ' tail',
      '@@ -10 +10 @@', '-last', '\\ No newline at end of file', '+last!', '\\ No newline at end of file', '',
    ].join('\n'))
    expect(parsed.binary).toBe(false)
    expect(parsed.hunks).toEqual([
      { oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, section: 'function f() {', lines: [line('context', 'keep', 1, 1), line('delete', '-- old dashes', 2, null), line('add', '++ new pluses', null, 2), line('context', 'tail', 3, 3)] },
      { oldStart: 10, oldLines: 1, newStart: 10, newLines: 1, section: '', lines: [line('delete', 'last', 10, null, true), line('add', 'last!', null, 10, true)] },
    ])
  })

  it('二进制答 binary、没有 hunk;输出被截断时只给读全了的部分,不抛', () => {
    expect(parseUnifiedDiff('diff --git a/x b/x\nBinary files a/x and b/x differ\n')).toEqual({ binary: true, hunks: [] })
    const cut = parseUnifiedDiff('@@ -1,3 +1,3 @@\n a\n-b\n')
    expect(cut.hunks[0].lines).toEqual([line('context', 'a', 1, 1), line('delete', 'b', 2, null)])
  })
})

describe('真仓库的 diff', () => {
  it('工作区相对暂存区、暂存区相对 HEAD 各是各的;删掉的文件全是删行', async () => {
    const root = await rig.repo({ 'a.txt': 'one\ntwo\nthree\n', 'gone.txt': 'bye\n' })
    await rig.write(root, 'a.txt', 'one\nTWO\nthree\n')
    rig.git(root, 'add', 'a.txt')
    await rig.write(root, 'a.txt', 'one\nTWO\nthree\nfour\n')
    await fs.rm(path.join(root, 'gone.txt'))
    expect((await readDiff(rig.tool, root, { path: 'a.txt', staged: true, from: null })).hunks[0].lines).toEqual([
      line('context', 'one', 1, 1), line('delete', 'two', 2, null), line('add', 'TWO', null, 2), line('context', 'three', 3, 3),
    ])
    expect((await readDiff(rig.tool, root, { path: 'a.txt', staged: false, from: null })).hunks[0].lines.filter((l) => l.kind !== 'context')).toEqual([line('add', 'four', null, 4)])
    expect(await readDiff(rig.tool, root, { path: 'gone.txt', staged: false, from: null })).toMatchObject({ untracked: false, hunks: [{ oldStart: 1, oldLines: 1, newStart: 0, newLines: 0, lines: [line('delete', 'bye', 1, null)] }] })
  })

  it('没跟踪的文件当成整个新加;改名带上 from 按改名比、不带就是新加;二进制答 binary', async () => {
    const root = await rig.repo({ 'old.txt': 'same\nlines\nhere\nand\nmore\n', 'img.bin': Buffer.from([0, 1, 2]) })
    await rig.write(root, 'fresh.txt', 'x\ny\n')
    rig.git(root, 'mv', 'old.txt', 'new.txt')
    await rig.write(root, 'img.bin', Buffer.from([0, 7, 7]))
    expect(await readDiff(rig.tool, root, { path: 'fresh.txt', staged: false, from: null })).toMatchObject({ untracked: true, binary: false, hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: [line('add', 'x', null, 1), line('add', 'y', null, 2)] }] })
    expect(await readDiff(rig.tool, root, { path: 'new.txt', staged: true, from: 'old.txt' })).toMatchObject({ from: 'old.txt', hunks: [] })
    expect((await readDiff(rig.tool, root, { path: 'new.txt', staged: true, from: null })).hunks[0]).toMatchObject({ oldLines: 0, newLines: 5 })
    expect(await readDiff(rig.tool, root, { path: 'img.bin', staged: false, from: null })).toMatchObject({ binary: true, hunks: [] })
  })

  it('路径按字面:名字里有 * 与 : 也只比这一个文件', async () => {
    const root = await rig.repo({ 'a*.txt': 'star\n', 'ab.txt': 'b\n', ':colon.txt': 'c\n' })
    await rig.write(root, 'a*.txt', 'star changed\n')
    await rig.write(root, 'ab.txt', 'b changed\n')
    await rig.write(root, ':colon.txt', 'c changed\n')
    const starred = await readDiff(rig.tool, root, { path: 'a*.txt', staged: false, from: null })
    expect(starred.hunks.flatMap((h) => h.lines).map((l) => l.text)).toEqual(['star', 'star changed'])
    expect((await readDiff(rig.tool, root, { path: ':colon.txt', staged: false, from: null })).hunks).toHaveLength(1)
  })

  it('只读:工作区那一侧的 diff 不顺手刷新并写回索引(git diff 不认 GIT_OPTIONAL_LOCKS,靠 diff.autoRefreshIndex=false),只改了修改时间的文件没有 hunk', async () => {
    const root = await rig.repo({ 'a.txt': 'a\n', 'b.txt': 'b\n' })
    const index = path.join(root, '.git', 'index')
    const later = new Date(Date.now() + 60_000)
    await fs.utimes(path.join(root, 'a.txt'), later, later)
    await rig.write(root, 'b.txt', 'b changed\n')
    const before = await fs.readFile(index)
    expect((await readDiff(rig.tool, root, { path: 'a.txt', staged: false, from: null })).hunks).toEqual([])
    expect((await readDiff(rig.tool, root, { path: 'b.txt', staged: false, from: null })).hunks).toHaveLength(1)
    expect((await fs.readFile(index)).equals(before)).toBe(true)
    await expect(fs.stat(path.join(root, '.git', 'index.lock'))).rejects.toThrow()
  })
})

describe('不跑仓库配置里的外部程序', () => {
  it('仓库配了 textconv 与外部 diff:diff 不跑它们,答原样的 hunk', async () => {
    const root = await rig.repo({ 'a.secret': 'plain\n', '.gitattributes': '*.secret diff=evil\n' })
    const marker = path.join(root, 'driver-ran')
    await rig.write(root, 'driver.sh', `#!/bin/sh\ntouch ${JSON.stringify(marker)}\necho converted\n`)
    await fs.chmod(path.join(root, 'driver.sh'), 0o755)
    rig.git(root, 'config', 'diff.evil.textconv', path.join(root, 'driver.sh'))
    rig.git(root, 'config', 'diff.external', path.join(root, 'driver.sh'))
    await rig.write(root, 'a.secret', 'changed\n')
    const diff = await readDiff(rig.tool, root, { path: 'a.secret', staged: false, from: null })
    expect(diff.hunks.flatMap((h) => h.lines).map((l) => `${l.kind}:${l.text}`)).toEqual(['delete:plain', 'add:changed'])
    await expect(fs.stat(marker)).rejects.toThrow()
  })
})

describe('改动之前的全文', () => {
  it('HEAD 那一版与暂存区那一版;那一版里没有答 exists 假;目录不算文件', async () => {
    const root = await rig.repo({ 'a.txt': 'head\n', 'dir/b.txt': 'b\n' })
    await rig.write(root, 'a.txt', 'staged\n')
    rig.git(root, 'add', 'a.txt')
    await rig.write(root, 'a.txt', 'worktree\n')
    await rig.write(root, 'new.txt', 'n\n')
    rig.git(root, 'add', 'new.txt')
    expect(await readOriginal(rig.tool, root, 'a.txt', 'head')).toEqual({ path: 'a.txt', version: 'head', exists: true, bytes: 5, binary: false, text: 'head\n', truncated: false })
    expect(await readOriginal(rig.tool, root, 'a.txt', 'index')).toMatchObject({ exists: true, text: 'staged\n' })
    expect(await readOriginal(rig.tool, root, 'new.txt', 'head')).toMatchObject({ exists: false, text: null })
    expect(await readOriginal(rig.tool, root, 'new.txt', 'index')).toMatchObject({ exists: true, text: 'n\n' })
    expect(await readOriginal(rig.tool, root, 'dir', 'head')).toMatchObject({ exists: false })
    expect(await readOriginal(rig.tool, root, 'nope.txt', 'head')).toMatchObject({ exists: false })
  })

  it('二进制只答字节数;超过 256KB 只给前面(截在半个字上就去掉那半个)', async () => {
    const big = `${'中'.repeat(GIT_TEXT_MAX_BYTES / 3)}尾`
    const root = await rig.repo({ 'bin.dat': Buffer.from([1, 0, 2]), 'big.txt': big })
    expect(await readOriginal(rig.tool, root, 'bin.dat', 'head')).toEqual({ path: 'bin.dat', version: 'head', exists: true, bytes: 3, binary: true, text: null, truncated: false })
    const original = await readOriginal(rig.tool, root, 'big.txt', 'head')
    expect([original.truncated, original.bytes, original.text?.endsWith('中'), original.text?.includes('�')]).toEqual([true, Buffer.byteLength(big), true, false])
  })

  it('给一个提交的 oid 就答那个提交里的那一版;没有这个提交报 REVISION_NOT_FOUND', async () => {
    const root = await rig.repo({ 'a.txt': 'first\n' })
    const first = rig.git(root, 'rev-parse', 'HEAD').trim()
    await rig.write(root, 'a.txt', 'second\n')
    await rig.write(root, 'late.txt', 'late\n')
    rig.git(root, 'add', '-A')
    rig.git(root, 'commit', '-qm', 'second')
    expect(await readOriginal(rig.tool, root, 'a.txt', first)).toMatchObject({ version: first, exists: true, text: 'first\n' })
    expect(await readOriginal(rig.tool, root, 'late.txt', first)).toMatchObject({ exists: false, text: null })
    await expect(readOriginal(rig.tool, root, 'a.txt', 'f'.repeat(40))).rejects.toMatchObject({ code: 'REVISION_NOT_FOUND' })
  })

  it('原样字节:哪一版都能取,没有的答 exists 假', async () => {
    const root = await rig.repo({ 'dot.png': Buffer.from([0x89, 0x50, 0, 1]) })
    const first = rig.git(root, 'rev-parse', 'HEAD').trim()
    expect(await readOriginalBytes(rig.tool, root, 'dot.png', first)).toEqual({ path: 'dot.png', version: first, exists: true, bytes: 4, data: Buffer.from([0x89, 0x50, 0, 1]).toString('base64') })
    expect(await readOriginalBytes(rig.tool, root, 'gone.png', 'head')).toEqual({ path: 'gone.png', version: 'head', exists: false, bytes: 0, data: null })
  })
})
