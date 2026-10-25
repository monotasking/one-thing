import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WORKSPACE_FILE_TEXT_DEFAULT_BYTES, WORKSPACE_FILE_TEXT_MAX_BYTES, WORKSPACE_IMAGE_MAX_BYTES } from '@onething/contract/workspace'
import { nodeFileAccess } from '../../../extension/extension-files.js'
import { listDir, readTreeFile, readTreeImage, renameInPlace, statPath } from '../workspace-tree.js'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

const NOTHING_SENSITIVE = (_real: string): boolean => false

const RUNNING_AS_ROOT = process.getuid?.() === 0

let root: string
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-workspace-tree-'))) })
afterEach(async () => {
  await fs.chmod(path.join(root, 'locked'), 0o755).catch(() => {})
  await fs.rm(root, { recursive: true, force: true })
})

async function write(file: string, content: string | Buffer = ''): Promise<void> {
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
  await fs.writeFile(path.join(root, file), content)
}

const names = async (dir: string, sensitive = NOTHING_SENSITIVE): Promise<string[]> => (await listDir(nodeFileAccess, dir, sensitive)).entries.map((entry) => entry.name)

const insideOf = (region: string) => (real: string): boolean => real === region || real.startsWith(`${region}${path.sep}`)

describe('listDir:一层一层列', () => {
  it('只列这一层,不往下走;目录排前、各组按名字排(大小写混排,a B c);.git 与 node_modules 不列,点开头的与 .gitignore 写到的照列', async () => {
    await write('.gitignore', 'ignored.txt\n')
    await write('ignored.txt')
    await write('.env')
    await write('c.txt')
    await write('B.txt')
    await write('a.txt')
    await write('zdir/deep/x.txt')
    await write('Adir/y.txt')
    await write('node_modules/pkg/index.js')
    await write('.git/HEAD')
    const listedDirs: string[] = []
    const recording = { ...nodeFileAccess, list: async (dir: string) => { listedDirs.push(dir); return nodeFileAccess.list(dir) } }
    const listing = await listDir(recording, root, NOTHING_SENSITIVE)
    expect(listing.entries.map((entry) => entry.name)).toEqual(['Adir', 'zdir', '.env', '.gitignore', 'a.txt', 'B.txt', 'c.txt', 'ignored.txt'])
    expect(listing.truncated).toBe(false)
    expect(listedDirs).toEqual([root])
  })

  it('每条带种类、在请求的路径下拼的绝对路径、字节数与修改时间;路径按字面归一(结尾的 / 与 .. 去掉,不解符号链接)', async () => {
    await write('real/file.txt', 'hello')
    await fs.symlink(path.join(root, 'real'), path.join(root, 'alias'))
    const stat = await fs.stat(path.join(root, 'real', 'file.txt'))
    const listing = await listDir(nodeFileAccess, `${root}/alias/../alias/`, NOTHING_SENSITIVE)
    expect(listing).toEqual({
      path: path.join(root, 'alias'),
      entries: [{ name: 'file.txt', path: path.join(root, 'alias', 'file.txt'), kind: 'file', linkTarget: null, bytes: 5, modifiedMs: stat.mtimeMs }],
      truncated: false,
    })
  })

  it('符号链接如实标 symlink,linkTarget 说它指着什么(断了是 missing),字节数跟着链接;指向目录的链接排在文件那一组', async () => {
    await write('target.txt', '12345678')
    await write('dir/inner.txt')
    await fs.symlink('target.txt', path.join(root, 'to-file'))
    await fs.symlink('dir', path.join(root, 'to-dir'))
    await fs.symlink('nowhere', path.join(root, 'broken'))
    const entries = (await listDir(nodeFileAccess, root, NOTHING_SENSITIVE)).entries
    expect(entries.map((entry) => [entry.name, entry.kind, entry.linkTarget, entry.bytes])).toEqual([
      ['dir', 'directory', null, expect.any(Number)],
      ['broken', 'symlink', 'missing', null],
      ['target.txt', 'file', null, 8],
      ['to-dir', 'symlink', 'directory', expect.any(Number)],
      ['to-file', 'symlink', 'file', 8],
    ])
    expect(entries.find((entry) => entry.name === 'broken')?.modifiedMs).toBeNull()
  })

  it('敏感区:里面的条目不列,链接指进去的也不列;请求的目录本身(或经链接)在敏感区里答 DIR_SENSITIVE,连读都不读', async () => {
    await write('keys/id_rsa', 'PRIVATE')
    await write('creds.txt', 'secret')
    await write('ok.txt')
    await fs.symlink(path.join(root, 'keys', 'id_rsa'), path.join(root, 'link-to-key'))
    await fs.symlink(path.join(root, 'keys'), path.join(root, 'link-to-keys'))
    const keys = path.join(root, 'keys')
    const sensitive = (real: string): boolean => insideOf(keys)(real) || real === path.join(root, 'creds.txt')
    expect(await names(root, sensitive)).toEqual(['ok.txt'])
    const listedDirs: string[] = []
    const recording = { ...nodeFileAccess, list: async (dir: string) => { listedDirs.push(dir); return nodeFileAccess.list(dir) } }
    await expect(listDir(recording, keys, sensitive)).rejects.toMatchObject({ code: 'DIR_SENSITIVE' })
    await expect(listDir(recording, path.join(root, 'link-to-keys'), sensitive)).rejects.toMatchObject({ code: 'DIR_SENSITIVE' })
    expect(listedDirs).toEqual([])
  })

  it('不是绝对路径答 PATH_NOT_ABSOLUTE,不在答 DIR_NOT_FOUND,是文件答 NOT_A_DIR', async () => {
    await write('a.txt')
    await expect(listDir(nodeFileAccess, 'relative/dir', NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'PATH_NOT_ABSOLUTE' })
    await expect(listDir(nodeFileAccess, '~/x', NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'PATH_NOT_ABSOLUTE' })
    await expect(listDir(nodeFileAccess, path.join(root, 'gone'), NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'DIR_NOT_FOUND' })
    await expect(listDir(nodeFileAccess, path.join(root, 'a.txt'), NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'NOT_A_DIR' })
  })

  it.skipIf(RUNNING_AS_ROOT)('目录在但没有读权限答 DIR_UNREADABLE', async () => {
    await write('locked/x.txt')
    await fs.chmod(path.join(root, 'locked'), 0o000)
    await expect(listDir(nodeFileAccess, path.join(root, 'locked'), NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'DIR_UNREADABLE' })
  })

  it('一层超过上限只给排好序的前那么多条,truncated 为真', async () => {
    for (const name of ['e', 'd', 'c', 'b', 'a']) await write(`${name}.txt`)
    await write('sub/x')
    const listing = await listDir(nodeFileAccess, root, NOTHING_SENSITIVE, 3)
    expect([listing.entries.map((entry) => entry.name), listing.truncated]).toEqual([['sub', 'a.txt', 'b.txt'], true])
    expect((await listDir(nodeFileAccess, root, NOTHING_SENSITIVE, 6)).truncated).toBe(false)
  })
})

