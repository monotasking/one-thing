import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { Client, Transport } from '@onething/client-next/client-next'
import { settingsContract } from '@onething/contract/settings'
import { spacesContract } from '@onething/contract/spaces'
import { defineExtension } from '@onething/backend-next/extension'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

let world: World
afterEach(async () => { await world.dispose() })

const client = (): Client => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token }))
const settingsApi = () => client().of(settingsContract)
const spacesApi = () => client().of(spacesContract)
const spaceDir = (spaceId: string): string => path.join(world.root, 'store', 'spaces', spaceId)
const exists = (file: string): Promise<boolean> => fs.access(file).then(() => true, () => false)

const prefs = defineExtension({
  manifest: { id: 'prefs', name: '偏好', version: '0', description: '测试用:一节按空间的设置', settings: { version: 1, scope: 'space', schema: z.object({ library: z.string().default(''), depth: z.number().default(1) }) } },
  activate() {},
})

const looks = defineExtension({
  manifest: { id: 'looks', name: '外观', version: '0', description: '测试用:一节全局设置', settings: { version: 1, schema: z.object({ theme: z.string().default('暖纸') }) } },
  activate() {},
})

const library = async (spaceId?: string): Promise<unknown> => (await settingsApi().queries.get(spaceId === undefined ? { id: 'prefs' } : { id: 'prefs', spaceId })).value

