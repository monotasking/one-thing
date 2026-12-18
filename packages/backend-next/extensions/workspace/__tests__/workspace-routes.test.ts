import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { WORKSPACE_DIR_WATCH_SETTLE_MS, WORKSPACE_FILES_TTL_MS, WORKSPACE_IMAGE_MAX_BYTES, WORKSPACE_TEXT_MAX_BYTES, workspaceContract } from '@onething/contract/workspace'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { pinyinExtension } from '../../pinyin/pinyin-extension.js'
import { workspaceExtension } from '../workspace-extension.js'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const JPEG = Buffer.from('ffd8ffe000104a464946', 'hex')
const GIF = Buffer.from('474946383961010001', 'hex')
const WEBP = Buffer.concat([Buffer.from('52494646', 'hex'), Buffer.from([0, 0, 0, 0]), Buffer.from('57454250', 'hex')])

let world: World
let outside: string
beforeEach(async () => {
  world = await buildWorld({ http: true, extensions: [workspaceExtension, pinyinExtension] })
  outside = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-workspace-outside-'))
})
afterEach(async () => {
  await world.dispose()
  await fs.rm(outside, { recursive: true, force: true })
})

const workspace = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(workspaceContract)

async function write(file: string, content: string | Buffer): Promise<void> {
  await fs.mkdir(path.dirname(path.join(world.workdir, file)), { recursive: true })
  await fs.writeFile(path.join(world.workdir, file), content)
}