describe('readFile:给查看器读文本', () => {
  it('整个读回来;只读前 maxBytes 时 truncated 为真、bytes 是总字节数,截在半个字上去掉那半个字;带修改时间', async () => {
    await write('zh.txt', '中文字')
    const stat = await fs.stat(path.join(root, 'zh.txt'))
    expect(await readTreeFile(nodeFileAccess, path.join(root, 'zh.txt'), undefined)).toEqual({ path: path.join(root, 'zh.txt'), bytes: 9, modifiedMs: stat.mtimeMs, binary: false, text: '中文字', truncated: false })
    expect(await readTreeFile(nodeFileAccess, path.join(root, 'zh.txt'), 4)).toMatchObject({ bytes: 9, text: '中', truncated: true })
  })

  it('缺省读前 1MB,要得再多也最多 20MB', async () => {
    await write('big.txt', 'x')
    const limits: number[] = []
    const recording = { ...nodeFileAccess, readHead: async (file: string, limit: number) => { limits.push(limit); return nodeFileAccess.readHead(file, limit) } }
    await readTreeFile(recording, path.join(root, 'big.txt'), undefined)
    await readTreeFile(recording, path.join(root, 'big.txt'), 64 * 1024 * 1024)
    expect(limits).toEqual([WORKSPACE_FILE_TEXT_DEFAULT_BYTES, WORKSPACE_FILE_TEXT_MAX_BYTES])
  })

  it('二进制(有 0 字节,或文件头是认得出的图片)只答 binary,不给 text、不报错', async () => {
    await write('blob.bin', Buffer.from([1, 2, 0, 3]))
    await write('pic.png', PNG)
    expect(await readTreeFile(nodeFileAccess, path.join(root, 'blob.bin'), undefined)).toMatchObject({ binary: true, text: null, truncated: false, bytes: 4 })
    expect(await readTreeFile(nodeFileAccess, path.join(root, 'pic.png'), undefined)).toMatchObject({ binary: true, text: null })
  })

  it('不是绝对路径 PATH_NOT_ABSOLUTE,没有 FILE_NOT_FOUND,目录 NOT_A_FILE', async () => {
    await write('dir/a.txt')
    await expect(readTreeFile(nodeFileAccess, 'dir/a.txt', undefined)).rejects.toMatchObject({ code: 'PATH_NOT_ABSOLUTE' })
    await expect(readTreeFile(nodeFileAccess, path.join(root, 'nope.txt'), undefined)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
    await expect(readTreeFile(nodeFileAccess, path.join(root, 'dir'), undefined)).rejects.toMatchObject({ code: 'NOT_A_FILE' })
  })

  it.skipIf(RUNNING_AS_ROOT)('文件在但没有读权限答 FILE_UNREADABLE', async () => {
    await write('locked/secret.txt', 's')
    await fs.chmod(path.join(root, 'locked', 'secret.txt'), 0o000)
    await expect(readTreeFile(nodeFileAccess, path.join(root, 'locked', 'secret.txt'), undefined)).rejects.toMatchObject({ code: 'FILE_UNREADABLE' })
    await expect(readTreeImage(nodeFileAccess, path.join(root, 'locked', 'secret.txt'))).rejects.toMatchObject({ code: 'FILE_UNREADABLE' })
  })
})

describe('readImage:给查看器读图片', () => {
  it('按文件头认图片答 base64;不是图片 NOT_AN_IMAGE;超过 32MB 不读直接 TOO_LARGE', async () => {
    await write('pic.dat', PNG)
    await write('note.svg', '<svg/>')
    const stat = await fs.stat(path.join(root, 'pic.dat'))
    expect(await readTreeImage(nodeFileAccess, path.join(root, 'pic.dat'))).toEqual({ path: path.join(root, 'pic.dat'), mime: 'image/png', bytes: PNG.length, modifiedMs: stat.mtimeMs, data: PNG.toString('base64') })
    await expect(readTreeImage(nodeFileAccess, path.join(root, 'note.svg'))).rejects.toMatchObject({ code: 'NOT_AN_IMAGE' })
    const huge = path.join(root, 'huge.png')
    await fs.writeFile(huge, PNG)
    await fs.truncate(huge, WORKSPACE_IMAGE_MAX_BYTES + 1)
    const opened: string[] = []
    const recording = { ...nodeFileAccess, readHead: async (file: string, limit: number) => { opened.push(file); return nodeFileAccess.readHead(file, limit) } }
    await expect(readTreeImage(recording, huge)).rejects.toMatchObject({ code: 'TOO_LARGE' })
    expect(opened).toEqual([])
    await expect(readTreeImage(nodeFileAccess, path.join(root, 'nope.png'))).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
  })
})

describe('stat:看一条路径是什么', () => {
  it('文件、目录各答种类、字节数与修改时间;符号链接跟着链接答它指着的那个;路径按字面归一', async () => {
    await write('a.txt', 'hello')
    await write('dir/in.txt')
    await fs.symlink(path.join(root, 'dir'), path.join(root, 'to-dir'))
    const file = await fs.stat(path.join(root, 'a.txt'))
    const dir = await fs.stat(path.join(root, 'dir'))
    expect(await statPath(nodeFileAccess, path.join(root, 'a.txt'))).toEqual({ path: path.join(root, 'a.txt'), kind: 'file', bytes: 5, modifiedMs: file.mtimeMs })
    expect(await statPath(nodeFileAccess, `${path.join(root, 'dir')}/`)).toEqual({ path: path.join(root, 'dir'), kind: 'directory', bytes: dir.size, modifiedMs: dir.mtimeMs })
    expect(await statPath(nodeFileAccess, path.join(root, 'to-dir'))).toMatchObject({ path: path.join(root, 'to-dir'), kind: 'directory' })
  })

  it('不在(链接断了也算)答 PATH_NOT_FOUND;不是绝对路径答 PATH_NOT_ABSOLUTE', async () => {
    await fs.symlink(path.join(root, 'gone'), path.join(root, 'broken'))
    await expect(statPath(nodeFileAccess, path.join(root, 'gone'))).rejects.toMatchObject({ code: 'PATH_NOT_FOUND' })
    await expect(statPath(nodeFileAccess, path.join(root, 'broken'))).rejects.toMatchObject({ code: 'PATH_NOT_FOUND' })
    await expect(statPath(nodeFileAccess, 'a.txt')).rejects.toMatchObject({ code: 'PATH_NOT_ABSOLUTE' })
  })
})

describe('rename:同目录改名', () => {
  it('文件与目录都能改,答新路径;和原来一样的名字什么都不做照样答', async () => {
    await write('old.txt', 'content')
    await write('folder/in.txt')
    expect(await renameInPlace(nodeFileAccess, path.join(root, 'old.txt'), 'new.txt', NOTHING_SENSITIVE)).toEqual({ path: path.join(root, 'new.txt') })
    expect(await fs.readFile(path.join(root, 'new.txt'), 'utf8')).toBe('content')
    await expect(fs.stat(path.join(root, 'old.txt'))).rejects.toThrow()
    expect(await renameInPlace(nodeFileAccess, path.join(root, 'folder'), 'renamed folder', NOTHING_SENSITIVE)).toEqual({ path: path.join(root, 'renamed folder') })
    expect(await fs.readFile(path.join(root, 'renamed folder', 'in.txt'), 'utf8')).toBe('')
    expect(await renameInPlace(nodeFileAccess, path.join(root, 'new.txt'), 'new.txt', NOTHING_SENSITIVE)).toEqual({ path: path.join(root, 'new.txt') })
    expect(await fs.readFile(path.join(root, 'new.txt'), 'utf8')).toBe('content')
  })

  it('目标已存在答 TARGET_EXISTS,两边都原样不动;符号链接改的是链接本身', async () => {
    await write('a.txt', 'A')
    await write('b.txt', 'B')
    await expect(renameInPlace(nodeFileAccess, path.join(root, 'a.txt'), 'b.txt', NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'TARGET_EXISTS' })
    expect([await fs.readFile(path.join(root, 'a.txt'), 'utf8'), await fs.readFile(path.join(root, 'b.txt'), 'utf8')]).toEqual(['A', 'B'])
    await fs.symlink('a.txt', path.join(root, 'link'))
    await renameInPlace(nodeFileAccess, path.join(root, 'link'), 'link2', NOTHING_SENSITIVE)
    expect([await fs.readlink(path.join(root, 'link2')), await fs.readFile(path.join(root, 'a.txt'), 'utf8')]).toEqual(['a.txt', 'A'])
  })

  it('不分大小写的盘上只改大小写放行(同一个文件,不算目标已存在)', async () => {
    await write('readme.md', 'r')
    const caseInsensitive = await fs.stat(path.join(root, 'README.md')).then(() => true, () => false)
    if (caseInsensitive) {
      expect(await renameInPlace(nodeFileAccess, path.join(root, 'readme.md'), 'README.md', NOTHING_SENSITIVE)).toEqual({ path: path.join(root, 'README.md') })
      expect(await fs.readdir(root)).toEqual(['README.md'])
    } else {
      await write('README.md', 'R')
      await expect(renameInPlace(nodeFileAccess, path.join(root, 'readme.md'), 'README.md', NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'TARGET_EXISTS' })
    }
  })

  it('名字不合法 INVALID_NAME;源不在 PATH_NOT_FOUND;不是绝对路径 PATH_NOT_ABSOLUTE', async () => {
    await write('a.txt')
    for (const name of ['', '.', '..', 'x/y', 'nul\0char']) {
      await expect(renameInPlace(nodeFileAccess, path.join(root, 'a.txt'), name, NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'INVALID_NAME' })
    }
    await expect(renameInPlace(nodeFileAccess, path.join(root, 'gone.txt'), 'b.txt', NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'PATH_NOT_FOUND' })
    await expect(renameInPlace(nodeFileAccess, path.join(root, 'gone', 'x.txt'), 'b.txt', NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'PATH_NOT_FOUND' })
    await expect(renameInPlace(nodeFileAccess, 'a.txt', 'b.txt', NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'PATH_NOT_ABSOLUTE' })
    expect(await fs.readdir(root)).toEqual(['a.txt'])
  })

  it('源或目标在敏感区里答 PATH_SENSITIVE,什么都不动:敏感区里的文件、敏感目录本身、指进敏感区的链接、改成敏感区的名字', async () => {
    await write('keys/id_rsa', 'PRIVATE')
    await write('plain.txt', 'p')
    await fs.symlink(path.join(root, 'keys', 'id_rsa'), path.join(root, 'to-key'))
    const keys = path.join(root, 'keys')
    const sensitive = (real: string): boolean => insideOf(keys)(real) || real.startsWith(path.join(root, '.onething'))
    const attempts: Array<[string, string]> = [['keys/id_rsa', 'id_rsa.bak'], ['keys', 'keys2'], ['to-key', 'to-key2'], ['plain.txt', '.onething-next']]
    for (const [from, name] of attempts) {
      await expect(renameInPlace(nodeFileAccess, path.join(root, from), name, sensitive)).rejects.toMatchObject({ code: 'PATH_SENSITIVE' })
    }
    expect((await fs.readdir(root)).sort()).toEqual(['keys', 'plain.txt', 'to-key'])
    expect(await fs.readdir(keys)).toEqual(['id_rsa'])
  })

  it.skipIf(RUNNING_AS_ROOT)('系统不让改(目录只读)答 RENAME_FAILED,带系统的原话', async () => {
    await write('locked/a.txt')
    await fs.chmod(path.join(root, 'locked'), 0o555)
    await expect(renameInPlace(nodeFileAccess, path.join(root, 'locked', 'a.txt'), 'b.txt', NOTHING_SENSITIVE)).rejects.toMatchObject({ code: 'RENAME_FAILED', message: expect.stringContaining('EACCES') })
  })
})
