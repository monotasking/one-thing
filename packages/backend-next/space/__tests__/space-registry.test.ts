import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { Storage } from '@onething/backend-next/storage'
import { DEFAULT_SPACE_NAME, Spaces, type SpaceContent } from '../space-registry.js'

let root: string
let storage: Storage
let clock: ManualClock

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-spaces-'))
  storage = new Storage({ root, log: noopLogger })
  await storage.ensureLayout()
  clock = createManualClock(1_000)
})
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

const open = (): Promise<Spaces> => Spaces.open(storage, { clock, log: noopLogger })
const stored = async (): Promise<{ version: number; spaces: Array<{ id: string; name: string; deleting: boolean }> }> => JSON.parse(await fs.readFile(storage.pathOf('spaces.json'), 'utf8'))
const ids = (spaces: Spaces): string[] => spaces.list().map((space) => space.id)

function recorder(name: string, calls: string[], fail: { remove?: number; copy?: number; open?: number } = {}): SpaceContent {
  const failures = { remove: fail.remove ?? 0, copy: fail.copy ?? 0, open: fail.open ?? 0 }
  const step = (call: string, kind: keyof typeof failures): void => {
    calls.push(call)
    if (failures[kind] === 0) return
    failures[kind] -= 1
    throw new Error('盘满了')
  }
  return {
    name,
    open: async (spaceId) => { step(`${name}.open ${spaceId}`, 'open') },
    copy: async (from, to) => { step(`${name}.copy ${from}→${to}`, 'copy') },
    remove: async (spaceId) => { step(`${name}.remove ${spaceId}`, 'remove') },
  }
}

const exists = (file: string): Promise<boolean> => fs.access(file).then(() => true, () => false)