describe('workspace.files', () => {
  it('列工作目录的文件(跳过 .gitignore 写的),拼音首字母挑出中文文件名、带命中位置;chat 会话答 NO_WORKDIR,没有的会话答 SESSION_NOT_FOUND', async () => {
    await write('.gitignore', 'dist/\n')
    await write('dist/out.js', '')
    await write('docs/文件管理.md', '')
    await write('src/main.ts', '')
    const session = await world.sessions.create({ workdir: world.workdir })
    expect(await workspace().queries.files({ sessionId: session.id })).toMatchObject({ items: [{ path: '.gitignore' }, { path: 'docs/文件管理.md' }, { path: 'src/main.ts' }], files: 3, truncated: false })
    expect((await workspace().queries.files({ sessionId: session.id, query: 'wjgl' })).items).toEqual([{ path: 'docs/文件管理.md', match: { tier: 'initial', ranges: [{ start: 5, end: 9 }] } }])
    const chat = await world.sessions.create({})
    await expect(workspace().queries.files({ sessionId: chat.id })).rejects.toMatchObject({ code: 'NO_WORKDIR' })
    await expect(workspace().queries.files({ sessionId: 'nope' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })

  it('limit 缺省 50、上限 200', async () => {
    for (let index = 0; index < 260; index++) await write(`f/${String(index).padStart(3, '0')}.txt`, '')
    const session = await world.sessions.create({ workdir: world.workdir })
    expect((await workspace().queries.files({ sessionId: session.id })).items).toHaveLength(50)
    expect((await workspace().queries.files({ sessionId: session.id, limit: 1000 })).items).toHaveLength(200)
    expect((await workspace().queries.files({ sessionId: session.id, query: 'f', limit: 3 })).items.map((item) => item.path)).toEqual(['f/000.txt', 'f/001.txt', 'f/002.txt'])
  })

  it('线程用项目的工作目录;换了工作目录就列新目录', async () => {
    await write('in-project.ts', '')
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    expect((await workspace().queries.files({ sessionId: thread.id })).items).toEqual([{ path: 'in-project.ts' }])
    await fs.writeFile(path.join(outside, 'elsewhere.ts'), '')
    const coding = await world.sessions.create({ workdir: world.workdir })
    expect((await workspace().queries.files({ sessionId: coding.id })).items).toEqual([{ path: 'in-project.ts' }])
    await world.sessions.configure(coding.id, { set: { workdir: outside } })
    expect((await workspace().queries.files({ sessionId: coding.id })).items).toEqual([{ path: 'elsewhere.ts' }])
  })

  it('文件表 5 秒内复用;这个工作目录上一轮结束就作废;refresh 当场重扫', async () => {
    await write('a.ts', '')
    const session = await world.sessions.create({ workdir: world.workdir })
    const paths = async (refresh?: boolean) => (await workspace().queries.files({ sessionId: session.id, ...(refresh === undefined ? {} : { refresh }) })).items.map((item) => item.path)
    expect(await paths()).toEqual(['a.ts'])
    await write('b.ts', '')
    expect(await paths()).toEqual(['a.ts'])
    world.clock.advance(WORKSPACE_FILES_TTL_MS)
    expect(await paths()).toEqual(['a.ts', 'b.ts'])
    await write('c.ts', '')
    expect(await paths()).toEqual(['a.ts', 'b.ts'])
    await session.send({ text: '随便聊一句' })
    await session.idle()
    await world.host.settled()
    expect(await paths()).toEqual(['a.ts', 'b.ts', 'c.ts'])
    await write('d.ts', '')
    expect(await paths(true)).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.ts'])
  })
})

describe('敏感区(U53)', () => {
  it('家目录当工作目录:挑「id」挑不出 ~/.ssh/id_rsa 这类,敏感区的文件都不列;按完整路径照样读得到;工作目录就是 ~/.ssh 时一个都不列', async () => {
    await world.dispose()
    const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-fake-home-')))
    vi.stubEnv('HOME', home)
    try {
      world = await buildWorld({ http: true, extensions: [workspaceExtension, pinyinExtension] })
      const files: Record<string, string> = {
        '.ssh/id_rsa': 'PRIVATE KEY', '.ssh/id_ed25519.pub': 'pub', '.ssh/config': 'Host *', '.aws/credentials': '[default]', '.netrc': 'machine x',
        '.kube/config': 'k', '.git-credentials': 'https://u:p@x', '.onething-next/settings.json': '{}', 'projects/id-card.md': '# id', 'notes/idea.txt': 'i',
      }
      for (const [file, content] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(home, file)), { recursive: true })
        await fs.writeFile(path.join(home, file), content)
      }
      const session = await world.sessions.create({ workdir: home })
      const listed = await workspace().queries.files({ sessionId: session.id, limit: 200 })
      expect([listed.items.map((item) => item.path), listed.sensitiveWorkdir]).toEqual([['notes/idea.txt', 'projects/id-card.md'], false])
      expect((await workspace().queries.files({ sessionId: session.id, query: 'id' })).items.map((item) => item.path)).toEqual(['notes/idea.txt', 'projects/id-card.md'])
      expect((await workspace().queries.files({ sessionId: session.id, query: 'aws' })).items).toEqual([])
      expect(await workspace().queries.read({ sessionId: session.id, path: '.ssh/id_rsa' })).toMatchObject({ path: '.ssh/id_rsa', text: 'PRIVATE KEY' })
      expect(await workspace().queries.read({ sessionId: session.id, path: path.join(home, '.aws', 'credentials') })).toMatchObject({ text: '[default]' })
      const inSsh = await world.sessions.create({ workdir: path.join(home, '.ssh') })
      expect(await workspace().queries.files({ sessionId: inSsh.id })).toMatchObject({ items: [], files: 0, sensitiveWorkdir: true })
      expect(await workspace().queries.read({ sessionId: inSsh.id, path: 'config' })).toMatchObject({ text: 'Host *' })
    } finally {
      await fs.rm(home, { recursive: true, force: true })
      vi.unstubAllEnvs()
    }
  })
})

describe('workspace.read 与 workspace.image', () => {
  it('读文本:相对路径或工作目录里的绝对路径都行;超过 256KB 只给前面、truncated;二进制答 NOT_TEXT;目录答 NOT_A_FILE;没有答 FILE_NOT_FOUND', async () => {
    await write('src/a.ts', 'export const a = 1\n')
    await write('big.txt', `${'中'.repeat(WORKSPACE_TEXT_MAX_BYTES / 3)}尾巴`)
    await write('bin.dat', Buffer.from([1, 2, 0, 3]))
    await write('pic.png', PNG)
    const session = await world.sessions.create({ workdir: world.workdir })
    const read = (file: string) => workspace().queries.read({ sessionId: session.id, path: file })
    expect(await read('src/a.ts')).toEqual({ path: 'src/a.ts', bytes: 19, text: 'export const a = 1\n', truncated: false })
    expect(await read(path.join(world.workdir, 'src', 'a.ts'))).toMatchObject({ path: 'src/a.ts' })
    const big = await read('big.txt')
    expect([big.truncated, big.bytes, big.text.endsWith('中'), big.text.includes('�')]).toEqual([true, WORKSPACE_TEXT_MAX_BYTES - 1 + 6, true, false])
    await expect(read('bin.dat')).rejects.toMatchObject({ code: 'NOT_TEXT' })
    await expect(read('pic.png')).rejects.toMatchObject({ code: 'NOT_TEXT' })
    await expect(read('src')).rejects.toMatchObject({ code: 'NOT_A_FILE' })
    await expect(read('missing.ts')).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
  })

  it('只认工作目录里的:../ 出去、绝对路径在外面、符号链接逃到外面都答 OUTSIDE_WORKDIR;链到工作目录里的照读', async () => {
    await fs.writeFile(path.join(outside, 'secret.txt'), 'secret')
    await write('real.txt', 'real')
    await fs.symlink(path.join(outside, 'secret.txt'), path.join(world.workdir, 'escape.txt'))
    await fs.symlink(outside, path.join(world.workdir, 'escape-dir'))
    await fs.symlink(path.join(world.workdir, 'real.txt'), path.join(world.workdir, 'alias.txt'))
    const session = await world.sessions.create({ workdir: world.workdir })
    const read = (file: string) => workspace().queries.read({ sessionId: session.id, path: file })
    for (const file of ['../secret.txt', path.join(outside, 'secret.txt'), 'escape.txt', 'escape-dir/secret.txt', 'a/../../x.txt']) {
      await expect(read(file)).rejects.toMatchObject({ code: 'OUTSIDE_WORKDIR' })
    }
    expect(await read('alias.txt')).toMatchObject({ path: 'alias.txt', text: 'real' })
    await expect(workspace().queries.image({ sessionId: session.id, path: 'escape.txt' })).rejects.toMatchObject({ code: 'OUTSIDE_WORKDIR' })
  })

  it('读图片:按文件头认 png / jpeg / gif / webp(扩展名不算数);别的答 NOT_AN_IMAGE;超过 32MB 答 TOO_LARGE', async () => {
    await write('a.png', PNG)
    await write('b.bin', JPEG)
    await write('c.gif', GIF)
    await write('d.webp', WEBP)
    await write('fake.png', 'not an image')
    await write('huge.png', PNG)
    await fs.truncate(path.join(world.workdir, 'huge.png'), WORKSPACE_IMAGE_MAX_BYTES + 1)
    const session = await world.sessions.create({ workdir: world.workdir })
    const image = (file: string) => workspace().queries.image({ sessionId: session.id, path: file })
    expect(await image('a.png')).toEqual({ path: 'a.png', mime: 'image/png', bytes: PNG.length, data: PNG.toString('base64') })
    expect((await image('b.bin')).mime).toBe('image/jpeg')
    expect((await image('c.gif')).mime).toBe('image/gif')
    expect((await image('d.webp')).mime).toBe('image/webp')
    await expect(image('fake.png')).rejects.toMatchObject({ code: 'NOT_AN_IMAGE' })
    await expect(image('huge.png')).rejects.toMatchObject({ code: 'TOO_LARGE' })
  })
})

describe('workspace.attachment', () => {
  it('按附件记录里的路径读:工作目录外的、存进会话 files/ 的都行,chat 会话也行;内容变了照读当下的;变得超过 32MB 答 TOO_LARGE;文件没了答 ATTACHMENT_FILE_GONE', async () => {
    await fs.writeFile(path.join(outside, 'notes.md'), '# 笔记')
    const chat = await world.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    const sent = await chat.send({ text: '看看', attachments: [{ path: path.join(outside, 'notes.md') }, { name: 'shot.png', mime: 'image/png', data: PNG.toString('base64') }] })
    await chat.idle()
    const preview = (index: number) => workspace().queries.attachment({ sessionId: chat.id, messageId: sent.messageId, index })
    expect(await preview(0)).toEqual({ name: 'notes.md', mime: 'text/markdown', bytes: 8, kind: 'text', text: '# 笔记', data: null, truncated: false })
    expect(await preview(1)).toEqual({ name: 'shot.png', mime: 'image/png', bytes: PNG.length, kind: 'image', text: null, data: PNG.toString('base64'), truncated: false })
    const stored = chat.fold().messages.find((message) => message.role === 'user')
    if (stored?.role !== 'user') throw new Error('没有用户消息')
    await fs.truncate(stored.attachments[1].path, WORKSPACE_IMAGE_MAX_BYTES + 1)
    await expect(preview(1)).rejects.toMatchObject({ code: 'TOO_LARGE' })
    await fs.writeFile(path.join(outside, 'notes.md'), '# 改过')
    expect(await preview(0)).toMatchObject({ text: '# 改过' })
    await fs.rm(path.join(outside, 'notes.md'))
    await expect(preview(0)).rejects.toMatchObject({ code: 'ATTACHMENT_FILE_GONE' })
    await expect(preview(2)).rejects.toMatchObject({ code: 'ATTACHMENT_NOT_FOUND' })
    await expect(workspace().queries.attachment({ sessionId: chat.id, messageId: 'nope', index: 0 })).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' })
    const reply = chat.fold().messages.find((message) => message.role === 'assistant')!
    await expect(workspace().queries.attachment({ sessionId: chat.id, messageId: reply.id, index: 0 })).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' })
  })
})

describe('文件树:listDir / readFile / readImage / rename / watchDir(按绝对路径,不要会话)', () => {
  it('家目录里列一层:敏感区(~/.ssh、~/.aws、~/.netrc、~/.onething* 这类)不列,~/.ssh 本身答 DIR_SENSITIVE;按完整路径照样读得到;改名的源或目标在敏感区里答 PATH_SENSITIVE', async () => {
    await world.dispose()
    const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-fake-home-')))
    vi.stubEnv('HOME', home)
    try {
      world = await buildWorld({ http: true, extensions: [workspaceExtension, pinyinExtension] })
      const files: Record<string, string> = { '.ssh/id_rsa': 'PRIVATE KEY', '.aws/credentials': '[default]', '.netrc': 'machine x', '.onething-next/settings.json': '{}', '.zshrc': 'export X=1', 'notes/idea.txt': 'i' }
      for (const [file, content] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(home, file)), { recursive: true })
        await fs.writeFile(path.join(home, file), content)
      }
      expect((await workspace().queries.listDir({ path: home })).entries.map((entry) => entry.name)).toEqual(['notes', '.zshrc'])
      await expect(workspace().queries.listDir({ path: path.join(home, '.ssh') })).rejects.toMatchObject({ code: 'DIR_SENSITIVE' })
      await expect(workspace().commands.watchDir({ path: path.join(home, '.aws') })).rejects.toMatchObject({ code: 'DIR_SENSITIVE' })
      expect(await workspace().queries.readFile({ path: path.join(home, '.ssh', 'id_rsa') })).toMatchObject({ text: 'PRIVATE KEY', binary: false, truncated: false })
      await expect(workspace().commands.rename({ path: path.join(home, '.ssh', 'id_rsa'), name: 'key' })).rejects.toMatchObject({ code: 'PATH_SENSITIVE' })
      await expect(workspace().commands.rename({ path: path.join(home, 'notes'), name: '.onething-stash' })).rejects.toMatchObject({ code: 'PATH_SENSITIVE' })
      await expect(workspace().commands.rename({ path: path.join(home, '.zshrc'), name: '.netrc' })).rejects.toMatchObject({ code: 'PATH_SENSITIVE' })
      expect([await fs.readFile(path.join(home, '.zshrc'), 'utf8'), (await fs.readdir(path.join(home, 'notes')))]).toEqual(['export X=1', ['idea.txt']])
    } finally {
      await fs.rm(home, { recursive: true, force: true })
      vi.unstubAllEnvs()
    }
  })

  it('任意绝对路径都能列、能读(不只会话工作目录);相对路径答 PATH_NOT_ABSOLUTE', async () => {
    await fs.mkdir(path.join(outside, 'sub'))
    await fs.writeFile(path.join(outside, 'readme.md'), '# hi')
    await fs.writeFile(path.join(outside, 'pic.bin'), PNG)
    const real = await fs.realpath(outside)
    expect((await workspace().queries.listDir({ path: real })).entries.map((entry) => [entry.name, entry.kind])).toEqual([['sub', 'directory'], ['pic.bin', 'file'], ['readme.md', 'file']])
    expect(await workspace().queries.readFile({ path: path.join(real, 'readme.md'), maxBytes: 2 })).toMatchObject({ bytes: 4, text: '# ', truncated: true })
    expect(await workspace().queries.readFile({ path: path.join(real, 'pic.bin') })).toMatchObject({ binary: true, text: null })
    expect(await workspace().queries.readImage({ path: path.join(real, 'pic.bin') })).toMatchObject({ mime: 'image/png', data: PNG.toString('base64') })
    await expect(workspace().queries.listDir({ path: 'relative' })).rejects.toMatchObject({ code: 'PATH_NOT_ABSOLUTE' })
    await expect(workspace().queries.readFile({ path: 'readme.md' })).rejects.toMatchObject({ code: 'PATH_NOT_ABSOLUTE' })
  })

  it('媒体流:按绝对路径流出 mp4,带 content-type 与长度;不存在 404、相对路径 400', async () => {
    const clip = Buffer.from('00000018667479706d703432', 'hex')
    await fs.writeFile(path.join(outside, 'clip.mp4'), clip)
    const target = path.join(await fs.realpath(outside), 'clip.mp4')
    const get = (query: string) => fetch(`${world.address!.baseUrl}/api/workspace/media?${query}`, { headers: { authorization: `Bearer ${world.address!.token}` } })
    const ok = await get(`path=${encodeURIComponent(target)}`)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('video/mp4')
    expect(ok.headers.get('content-length')).toBe(String(clip.length))
    expect(Buffer.from(await ok.arrayBuffer())).toEqual(clip)
    expect((await get(`path=${encodeURIComponent(path.join(outside, 'nope.mp4'))}`)).status).toBe(404)
    expect((await get('path=relative.mp4')).status).toBe(400)
  })

  it('改名:成功答新路径,那个工作目录的文件表(@文件挑选的缓存)当场作废;目标已存在答 TARGET_EXISTS', async () => {
    await write('a.ts', 'a')
    await write('b.ts', 'b')
    const session = await world.sessions.create({ workdir: world.workdir })
    const paths = async () => (await workspace().queries.files({ sessionId: session.id })).items.map((item) => item.path)
    expect(await paths()).toEqual(['a.ts', 'b.ts'])
    expect(await workspace().commands.rename({ path: path.join(world.workdir, 'a.ts'), name: 'c.ts' })).toEqual({ path: path.join(world.workdir, 'c.ts') })
    expect(await paths()).toEqual(['b.ts', 'c.ts'])
    await expect(workspace().commands.rename({ path: path.join(world.workdir, 'c.ts'), name: 'b.ts' })).rejects.toMatchObject({ code: 'TARGET_EXISTS' })
    await expect(workspace().commands.rename({ path: path.join(world.workdir, 'c.ts'), name: '../x.ts' })).rejects.toMatchObject({ code: 'INVALID_NAME' })
  })

  it('stat 按绝对路径答种类、字节数与修改时间,敏感区里的也答;home 答跑后端的那个用户的家目录', async () => {
    await world.dispose()
    const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-fake-home-')))
    vi.stubEnv('HOME', home)
    try {
      world = await buildWorld({ http: true, extensions: [workspaceExtension, pinyinExtension] })
      await fs.mkdir(path.join(home, '.ssh'))
      await fs.writeFile(path.join(home, '.ssh', 'id_rsa'), 'KEY')
      expect(await workspace().queries.home({})).toEqual({ path: home })
      expect(await workspace().queries.stat({ path: path.join(home, '.ssh', 'id_rsa') })).toMatchObject({ kind: 'file', bytes: 3 })
      expect(await workspace().queries.stat({ path: path.join(home, '.ssh') })).toMatchObject({ kind: 'directory' })
      await expect(workspace().queries.stat({ path: path.join(home, 'nope') })).rejects.toMatchObject({ code: 'PATH_NOT_FOUND' })
      await expect(workspace().queries.stat({ path: '~/x' })).rejects.toMatchObject({ code: 'PATH_NOT_ABSOLUTE' })
    } finally {
      await fs.rm(home, { recursive: true, force: true })
      vi.unstubAllEnvs()
    }
  })

  it('watchDir:真目录里新建一个文件,发 workspace.dirChanged { path };退订之后再改不发', async () => {
    const dir = await fs.realpath(world.workdir)
    const signals: unknown[] = []
    world.signals.on('workspace.dirChanged', (payload) => { signals.push(payload) })
    const settled = async (until: () => boolean, attempts = 200): Promise<void> => {
      for (let attempt = 0; attempt < attempts && !until(); attempt++) {
        world.clock.advance(WORKSPACE_DIR_WATCH_SETTLE_MS)
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
    }
    const { watchId, path: watched } = await workspace().commands.watchDir({ path: dir })
    expect(watched).toBe(dir)
    await write('new-file.txt', 'n')
    await settled(() => signals.length > 0)
    expect(signals).toEqual([{ path: dir }])
    expect(await workspace().commands.unwatchDir({ watchId })).toEqual({ removed: true })
    await write('after-unwatch.txt', 'x')
    await settled(() => false, 15)
    expect(signals).toEqual([{ path: dir }])
    expect(await workspace().commands.unwatchDir({ watchId })).toEqual({ removed: false })
  })
})
