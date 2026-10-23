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

function recorder(name: string, calls: string[], fail: { remove?: number } = {}): SpaceContent {
  let failures = fail.remove ?? 0
  return {
    name,
    copy: async (from, to) => { calls.push(`${name}.copy ${from}→${to}`) },
    remove: async (spaceId) => {
      calls.push(`${name}.remove ${spaceId}`)
      if (failures > 0) {
        failures -= 1
        throw new Error('盘满了')
      }
    },
  }
}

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

  it('copyFrom:不在清单拒 SPACE_NOT_FOUND;合规的记在 copiedFrom 上(重开还在);登记的内容按登记顺序拷,不给 copyFrom 不拷', async () => {
    const calls: string[] = []
    const spaces = await open()
    spaces.registerContent(recorder('a', calls))
    spaces.registerContent(recorder('b', calls))
    expect(() => spaces.registerContent(recorder('a', calls))).toThrow()
    await expect(spaces.create({ id: 'x', name: '复制', copyFrom: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(await spaces.create({ id: 'x', name: '复制', copyFrom: 'default' })).toMatchObject({ id: 'x', copiedFrom: 'default' })
    await spaces.create({ id: 'y', name: '空白' })
    expect(calls).toEqual(['a.copy default→x', 'b.copy default→x'])
    expect((await open()).get('x')?.copiedFrom).toBe('default')
  })

  it('删:先标 deleting 并写盘(这时候 requireLive 拒 SPACE_DELETING、改名拒、拿它复制拒),登记的内容按登记顺序删,都删完才出清单;同一个空间同时删两次等的是同一次;不在清单 SPACE_NOT_FOUND', async () => {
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
    const first = spaces.delete('work')
    const second = spaces.delete('work')
    await Promise.all([first, second])
    expect(calls).toEqual(['probe.remove work', 'after.remove work'])
    expect(observed).toEqual([true, true, 'SPACE_DELETING', 'SPACE_DELETING', 'SPACE_DELETING'])
    expect(ids(spaces)).toEqual(['default'])
    expect((await stored()).spaces.map((space) => space.id)).toEqual(['default'])
    await expect(spaces.delete('work')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(() => { spaces.requireLive('work') }).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
  })

  it('中途失败:答 SPACE_DELETE_INCOMPLETE(details 写哪一步、为什么),后面的内容不删,空间留在清单里 deleting(写在盘上,重开也是,照旧拒往里建);再删一次从头接着删,成了才出清单', async () => {
    const calls: string[] = []
    const spaces = await open()
    await spaces.create({ id: 'work', name: '工作' })
    spaces.registerContent(recorder('first', calls))
    spaces.registerContent(recorder('flaky', calls, { remove: 1 }))
    spaces.registerContent(recorder('last', calls))
    await expect(spaces.delete('work')).rejects.toMatchObject({ code: 'SPACE_DELETE_INCOMPLETE', details: { step: 'flaky', reason: '盘满了' } })
    expect(calls).toEqual(['first.remove work', 'flaky.remove work'])
    expect(spaces.get('work')?.deleting).toBe(true)
    const reopened = await open()
    expect(reopened.get('work')?.deleting).toBe(true)
    expect(() => { reopened.requireLive('work') }).toThrow(expect.objectContaining({ code: 'SPACE_DELETING' }))
    await spaces.delete('work')
    expect(calls).toEqual(['first.remove work', 'flaky.remove work', 'first.remove work', 'flaky.remove work', 'last.remove work'])
    expect(ids(spaces)).toEqual(['default'])
  })

  it('清单文件不合形状:打开时报错说清是哪只文件,不悄悄当成空的', async () => {
    await fs.writeFile(storage.pathOf('spaces.json'), JSON.stringify({ version: 1, spaces: [{ id: 'x' }] }))
    await expect(open()).rejects.toThrow(storage.pathOf('spaces.json'))
  })
})