describe('空间清单', () => {
  it('缺省空间一直在:空 store 打开就有 default(名字「默认空间」)并写进 spaces.json;清单文件里缺了 default 也补上', async () => {
    const spaces = await open()
    expect(spaces.list()).toEqual([{ id: 'default', name: DEFAULT_SPACE_NAME, createdAt: 1_000, copiedFrom: null, deleting: false }])
    expect((await stored()).spaces.map((space) => space.id)).toEqual(['default'])
    await fs.writeFile(storage.pathOf('spaces.json'), JSON.stringify({ version: 1, spaces: [{ id: 'work', name: '工作', createdAt: 5, copiedFrom: null, deleting: false }] }))
    expect(ids(await open())).toEqual(['default', 'work'])
    expect((await stored()).spaces.map((space) => space.id)).toEqual(['default', 'work'])
  })

  it('缺省空间能改名(去首尾空白、和现在一样照答、空的拒 SPACE_NAME_EMPTY),删不掉(DEFAULT_SPACE_UNDELETABLE);改的名字重开后还在', async () => {
    const spaces = await open()
    expect(await spaces.rename('default', '  我的  ')).toMatchObject({ id: 'default', name: '我的' })
    expect(await spaces.rename('default', '我的')).toMatchObject({ name: '我的' })
    await expect(spaces.rename('default', ' \n ')).rejects.toMatchObject({ code: 'SPACE_NAME_EMPTY' })
    await expect(spaces.delete('default')).rejects.toMatchObject({ code: 'DEFAULT_SPACE_UNDELETABLE' })
    await expect(spaces.rename('ghost', '谁')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect((await open()).get('default')).toMatchObject({ name: '我的', deleting: false })
  })

  it('建:id 不给由后端生成,给了只收 1–128 个字母、数字、_ 或 -(否则 SPACE_ID_INVALID)、重了 SPACE_EXISTS;名字去首尾空白、空的拒、可以和别的重;清单 default 在前其余按建立先后;删完的 id 可以再用', async () => {
    const spaces = await open()
    clock.advance(10)
    const minted = await spaces.create({ name: ' 甲 ' })
    expect(minted).toEqual({ id: expect.stringMatching(/^[A-Za-z0-9_-]{1,128}$/), name: '甲', createdAt: 1_010, copiedFrom: null, deleting: false })
    clock.advance(10)
    await spaces.create({ id: 'b_2-x', name: '甲' })
    for (const id of ['../up', 'a b', '中文', '', 'x'.repeat(129)]) await expect(spaces.create({ id, name: '坏' })).rejects.toMatchObject({ code: 'SPACE_ID_INVALID' })
    await expect(spaces.create({ id: 'b_2-x', name: '重' })).rejects.toMatchObject({ code: 'SPACE_EXISTS' })
    await expect(spaces.create({ id: 'default', name: '重' })).rejects.toMatchObject({ code: 'SPACE_EXISTS' })
    await expect(spaces.create({ id: 'blank', name: '   ' })).rejects.toMatchObject({ code: 'SPACE_NAME_EMPTY' })
    expect(ids(spaces)).toEqual(['default', minted.id, 'b_2-x'])
    expect(ids(await open())).toEqual(['default', minted.id, 'b_2-x'])
    await spaces.delete('b_2-x')
    expect(ids(spaces)).toEqual(['default', minted.id])
    expect(await spaces.create({ id: 'b_2-x', name: '又来' })).toMatchObject({ id: 'b_2-x', name: '又来' })
  })

  it('copyFrom:不在清单拒 SPACE_NOT_FOUND;合规的记在 copiedFrom 上(重开还在);登记的内容按登记顺序先拷、再在新空间打开,不给 copyFrom 不拷只打开', async () => {
    const calls: string[] = []
    const spaces = await open()
    spaces.registerContent(recorder('a', calls))
    spaces.registerContent(recorder('b', calls))
    expect(() => spaces.registerContent(recorder('a', calls))).toThrow()
    await expect(spaces.create({ id: 'x', name: '复制', copyFrom: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(await spaces.create({ id: 'x', name: '复制', copyFrom: 'default' })).toMatchObject({ id: 'x', copiedFrom: 'default' })
    await spaces.create({ id: 'y', name: '空白' })
    expect(calls).toEqual(['a.copy default→x', 'b.copy default→x', 'a.open x', 'b.open x', 'a.open y', 'b.open y'])
    expect((await open()).get('x')?.copiedFrom).toBe('default')
  })

  it('删:先标 deleting 并写盘(这时候 requireLive 拒 SPACE_DELETING、改名拒、拿它复制拒),登记的内容按登记的逆序删(后登记的先删),再删 spaces/<id>/ 整个目录,都删完才出清单;同一个空间同时删两次等的是同一次;不在清单 SPACE_NOT_FOUND', async () => {
    const calls: string[] = []
    const spaces = await open()
    await spaces.create({ id: 'work', name: '工作' })
    const observed: unknown[] = []
    spaces.registerContent({
      name: 'probe',
      remove: async (spaceId) => {
        calls.push(`probe.remove ${spaceId}`)
        observed.push(spaces.get(spaceId)?.deleting, (await stored()).spaces.find((space) => space.id === spaceId)?.deleting)
        for (const attempt of [() => { spaces.requireLive(spaceId) }, () => spaces.rename(spaceId, '改'), () => spaces.create({ name: '抄', copyFrom: spaceId })]) {
          observed.push(await Promise.resolve().then(attempt).then(() => 'ok', (err: { code?: string }) => err.code))
        }
      },
    })
    spaces.registerContent(recorder('after', calls))
    await fs.mkdir(storage.pathOf('spaces', 'work', 'nested'), { recursive: true })
    await fs.writeFile(storage.pathOf('spaces', 'work', 'settings.json'), '{}')
    const first = spaces.delete('work')
    const second = spaces.delete('work')
    await Promise.all([first, second])
    expect(calls).toEqual(['after.remove work', 'probe.remove work'])
    expect(await exists(storage.pathOf('spaces', 'work'))).toBe(false)
    expect(observed).toEqual([true, true, 'SPACE_DELETING', 'SPACE_DELETING', 'SPACE_DELETING'])
    expect(ids(spaces)).toEqual(['default'])
    expect((await stored()).spaces.map((space) => space.id)).toEqual(['default'])
    await expect(spaces.delete('work')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(() => { spaces.requireLive('work') }).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
  })

  it('中途失败:答 SPACE_DELETE_INCOMPLETE(details 写哪一步、为什么),后面的内容不删、目录不删,空间留在清单里 deleting(写在盘上,重开也是,照旧拒往里建);再删一次从头接着删,成了才出清单', async () => {
    const calls: string[] = []
    const spaces = await open()
    await spaces.create({ id: 'work', name: '工作' })
    spaces.registerContent(recorder('first', calls))
    spaces.registerContent(recorder('flaky', calls, { remove: 1 }))
    spaces.registerContent(recorder('last', calls))
    await fs.mkdir(storage.pathOf('spaces', 'work'), { recursive: true })
    await expect(spaces.delete('work')).rejects.toMatchObject({ code: 'SPACE_DELETE_INCOMPLETE', details: { step: 'flaky', reason: '盘满了' } })
    expect(calls).toEqual(['last.remove work', 'flaky.remove work'])
    expect(await exists(storage.pathOf('spaces', 'work'))).toBe(true)
    expect(spaces.get('work')?.deleting).toBe(true)
    const reopened = await open()
    expect(reopened.get('work')?.deleting).toBe(true)
    expect(() => { reopened.requireLive('work') }).toThrow(expect.objectContaining({ code: 'SPACE_DELETING' }))
    await spaces.delete('work')
    expect(calls).toEqual(['last.remove work', 'flaky.remove work', 'last.remove work', 'flaky.remove work', 'first.remove work'])
    expect(ids(spaces)).toEqual(['default'])
    expect(await exists(storage.pathOf('spaces', 'work'))).toBe(false)
  })

  it('start:先删掉 spaces/ 下不在清单里的目录(上次建到一半崩了留下的),再按登记顺序在每个没在删的空间打开各类内容,正在删的不打开', async () => {
    await fs.writeFile(storage.pathOf('spaces.json'), JSON.stringify({ version: 1, spaces: [
      { id: 'default', name: '默认空间', createdAt: 1, copiedFrom: null, deleting: false },
      { id: 'work', name: '工作', createdAt: 2, copiedFrom: null, deleting: false },
      { id: 'doomed', name: '删到一半', createdAt: 3, copiedFrom: null, deleting: true },
    ] }))
    await fs.mkdir(storage.pathOf('spaces', 'ghost'), { recursive: true })
    await fs.writeFile(storage.pathOf('spaces', 'ghost', 'settings.json'), '{}')
    await fs.mkdir(storage.pathOf('spaces', 'work'), { recursive: true })
    await fs.mkdir(storage.pathOf('spaces', 'doomed'), { recursive: true })
    const calls: string[] = []
    const spaces = await open()
    spaces.registerContent(recorder('a', calls))
    spaces.registerContent(recorder('b', calls))
    await spaces.start()
    expect(calls).toEqual(['a.open default', 'b.open default', 'a.open work', 'b.open work'])
    expect(await exists(storage.pathOf('spaces', 'ghost'))).toBe(false)
    expect(await exists(storage.pathOf('spaces', 'work'))).toBe(true)
    expect(await exists(storage.pathOf('spaces', 'doomed'))).toBe(true)
  })

  it('建到一半失败:答 SPACE_CREATE_FAILED(details 写哪一类、copy 还是 open、为什么),已拷已开的按登记的逆序清掉、spaces/<id>/ 删掉,清单里没有它;同一个 id 再建,建之前先删掉目录里的残留', async () => {
    const calls: string[] = []
    const spaces = await open()
    spaces.registerContent(recorder('a', calls))
    spaces.registerContent(recorder('b', calls, { open: 1 }))
    spaces.registerContent({ name: 'files', copy: async (_from, to) => { await fs.mkdir(storage.pathOf('spaces', to), { recursive: true }); await fs.writeFile(storage.pathOf('spaces', to, 'copied.json'), '{}') }, remove: async () => {} })
    await expect(spaces.create({ id: 'x', name: '抄', copyFrom: 'default' })).rejects.toMatchObject({ code: 'SPACE_CREATE_FAILED', details: { content: 'b', step: 'open', reason: '盘满了' } })
    expect(calls).toEqual(['a.copy default→x', 'b.copy default→x', 'a.open x', 'b.open x', 'b.remove x', 'a.remove x'])
    expect(await exists(storage.pathOf('spaces', 'x'))).toBe(false)
    expect(spaces.get('x')).toBeNull()
    expect((await stored()).spaces.map((space) => space.id)).toEqual(['default'])
    await fs.mkdir(storage.pathOf('spaces', 'x'), { recursive: true })
    await fs.writeFile(storage.pathOf('spaces', 'x', 'leftover.json'), '{}')
    calls.length = 0
    expect(await spaces.create({ id: 'x', name: '空白' })).toMatchObject({ id: 'x', copiedFrom: null })
    expect(calls).toEqual(['a.open x', 'b.open x'])
    expect(await exists(storage.pathOf('spaces', 'x', 'leftover.json'))).toBe(false)
  })

  it('拷那一步失败也一样清干净;拷之前不在清单的 copyFrom 照旧 SPACE_NOT_FOUND、什么都不调', async () => {
    const calls: string[] = []
    const spaces = await open()
    spaces.registerContent(recorder('a', calls, { copy: 1 }))
    await expect(spaces.create({ id: 'x', name: '抄', copyFrom: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(calls).toEqual([])
    await expect(spaces.create({ id: 'x', name: '抄', copyFrom: 'default' })).rejects.toMatchObject({ code: 'SPACE_CREATE_FAILED', details: { content: 'a', step: 'copy' } })
    expect(calls).toEqual(['a.copy default→x', 'a.remove x'])
    expect(spaces.get('x')).toBeNull()
  })

  it('resolveLive:不给是 default;不在清单 SPACE_NOT_FOUND;正在删 SPACE_DELETING', async () => {
    const spaces = await open()
    await spaces.create({ id: 'work', name: '工作' })
    expect(spaces.resolveLive(undefined)).toBe('default')
    expect(spaces.resolveLive('work')).toBe('work')
    expect(() => spaces.resolveLive('ghost')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
    let release = (): void => {}
    spaces.registerContent({ name: 'slow', remove: () => new Promise<void>((resolve) => { release = resolve }) })
    const deleting = spaces.delete('work')
    while (spaces.get('work')?.deleting !== true) await new Promise((resolve) => setTimeout(resolve, 1))
    expect(() => spaces.resolveLive('work')).toThrow(expect.objectContaining({ code: 'SPACE_DELETING' }))
    release()
    await deleting
  })

  it('清单文件不合形状:打开时报错说清是哪只文件,不悄悄当成空的', async () => {
    await fs.writeFile(storage.pathOf('spaces.json'), JSON.stringify({ version: 1, spaces: [{ id: 'x' }] }))
    await expect(open()).rejects.toThrow(storage.pathOf('spaces.json'))
  })
})
