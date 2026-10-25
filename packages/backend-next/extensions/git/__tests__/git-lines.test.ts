import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GitLineCount } from '@onething/contract/git'
import { nodeFileAccess } from '../../../extension/extension-files.js'
import { countUntracked, linesOfNewFile, parseNumstat } from '../git-lines.js'
import { buildRig, type Rig } from './git-rig.js'

let rig: Rig
beforeEach(async () => { rig = await buildRig() })
afterEach(async () => { await rig.dispose() })

const lines = (added: number, deleted: number): GitLineCount => ({ added, deleted, binary: false })

const BINARY: GitLineCount = { added: 0, deleted: 0, binary: true }

describe('解析 git diff --numstat -z', () => {
  it('普通的一行、二进制(- -)、改名(路径空着,原路径与新路径是后两条,按新路径记)、路径里带 tab 与空格;同一个路径出现两次就加起来', () => {
    const output = Buffer.from([
      '3\t1\tsrc/a b.ts', '-\t-\timg.png', '2\t2\t', 'old name.ts', 'new name.ts', '1\t0\twith\ttab.txt', '0\t0\tc.txt', '4\t0\tc.txt', '',
    ].join('\0'))
    expect(Object.fromEntries(parseNumstat(output))).toEqual({
      'src/a b.ts': lines(3, 1),
      'img.png': BINARY,
      'new name.ts': lines(2, 2),
      'with\ttab.txt': lines(1, 0),
      'c.txt': lines(4, 0),
    })
    expect(parseNumstat(Buffer.alloc(0)).size).toBe(0)
  })
})

describe('没跟踪的文件按 git 对新文件的习惯数', () => {
  it('行数 = 换行符个数,最后一行没换行也算一行,空文件 0 行;前 8000 字节里有 0 字节算二进制(第 8001 个字节才是 0 就不算)', () => {
    expect(linesOfNewFile(Buffer.from('a\nb\n'))).toEqual(lines(2, 0))
    expect(linesOfNewFile(Buffer.from('a\nb'))).toEqual(lines(2, 0))
    expect(linesOfNewFile(Buffer.alloc(0))).toEqual(lines(0, 0))
    expect(linesOfNewFile(Buffer.from('\n\n\n'))).toEqual(lines(3, 0))
    expect(linesOfNewFile(Buffer.concat([Buffer.alloc(7999, 0x61), Buffer.from([0])]))).toEqual(BINARY)
    expect(linesOfNewFile(Buffer.concat([Buffer.alloc(8000, 0x61), Buffer.from([0])]))).toEqual(lines(1, 0))
  })

  it('和 git diff --no-index --numstat /dev/null 文件 逐个对得上:文本、没有末尾换行、空文件、早的 0 字节、晚的 0 字节、CRLF、中文、符号链接', async () => {
    const root = await rig.repo({ 'tracked.txt': 't\n' })
    const files: Record<string, string | Buffer> = {
      'text.txt': 'one\ntwo\nthree\n',
      'no-newline.txt': 'one\ntwo',
      'empty.txt': '',
      'early-nul.bin': Buffer.concat([Buffer.alloc(100, 0x61), Buffer.from([0]), Buffer.alloc(100, 0x61)]),
      'late-nul.txt': Buffer.concat([Buffer.alloc(8000, 0x61), Buffer.from([0]), Buffer.from('\nmore\n')]),
      'crlf.txt': 'a\r\nb\r\nc',
      'deep/中文.md': '第一行\n第二行\n',
    }
    for (const [file, content] of Object.entries(files)) await rig.write(root, file, content)
    await fs.symlink('text.txt', path.join(root, 'link.txt'))
    const untracked = [...Object.keys(files), 'link.txt']
    const ours = await countUntracked(nodeFileAccess, root, untracked, () => false)
    for (const file of untracked) {
      const theirs = rig.gitDiff(root, 'diff', '--no-index', '--numstat', '--', '/dev/null', file).trim().split('\t')
      const expected = theirs[0] === '-' ? BINARY : lines(Number(theirs[0]), Number(theirs[1]))
      expect([file, ours.get(file)]).toEqual([file, expected])
    }
  })

  it('一次最多读额度那么多字节:按先后记账,放不下的那个不读(答不出、不在表里),后面放得下的照读', async () => {
    const root = await rig.dir()
    await rig.write(root, 'a.txt', 'aaaa\n'.repeat(2))
    await rig.write(root, 'big.txt', 'b\n'.repeat(50))
    await rig.write(root, 'c.txt', 'cc\n')
    const counts = await countUntracked(nodeFileAccess, root, ['a.txt', 'big.txt', 'c.txt'], () => false, 20)
    expect(Object.fromEntries(counts)).toEqual({ 'a.txt': lines(2, 0), 'c.txt': lines(1, 0) })
  })

  it('权限表敏感区里的(文件本身在里面,或链接指进去)不打开、不数;断了的链接也不数', async () => {
    const root = await rig.dir()
    const keys = path.join(root, 'keys')
    await rig.write(root, 'keys/id_rsa', 'PRIVATE\n')
    await rig.write(root, 'ok.txt', 'ok\n')
    await fs.symlink(path.join(keys, 'id_rsa'), path.join(root, 'to-key'))
    await fs.symlink('nowhere', path.join(root, 'broken'))
    const opened: string[] = []
    const recording = { ...nodeFileAccess, readHead: async (file: string, limit: number) => { opened.push(file); return nodeFileAccess.readHead(file, limit) } }
    const sensitive = (real: string): boolean => real === keys || real.startsWith(`${keys}${path.sep}`)
    const counts = await countUntracked(recording, root, ['keys/id_rsa', 'to-key', 'broken', 'ok.txt'], sensitive)
    expect(Object.fromEntries(counts)).toEqual({ 'ok.txt': lines(1, 0) })
    expect(opened).toEqual([path.join(root, 'ok.txt')])
  })
})
