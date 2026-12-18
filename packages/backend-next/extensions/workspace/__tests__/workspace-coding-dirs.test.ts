import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { workspaceContract, type WorkspaceCodingDir } from '@onething/contract/workspace'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { workspaceExtension } from '../workspace-extension.js'

let world: World
let parent: string
beforeEach(async () => {
  world = await buildWorld({ http: true, extensions: [workspaceExtension] })
  parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-coding-dirs-')))
})
afterEach(async () => {
  await world.dispose()
  await fs.rm(parent, { recursive: true, force: true })
})

const workspace = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(workspaceContract)
const made = async (name: string): Promise<string> => {
  const dir = path.join(parent, name)
  await fs.mkdir(dir, { recursive: true })
  return dir
}
const shown = (items: readonly WorkspaceCodingDir[]): Array<[string, number, boolean]> => items.map((item) => [path.basename(item.path), item.sessions, item.addedAt !== null])
const listed = async (spaceId?: string): Promise<Array<[string, number, boolean]>> => shown((await workspace().queries.codingDirs(spaceId === undefined ? {} : { spaceId })).items)

describe('编程模式的目录清单(workspace.codingDirs / addCodingDir / removeCodingDir)', () => {
  it('手动加一个没有会话的目录:清单里有它(addedAt 是加的时刻、sessions 0);同一个目录加两次(带不带结尾的 /、中间的 ..)只算一次、addedAt 不变;按空间分,别的空间看不到;spaceId 不给是缺省空间', async () => {
    const alpha = await made('alpha')
    world.clock.advance(1_000)
    const added = await workspace().commands.addCodingDir({ path: alpha })
    expect(added.items).toEqual([{ path: alpha, addedAt: world.clock.now(), sessions: 0, activeAt: world.clock.now() }])
    const at = world.clock.now()
    world.clock.advance(1_000)
    expect((await workspace().commands.addCodingDir({ spaceId: 'default', path: `${alpha}/` })).items).toEqual([{ path: alpha, addedAt: at, sessions: 0, activeAt: at }])
    expect((await workspace().commands.addCodingDir({ path: path.join(alpha, '..', 'alpha') })).items).toHaveLength(1)
    expect(await listed()).toEqual([['alpha', 0, true]])

    await world.spaces.create({ id: 'work', name: '工作' })
    expect(await listed('work')).toEqual([])
    await workspace().commands.addCodingDir({ spaceId: 'work', path: await made('beta') })
    expect(await listed('work')).toEqual([['beta', 0, true]])
    expect(await listed('default')).toEqual([['alpha', 0, true]])
  })

  it('有会话的目录不用加也在清单里:coding 与 project 会话的工作目录算,线程、chat、归档了的、删了的、别的空间的不算;sessions 是个数;activeAt 取会话最近更新与加入清单的时刻里大的,新的在前', async () => {
    const [alpha, beta, gamma, delta] = await Promise.all(['alpha', 'beta', 'gamma', 'delta'].map(made))
    world.clock.advance(1_000)
    await world.sessions.create({ workdir: alpha })
    world.clock.advance(1_000)
    const project = await world.sessions.create({ kind: 'project', workdir: beta })
    await world.sessions.create({ parentSessionId: project.id })
    await world.sessions.create({})
    const archived = await world.sessions.create({ workdir: gamma })
    await archived.archive(true)
    const deleted = await world.sessions.create({ workdir: delta })
    await world.sessions.delete(deleted.id)
    await world.spaces.create({ id: 'work', name: '工作' })
    await world.sessions.create({ workdir: delta, spaceId: 'work' })
    world.clock.advance(1_000)
    await workspace().commands.addCodingDir({ path: gamma })
    expect(await listed()).toEqual([['gamma', 0, true], ['beta', 1, false], ['alpha', 1, false]])

    world.clock.advance(1_000)
    await world.sessions.create({ workdir: `${alpha}/` })
    const items = (await workspace().queries.codingDirs({})).items
    expect(shown(items)).toEqual([['alpha', 2, false], ['gamma', 0, true], ['beta', 1, false]])
    expect(items[0]).toEqual({ path: alpha, addedAt: null, sessions: 2, activeAt: world.clock.now() })
    expect(await listed('work')).toEqual([['delta', 1, false]])
  })

  it('移除:手动加的、没有会话的直接没了;只因为有会话才出现的记成隐藏,之后照旧不出现,会话一个不删;在这个目录里新建会话(或把别的会话换到这个目录)就取消隐藏;手动加回来也取消隐藏', async () => {
    const [alpha, beta, gamma] = await Promise.all(['alpha', 'beta', 'gamma'].map(made))
    await workspace().commands.addCodingDir({ path: beta })
    expect(shown((await workspace().commands.removeCodingDir({ path: beta })).items)).toEqual([])
    expect(await listed()).toEqual([])

    const first = await world.sessions.create({ workdir: alpha })
    expect(await listed()).toEqual([['alpha', 1, false]])
    expect((await workspace().commands.removeCodingDir({ path: `${alpha}/` })).items).toEqual([])
    expect(await listed()).toEqual([])
    expect((await world.sessions.list({})).map((row) => row.meta.id)).toContain(first.id)

    world.clock.advance(1_000)
    await world.sessions.create({ workdir: alpha })
    expect(await listed()).toEqual([['alpha', 2, false]])

    await workspace().commands.removeCodingDir({ path: alpha })
    expect(await listed()).toEqual([])
    expect(shown((await workspace().commands.addCodingDir({ path: alpha })).items)).toEqual([['alpha', 2, true]])
    expect(shown((await workspace().commands.removeCodingDir({ path: alpha })).items)).toEqual([])
    expect(await listed()).toEqual([])

    const elsewhere = await world.sessions.create({ workdir: gamma })
    expect(await listed()).toEqual([['gamma', 1, false]])
    await world.sessions.configure(elsewhere.id, { set: { workdir: alpha } })
    expect(await listed()).toEqual([['alpha', 3, false]])
    const before = (await workspace().queries.codingDirs({})).items
    expect((await workspace().commands.removeCodingDir({ path: path.join(parent, 'never-there') })).items).toEqual(before)
  })

  it('加的必须是存在的绝对路径:相对路径 DIR_NOT_ABSOLUTE,不在的或不是目录的 DIR_NOT_FOUND;落在权限表敏感区里的(~/.ssh 这类、链接指进去的、本后端的 store)DIR_SENSITIVE;都不落盘;移除也要绝对路径', async () => {
    await world.dispose()
    const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-fake-home-')))
    vi.stubEnv('HOME', home)
    try {
      world = await buildWorld({ http: true, extensions: [workspaceExtension] })
      await fs.mkdir(path.join(home, '.ssh', 'keys'), { recursive: true })
      await fs.writeFile(path.join(parent, 'plain.txt'), 'x')
      await fs.symlink(path.join(home, '.ssh'), path.join(parent, 'to-ssh'))
      const refused = async (dir: string): Promise<string> => {
        try {
          await workspace().commands.addCodingDir({ path: dir })
        } catch (err) {
          return (err as { code: string }).code
        }
        return 'accepted'
      }
      expect(await refused('relative/dir')).toBe('DIR_NOT_ABSOLUTE')
      expect(await refused('~/code')).toBe('DIR_NOT_ABSOLUTE')
      expect(await refused(path.join(parent, 'missing'))).toBe('DIR_NOT_FOUND')
      expect(await refused(path.join(parent, 'plain.txt'))).toBe('DIR_NOT_FOUND')
      expect(await refused(path.join(home, '.ssh'))).toBe('DIR_SENSITIVE')
      expect(await refused(path.join(home, '.ssh', 'keys'))).toBe('DIR_SENSITIVE')
      expect(await refused(path.join(parent, 'to-ssh'))).toBe('DIR_SENSITIVE')
      expect(await refused(path.join(world.root, 'store'))).toBe('DIR_SENSITIVE')
      expect(await refused(home)).toBe('accepted')
      expect(await listed()).toEqual([[path.basename(home), 0, true]])
      await expect(workspace().commands.removeCodingDir({ path: 'relative/dir' })).rejects.toMatchObject({ code: 'DIR_NOT_ABSOLUTE' })
    } finally {
      await fs.rm(home, { recursive: true, force: true })
      vi.unstubAllEnvs()
    }
  })

  it('清单存在空间自己的扩展文件里(spaces/<id>/ext/workspace/truth/coding-dirs.json);没有的空间答 SPACE_NOT_FOUND;删空间清单跟着删,同一个 id 再建是空的', async () => {
    await world.spaces.create({ id: 'work', name: '工作' })
    const alpha = await made('alpha')
    await workspace().commands.addCodingDir({ spaceId: 'work', path: alpha })
    const file = path.join(world.root, 'store', 'spaces', 'work', 'ext', 'workspace', 'truth', 'coding-dirs.json')
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ added: [{ path: alpha, addedAt: world.clock.now() }], hidden: [] })
    await expect(workspace().queries.codingDirs({ spaceId: 'nowhere' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await expect(workspace().commands.addCodingDir({ spaceId: 'nowhere', path: alpha })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })

    await world.spaces.delete('work')
    await expect(fs.access(file)).rejects.toThrow()
    await expect(workspace().queries.codingDirs({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await world.spaces.create({ id: 'work', name: '又一个工作' })
    expect(await listed('work')).toEqual([])
  })
})
