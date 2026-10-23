import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createManualClock, type Clock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { SETTINGS_RELOAD_DEBOUNCE_MS } from '../settings-document.js'
import { SETTINGS_CHANGED_SIGNAL, SETTINGS_SECTION_LIMIT_BYTES, Settings } from '../settings-file.js'

let root: string
let storage: Storage
let signals: SignalBus
const opened: Settings[] = []
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-settings-'))
  storage = new Storage({ root, log: noopLogger })
  await storage.ensureLayout()
  signals = new SignalBus()
})
afterEach(async () => {
  for (const s of opened.splice(0)) await s.close()
  await fs.rm(root, { recursive: true, force: true })
})

async function open(clock: Clock = createManualClock()): Promise<Settings> {
  const settings = await Settings.open(storage, { clock, log: noopLogger, signals })
  opened.push(settings)
  return settings
}

const costSpec = { version: 1, schema: z.object({ enabled: z.boolean().default(true), currency: z.enum(['usd', 'cny']).default('usd'), budgetUsd: z.number().min(0).default(10) }) }
const file = () => fs.readFile(path.join(root, 'settings.json'), 'utf8')

async function watching(clock: ManualClock): Promise<void> {
  const text = await file()
  while (clock.pendingTimers() === 0) {
    await fs.writeFile(path.join(root, 'settings.json'), text)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe('Settings', () => {
  it('没有文件时每节是 schema 的缺省值;patch 只覆盖给的键、过 schema、整文件原子落盘;重开读回;不合 schema 的 patch 报 SETTINGS_INVALID 且文件不动', async () => {
    const settings = await open()
    settings.register('cost', costSpec)
    expect(settings.get('cost')).toEqual({ enabled: true, currency: 'usd', budgetUsd: 10 })
    expect(settings.list()).toEqual([{ id: 'cost', version: 1, value: { enabled: true, currency: 'usd', budgetUsd: 10 }, error: null, scope: 'global', spaceId: null }])
    const row = await settings.patch('cost', { currency: 'cny' })
    expect(row.value).toEqual({ enabled: true, currency: 'cny', budgetUsd: 10 })
    expect(JSON.parse(await file())).toEqual({ cost: { version: 1, value: { enabled: true, currency: 'cny', budgetUsd: 10 } } })
    await expect(settings.patch('cost', { budgetUsd: -1 })).rejects.toMatchObject({ code: 'SETTINGS_INVALID' })
    await expect(settings.patch('nope', {})).rejects.toMatchObject({ code: 'SETTINGS_UNKNOWN_SECTION' })
    expect(JSON.parse(await file()).cost.value.budgetUsd).toBe(10)
    expect(settings.describe('cost').schema).toMatchObject({ type: 'object', properties: { currency: { enum: ['usd', 'cny'] } } })
    const reopened = await open()
    reopened.register('cost', costSpec)
    expect(reopened.get('cost')).toEqual({ enabled: true, currency: 'cny', budgetUsd: 10 })
  })

  it('文件里的一节不合 schema:用缺省值、error 说明原因、文件不动;patch 一次就修好;没登记 schema 的节原样保留', async () => {
    await fs.writeFile(path.join(root, 'settings.json'), JSON.stringify({ cost: { version: 1, value: { currency: 'eur' } }, other: { version: 3, value: { keep: true } } }))
    const settings = await open()
    settings.register('cost', costSpec)
    expect(settings.get('cost')).toEqual({ enabled: true, currency: 'usd', budgetUsd: 10 })
    expect(settings.list()[0].error).toMatch(/currency/)
    expect(JSON.parse(await file()).cost.value).toEqual({ currency: 'eur' })
    await settings.patch('cost', { currency: 'cny' })
    expect(settings.list()[0].error).toBeNull()
    expect(JSON.parse(await file())).toEqual({ cost: { version: 1, value: { enabled: true, currency: 'cny', budgetUsd: 10 } }, other: { version: 3, value: { keep: true } } })
  })

  it('版本对不上:有迁移函数就迁并写回新版本;没有就用缺省值带 error', async () => {
    await fs.writeFile(path.join(root, 'settings.json'), JSON.stringify({ cost: { version: 1, value: { enabled: false, currency: 'cny', budgetUsd: 3 } }, title: { version: 2, value: {} } }))
    const settings = await open()
    settings.register('cost', {
      version: 2,
      schema: z.object({ enabled: z.boolean().default(true), currency: z.enum(['usd', 'cny']).default('usd'), budgetCents: z.number().default(0) }),
      migrate: (value) => ({ enabled: value.enabled, currency: value.currency, budgetCents: Math.round((value.budgetUsd as number) * 100) }),
    })
    settings.register('title', { version: 1, schema: z.object({ on: z.boolean().default(true) }) })
    expect(settings.get('cost')).toEqual({ enabled: false, currency: 'cny', budgetCents: 300 })
    await settings.patch('cost', {})
    expect(JSON.parse(await file()).cost).toEqual({ version: 2, value: { enabled: false, currency: 'cny', budgetCents: 300 } })
    expect(settings.list().find((s) => s.id === 'title')).toMatchObject({ value: { on: true }, error: expect.stringMatching(/版本 2/) })
  })

  it('schema 对空对象给不出缺省值的登记不了;单节超 64KB 拒落盘', async () => {
    const settings = await open()
    expect(() => settings.register('bad', { version: 1, schema: z.object({ must: z.string() }) })).toThrow(/缺省值/)
    settings.register('big', { version: 1, schema: z.object({ blob: z.string().default('') }) })
    await expect(settings.patch('big', { blob: 'x'.repeat(SETTINGS_SECTION_LIMIT_BYTES) })).rejects.toMatchObject({ code: 'SETTINGS_TOO_LARGE' })
  })

  it('onChange 只收自己那一节、带变了的键;同时发 settings.changed 信号;没变化不叫', async () => {
    const settings = await open()
    settings.register('cost', costSpec)
    settings.register('title', { version: 1, schema: z.object({ on: z.boolean().default(true) }) })
    const seen: Array<[string, readonly string[]]> = []
    const emitted: unknown[] = []
    settings.onChange('cost', (_value, keys) => seen.push(['cost', keys]))
    settings.onChange('title', (_value, keys) => seen.push(['title', keys]))
    signals.on(SETTINGS_CHANGED_SIGNAL, (payload) => emitted.push(payload))
    await settings.patch('cost', { currency: 'cny', budgetUsd: 10 })
    await settings.patch('cost', { currency: 'cny' })
    expect(seen).toEqual([['cost', ['currency']]])
    expect(emitted).toEqual([{ id: 'cost', keys: ['currency'], spaceId: null }])
  })

  it('文件被人手改了:重读、只通知变了的节;自己写的不触发', async () => {
    const clock = createManualClock()
    const settings = await open(clock)
    settings.register('cost', costSpec)
    const seen: Array<readonly string[]> = []
    settings.onChange('cost', (_value, keys) => seen.push(keys))
    await settings.patch('cost', { currency: 'cny' })
    await watching(clock)
    clock.advance(SETTINGS_RELOAD_DEBOUNCE_MS)
    await fs.writeFile(path.join(root, 'settings.json'), JSON.stringify({ cost: { version: 1, value: { enabled: false, currency: 'cny', budgetUsd: 10 } } }))
    while (seen.length < 2) {
      if (clock.pendingTimers() > 0) clock.advance(SETTINGS_RELOAD_DEBOUNCE_MS)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(seen).toEqual([['currency'], ['enabled']])
    expect(settings.get('cost')).toEqual({ enabled: false, currency: 'cny', budgetUsd: 10 })
  }, 30_000)

  it('重读与 patch 不交错:自己写的触发重读、重读读文件的同时又来一次 patch,最后内存与文件一致,不把读到的旧内容当人手改采纳、不多发通知', async () => {
    const clock = createManualClock()
    const settings = await open(clock)
    settings.register('cost', costSpec)
    const seen: Array<readonly string[]> = []
    settings.onChange('cost', (_value, keys) => seen.push(keys))
    await settings.patch('cost', { currency: 'cny' })
    await watching(clock)
    expect(clock.pendingTimers()).toBe(1)
    clock.advance(SETTINGS_RELOAD_DEBOUNCE_MS)
    const second = settings.patch('cost', { budgetUsd: 20 })
    await second
    await new Promise((resolve) => setTimeout(resolve, 100))
    clock.advance(SETTINGS_RELOAD_DEBOUNCE_MS)
    await settings.close()
    expect(seen).toEqual([['currency'], ['budgetUsd']])
    expect(settings.get('cost')).toEqual({ enabled: true, currency: 'cny', budgetUsd: 20 })
    expect(JSON.parse(await file()).cost.value).toEqual(settings.get('cost'))
  }, 30_000)
})

const agentSpec = { version: 1, scope: 'space' as const, schema: z.object({ active: z.string().nullable().default(null), level: z.number().default(1) }) }
const spaceFile = (spaceId: string) => path.join(root, 'spaces', spaceId, 'settings.json')
const exists = (file: string): Promise<boolean> => fs.access(file).then(() => true, () => false)

async function watchingFile(clock: ManualClock, file: string): Promise<void> {
  const text = await fs.readFile(file, 'utf8')
  while (clock.pendingTimers() === 0) {
    await fs.writeFile(file, text)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  clock.advance(SETTINGS_RELOAD_DEBOUNCE_MS)
}

describe('Settings 按空间的节', () => {
  it('缺省空间那份在 settings.json,别的空间各一份在 spaces/<id>/settings.json;两个空间各改各的;全局节给不给空间都是同一份;按空间的节不给空间抛、没打开的空间 SPACE_NOT_FOUND', async () => {
    const settings = await open()
    settings.register('cost', costSpec)
    settings.register('agent', agentSpec)
    await settings.openSpace('work')
    expect(settings.scopeOf('agent')).toBe('space')
    expect(settings.get('agent', 'work')).toEqual({ active: null, level: 1 })
    await settings.patch('agent', { active: 'coder' }, 'default')
    await settings.patch('agent', { level: 3 }, 'work')
    await settings.patch('cost', { currency: 'cny' }, 'work')
    expect(settings.get('agent', 'default')).toEqual({ active: 'coder', level: 1 })
    expect(settings.get('agent', 'work')).toEqual({ active: null, level: 3 })
    expect(settings.get('cost')).toEqual(settings.get('cost', 'work'))
    expect(settings.get('cost', 'default')).toMatchObject({ currency: 'cny' })
    expect(JSON.parse(await file())).toEqual({ agent: { version: 1, value: { active: 'coder', level: 1 } }, cost: { version: 1, value: { enabled: true, currency: 'cny', budgetUsd: 10 } } })
    expect(JSON.parse(await fs.readFile(spaceFile('work'), 'utf8'))).toEqual({ agent: { version: 1, value: { active: null, level: 3 } } })
    expect(settings.list('work')).toEqual([
      { id: 'cost', version: 1, value: { enabled: true, currency: 'cny', budgetUsd: 10 }, error: null, scope: 'global', spaceId: null },
      { id: 'agent', version: 1, value: { active: null, level: 3 }, error: null, scope: 'space', spaceId: 'work' },
    ])
    expect(settings.describe('agent', 'work')).toMatchObject({ spaceId: 'work', value: { level: 3 }, schema: { type: 'object' } })
    expect(() => settings.get('agent')).toThrow(/spaceId/)
    await expect(settings.patch('agent', { level: 2 })).rejects.toThrow(/spaceId/)
    expect(() => settings.get('agent', 'ghost')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
    await expect(settings.patch('agent', { level: 2 }, 'ghost')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(() => settings.list('ghost')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
    const reopened = await open()
    reopened.register('agent', agentSpec)
    await reopened.openSpace('work')
    expect([reopened.get('agent', 'default'), reopened.get('agent', 'work')]).toEqual([{ active: 'coder', level: 1 }, { active: null, level: 3 }])
  })

  it('onChange 的第三个参数是哪个空间(全局节是 null),settings.changed 信号带 spaceId;改一个空间不碰别的空间', async () => {
    const settings = await open()
    settings.register('cost', costSpec)
    settings.register('agent', agentSpec)
    await settings.openSpace('work')
    const seen: unknown[] = []
    const emitted: unknown[] = []
    settings.onChange('agent', (value, keys, spaceId) => seen.push([spaceId, keys, value]))
    settings.onChange('cost', (_value, keys, spaceId) => seen.push([spaceId, keys]))
    signals.on(SETTINGS_CHANGED_SIGNAL, (payload) => emitted.push(payload))
    await settings.patch('agent', { level: 2 }, 'work')
    await settings.patch('cost', { budgetUsd: 1 }, 'work')
    await settings.patch('agent', { level: 2 }, 'work')
    expect(seen).toEqual([['work', ['level'], { active: null, level: 2 }], [null, ['budgetUsd']]])
    expect(emitted).toEqual([{ id: 'agent', keys: ['level'], spaceId: 'work' }, { id: 'cost', keys: ['budgetUsd'], spaceId: null }])
    expect(settings.get('agent', 'default')).toEqual({ active: null, level: 1 })
  })

  it('手改 spaces/<id>/settings.json:只重读那个空间、通知带它的 spaceId;里面写的全局节不采纳(全局节只认 settings.json)', async () => {
    const clock = createManualClock()
    const settings = await open(clock)
    settings.register('cost', costSpec)
    settings.register('agent', agentSpec)
    await settings.openSpace('work')
    const seen: unknown[] = []
    settings.onChange('agent', (_value, keys, spaceId) => seen.push([spaceId, keys]))
    settings.onChange('cost', (_value, keys, spaceId) => seen.push([spaceId, keys]))
    await settings.patch('agent', { level: 2 }, 'work')
    await watchingFile(clock, spaceFile('work'))
    await fs.writeFile(spaceFile('work'), JSON.stringify({ agent: { version: 1, value: { active: 'hand', level: 2 } }, cost: { version: 1, value: { currency: 'cny' } } }))
    while (seen.length < 2) {
      if (clock.pendingTimers() > 0) clock.advance(SETTINGS_RELOAD_DEBOUNCE_MS)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(seen).toEqual([['work', ['level']], ['work', ['active']]])
    expect(settings.get('agent', 'work')).toEqual({ active: 'hand', level: 2 })
    expect(settings.get('agent', 'default')).toEqual({ active: null, level: 1 })
    expect(settings.get('cost')).toMatchObject({ currency: 'usd' })
  }, 30_000)

  it('copySpace:从缺省空间拷只拷按空间的节(全局节不进空间文件);从别的空间拷整份按空间的节;拷完两边互不影响;没有可拷的就不写文件', async () => {
    const settings = await open()
    settings.register('cost', costSpec)
    settings.register('agent', agentSpec)
    await settings.patch('cost', { currency: 'cny' })
    await settings.patch('agent', { active: 'coder' }, 'default')
    await settings.copySpace('default', 'work')
    expect(JSON.parse(await fs.readFile(spaceFile('work'), 'utf8'))).toEqual({ agent: { version: 1, value: { active: 'coder', level: 1 } } })
    await settings.openSpace('work')
    await settings.patch('agent', { level: 5 }, 'work')
    await settings.copySpace('work', 'copy')
    await settings.openSpace('copy')
    expect(settings.get('agent', 'copy')).toEqual({ active: 'coder', level: 5 })
    await settings.patch('agent', { active: 'writer' }, 'work')
    await settings.patch('agent', { level: 9 }, 'copy')
    expect([settings.get('agent', 'default'), settings.get('agent', 'work'), settings.get('agent', 'copy')]).toEqual([{ active: 'coder', level: 1 }, { active: 'writer', level: 5 }, { active: 'coder', level: 9 }])
    await settings.openSpace('blank')
    expect(settings.get('agent', 'blank')).toEqual({ active: null, level: 1 })
    await settings.copySpace('blank', 'empty')
    expect(await exists(spaceFile('empty'))).toBe(false)
  })

  it('closeSpace:之后这个空间读写 SPACE_NOT_FOUND、手改它的文件不再重读;缺省空间关不掉;关了以后登记的节也照常在开着的空间里有值', async () => {
    const clock = createManualClock()
    const settings = await open(clock)
    settings.register('agent', agentSpec)
    await settings.openSpace('work')
    await settings.openSpace('other')
    await settings.patch('agent', { level: 4 }, 'work')
    await settings.closeSpace('work')
    await settings.closeSpace('default')
    expect(() => settings.get('agent', 'work')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
    await expect(settings.patch('agent', { level: 5 }, 'work')).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(settings.get('agent', 'default')).toEqual({ active: null, level: 1 })
    await fs.writeFile(spaceFile('work'), JSON.stringify({ agent: { version: 1, value: { level: 7 } } }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(clock.pendingTimers()).toBe(0)
    settings.register('late', { version: 1, scope: 'space', schema: z.object({ on: z.boolean().default(true) }) })
    expect(settings.get('late', 'other')).toEqual({ on: true })
    expect(() => settings.get('late', 'work')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
  })
})