describe('契约 settings 按空间', () => {
  it('list / get / patch 带 spaceId(不给是 default):按空间的节各空间一份,行上写 scope 与值是哪个空间的;全局节带了 spaceId 也是同一份;不在清单 SPACE_NOT_FOUND、正在删 SPACE_DELETING', async () => {
    world = await buildWorld({ http: true, extensions: [prefs, looks] })
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    const rows = (await settingsApi().queries.list({ spaceId: 'work' })).map((row) => [row.id, row.scope, row.spaceId])
    expect(rows).toEqual(expect.arrayContaining([['permissions', 'global', null], ['models', 'space', 'work'], ['prefs', 'space', 'work'], ['looks', 'global', null]]))
    expect((await settingsApi().queries.list({})).find((row) => row.id === 'prefs')).toMatchObject({ scope: 'space', spaceId: 'default' })

    expect(await settingsApi().commands.patch({ id: 'prefs', patch: { library: '工作库' }, spaceId: 'work' })).toMatchObject({ value: { library: '工作库', depth: 1 }, scope: 'space', spaceId: 'work' })
    await settingsApi().commands.patch({ id: 'prefs', patch: { depth: 2 } })
    expect([await library(), await library('default'), await library('work')]).toEqual([{ library: '', depth: 2 }, { library: '', depth: 2 }, { library: '工作库', depth: 1 }])
    expect(await settingsApi().commands.patch({ id: 'looks', patch: { theme: '暗' }, spaceId: 'work' })).toMatchObject({ scope: 'global', spaceId: null })
    expect((await settingsApi().queries.get({ id: 'looks' })).value).toEqual({ theme: '暗' })
    expect(JSON.parse(await fs.readFile(path.join(spaceDir('work'), 'settings.json'), 'utf8'))).toEqual({ prefs: { version: 1, value: { library: '工作库', depth: 1 } } })

    await expect(settingsApi().queries.get({ id: 'prefs', spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await expect(settingsApi().commands.patch({ id: 'looks', patch: {}, spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    let release = (): void => {}
    world.spaces.registerContent({ name: 'slow', remove: () => new Promise<void>((resolve) => { release = resolve }) })
    const deleting = spacesApi().commands.delete({ spaceId: 'work' })
    while (world.spaces.get('work')?.deleting !== true) await new Promise((resolve) => setTimeout(resolve, 1))
    await expect(settingsApi().queries.list({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
    await expect(settingsApi().commands.patch({ id: 'prefs', patch: { depth: 9 }, spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
    release()
    await deleting
  })

  it('建空间复制:按空间的节拷过去、全局节不进空间文件;之后改一边另一边不变;空白开始是缺省值;从缺省空间也能拷', async () => {
    world = await buildWorld({ http: true, extensions: [prefs, looks] })
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    await settingsApi().commands.patch({ id: 'prefs', patch: { library: '工作库' }, spaceId: 'work' })
    await settingsApi().commands.patch({ id: 'prefs', patch: { library: '家里库' } })
    await settingsApi().commands.patch({ id: 'looks', patch: { theme: '暗' } })
    await spacesApi().commands.create({ id: 'copy', name: '抄工作', copyFrom: 'work' })
    await spacesApi().commands.create({ id: 'home2', name: '抄缺省', copyFrom: 'default' })
    await spacesApi().commands.create({ id: 'blank', name: '空白' })
    expect([await library('copy'), await library('home2'), await library('blank')]).toEqual([{ library: '工作库', depth: 1 }, { library: '家里库', depth: 1 }, { library: '', depth: 1 }])
    expect(Object.keys(JSON.parse(await fs.readFile(path.join(spaceDir('home2'), 'settings.json'), 'utf8')))).toEqual(['prefs'])
    await settingsApi().commands.patch({ id: 'prefs', patch: { depth: 5 }, spaceId: 'work' })
    await settingsApi().commands.patch({ id: 'prefs', patch: { library: '新库' }, spaceId: 'copy' })
    expect([await library('work'), await library('copy')]).toEqual([{ library: '工作库', depth: 5 }, { library: '新库', depth: 1 }])
    expect((await settingsApi().queries.get({ id: 'looks', spaceId: 'copy' })).value).toEqual({ theme: '暗' })
  })

  it('复制到一半失败:SPACE_CREATE_FAILED,已拷的设置文件随 spaces/<id>/ 删掉、清单里没有;同一个 id 再建空白就是缺省值;上次崩在半路留下的目录重启时清掉', async () => {
    world = await buildWorld({ http: true, extensions: [prefs] })
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    await settingsApi().commands.patch({ id: 'prefs', patch: { library: '工作库' }, spaceId: 'work' })
    let failures = 1
    world.spaces.registerContent({
      name: 'flaky',
      copy: async () => {
        if (failures-- > 0) throw new Error('盘满了')
      },
      remove: async () => {},
    })
    await expect(spacesApi().commands.create({ id: 'copy', name: '抄', copyFrom: 'work' })).rejects.toMatchObject({ code: 'SPACE_CREATE_FAILED', details: { content: 'flaky', step: 'copy', reason: '盘满了' } })
    expect(await exists(spaceDir('copy'))).toBe(false)
    expect((await spacesApi().queries.list({})).map((space) => space.id)).toEqual(['default', 'work'])
    await expect(settingsApi().queries.get({ id: 'prefs', spaceId: 'copy' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await spacesApi().commands.create({ id: 'copy', name: '空白' })
    expect(await library('copy')).toEqual({ library: '', depth: 1 })

    await fs.mkdir(spaceDir('ghost'), { recursive: true })
    await fs.writeFile(path.join(spaceDir('ghost'), 'settings.json'), JSON.stringify({ prefs: { version: 1, value: { library: '残留' } } }))
    world = await world.reopen()
    expect(await exists(spaceDir('ghost'))).toBe(false)
    expect([await library('work'), await library('copy')]).toEqual([{ library: '工作库', depth: 1 }, { library: '', depth: 1 }])
  })

  it('删空间:设置在会话之后关掉,spaces/<id>/ 整个删掉(设置文件不在盘上了),这个空间的设置读写 SPACE_NOT_FOUND;别的空间与缺省空间不受影响', async () => {
    world = await buildWorld({ http: true, extensions: [prefs] })
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    await spacesApi().commands.create({ id: 'keep', name: '留着' })
    await settingsApi().commands.patch({ id: 'prefs', patch: { library: '工作库' }, spaceId: 'work' })
    await settingsApi().commands.patch({ id: 'prefs', patch: { library: '留着的库' }, spaceId: 'keep' })
    await settingsApi().commands.patch({ id: 'prefs', patch: { library: '家里库' } })
    expect(await exists(path.join(spaceDir('work'), 'settings.json'))).toBe(true)
    expect(await spacesApi().commands.delete({ spaceId: 'work' })).toEqual({ deleted: true })
    expect(await exists(spaceDir('work'))).toBe(false)
    await expect(settingsApi().queries.get({ id: 'prefs', spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(() => world.settings.get('prefs', 'work')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
    expect([await library('keep'), await library()]).toEqual([{ library: '留着的库', depth: 1 }, { library: '家里库', depth: 1 }])
    expect(JSON.parse(await fs.readFile(path.join(spaceDir('keep'), 'settings.json'), 'utf8'))).toEqual({ prefs: { version: 1, value: { library: '留着的库', depth: 1 } } })
  })
})
