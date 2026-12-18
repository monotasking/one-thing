import path from 'node:path'
import { promises as fs } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { SettingRow } from '@onething/contract/task'
import { defineExtension } from '@onething/backend-next/extension'
import { buildWorld, type World } from './session-world.js'

type Session = Awaited<ReturnType<World['sessions']['create']>>

let world: World
afterEach(async () => { await world.dispose() })

const COUNTED = { providerId: 'fake', modelId: 'fake-counted' }
const PLAIN = { providerId: 'fake', modelId: 'fake-1' }
const configured = async (session: Session) => (await session.records()).filter((record) => record.type === 'session/configured').map((record) => record.data)
const row = (rows: readonly SettingRow[], key: string): SettingRow => {
  const found = rows.find((candidate) => candidate.key === key)
  if (found === undefined) throw new Error(`没有 ${key} 这一行`)
  return found
}
const tone = defineExtension({
  manifest: { id: 'tone', name: '语气', version: '0', description: '测试用:登记一格 tone,把它写进系统提示' },
  activate(api) {
    api.sessions.registerSetting<string>({
      key: 'tone', label: '语气',
      check: (value) => { if (typeof value !== 'string') throw new Error('语气要是文字'); return value.trim() },
      summary: (value) => `${value}的`,
    })
    api.stages.transform('memory', ({ settings }) => (typeof settings.values.tone === 'string' ? { system: [{ id: 'tone', text: `语气:${settings.values.tone}` }] } : {}))
  },
})

describe('会话设置', () => {
  it('什么都没填:每一格都有值与来源,账本没有 session/configured', async () => {
    world = await buildWorld()
    const session = await world.sessions.create({ workdir: world.workdir })
    expect(session.settingRows().map(({ key, summary, source, note }) => [key, summary, source.kind, note])).toEqual([
      ['model', 'fake/fake-1', 'default', null],
      ['thinking', expect.any(String), 'model', null],
      ['yolo', '先问', 'default', null],
      ['workdir', world.workdir, 'own', null],
      ['tools', expect.any(String), 'default', null],
    ])
    expect(await configured(session)).toEqual([])
  })

  it('一次改几格只记一条;再填一样的不记;清掉就回到缺省;清没填过的格子不记', async () => {
    world = await buildWorld()
    const session = await world.sessions.create({ workdir: world.workdir })
    const { settingRows } = await session.configure({ set: { model: COUNTED, thinking: 'high', tools: ['read'] } })
    expect(['model', 'thinking', 'tools'].map((key) => [row(settingRows, key).value, row(settingRows, key).source.kind])).toEqual([[COUNTED, 'own'], ['high', 'own'], [['read'], 'own']])
    expect(session.task().settings).toMatchObject({ ...COUNTED, thinking: 'high', tools: ['read'] })
    await session.configure({ set: { thinking: 'high' } })
    const cleared = await session.configure({ clear: ['thinking', 'tools', 'yolo'] })
    expect(row(cleared.settingRows, 'tools').source.kind).toBe('default')
    expect(session.task().settings.tools).toContain('bash')
    expect(await configured(session)).toEqual([
      { set: { model: COUNTED, thinking: 'high', tools: ['read'] }, by: 'user' },
      { clear: ['thinking', 'tools'], by: 'user' },
    ])
  })

  it('有一格不合法就整条拒,别的格子也不动、不落账', async () => {
    world = await buildWorld()
    const session = await world.sessions.create({ workdir: world.workdir })
    const refused: Array<[Parameters<Session['configure']>[0], string]> = [
      [{ set: { yolo: true, model: { providerId: 'fake', modelId: 'nope' } } }, 'MODEL_NOT_FOUND'],
      [{ set: { yolo: true, model: null } }, 'SETTING_INVALID'],
      [{ set: { yolo: 'yes' } }, 'SETTING_INVALID'],
      [{ set: { yolo: true, tools: ['nope'] } }, 'TOOL_NOT_FOUND'],
      [{ set: { yolo: true, colour: 'red' } }, 'SETTING_UNKNOWN'],
      [{ set: { yolo: true }, clear: ['colour'] }, 'SETTING_UNKNOWN'],
      [{ set: { yolo: true }, clear: ['workdir'] }, 'SETTING_REQUIRED'],
      [{ set: { yolo: true }, clear: ['yolo'] }, 'SETTING_INVALID'],
      [{ set: { yolo: true, thinking: 'high' } }, 'THINKING_LEVEL_NOT_DECLARED'],
      [{ set: { model: PLAIN, thinking: 'high' } }, 'THINKING_LEVEL_NOT_DECLARED'],
    ]
    for (const [change, code] of refused) await expect(session.configure(change), JSON.stringify(change)).rejects.toMatchObject({ code })
    expect(await configured(session)).toEqual([])
    expect(session.task().settings.yolo).toBe(false)
  })

  it('填过的思考档新模型没有:照模型缺省发,那一行写明原因;换回有这一档的模型又生效', async () => {
    world = await buildWorld()
    const session = await world.sessions.create({ settings: { model: COUNTED, thinking: 'high' } })
    expect(session.task().settings.thinking).toBe('high')
    const { settingRows } = await session.configure({ set: { model: PLAIN } })
    expect(session.task().settings.thinking).toBeNull()
    expect(row(settingRows, 'thinking')).toMatchObject({ source: { kind: 'model' }, note: '会话自己填的是「高」,fake-1 没有这一档' })
    await session.send({ text: '问' })
    await session.idle()
    expect(world.fake.requests[0].params.thinking).toBeUndefined()
    await session.configure({ set: { model: COUNTED } })
    expect(session.task().settings.thinking).toBe('high')
  })

  it('只影响这一个会话:两个会话同一个模型,一个调了思考,另一个不变', async () => {
    world = await buildWorld()
    const [one, other] = [await world.sessions.create({ settings: { model: COUNTED } }), await world.sessions.create({ settings: { model: COUNTED } })]
    await one.configure({ set: { thinking: 'high' } })
    expect([one.task().settings.thinking, other.task().settings.thinking]).toEqual(['high', null])
  })

  it('建会话带 settings:先校验、不合法就不建;填了 yolo 就不再套新建时的缺省;workdir 不从这里给', async () => {
    world = await buildWorld()
    await world.settings.patch('permissions', { defaultYolo: true })
    await expect(world.sessions.create({ id: 'bad', settings: { colour: 'red' } })).rejects.toMatchObject({ code: 'SETTING_UNKNOWN' })
    await expect(world.sessions.create({ id: 'bad', settings: { workdir: world.workdir } })).rejects.toMatchObject({ code: 'SETTING_INVALID' })
    expect(world.sessions.exists('bad')).toBe(false)
    const careful = await world.sessions.create({ settings: { yolo: false } })
    expect(await configured(careful)).toEqual([{ set: { yolo: false }, by: 'user' }])
    const plain = await world.sessions.create({})
    expect(row(plain.settingRows(), 'yolo')).toMatchObject({ value: true, source: { kind: 'creation-default' } })
    await world.settings.patch('permissions', { defaultYolo: false })
    expect(plain.task().settings.yolo).toBe(true)
  })

  it('线程:权限与工作目录跟项目走、来源写项目的、单独改整条拒;模型能自己定', async () => {
    world = await buildWorld()
    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir, settings: { yolo: true } })
    const thread = await world.sessions.create({ parentSessionId: project.id, settings: { model: COUNTED } })
    expect(['yolo', 'workdir', 'model'].map((key) => [row(thread.settingRows(), key).value, row(thread.settingRows(), key).source.kind])).toEqual([[true, 'parent'], [world.workdir, 'parent'], [COUNTED, 'own']])
    await expect(thread.configure({ set: { model: PLAIN, yolo: false } })).rejects.toMatchObject({ code: 'YOLO_FOLLOWS_PROJECT' })
    await expect(world.sessions.create({ parentSessionId: project.id, settings: { yolo: false } })).rejects.toMatchObject({ code: 'YOLO_FOLLOWS_PROJECT' })
    expect(thread.task().settings.modelId).toBe('fake-counted')
  })

  it('扩展登记的格子和核心的一样用:校验、落账、进 values 与系统提示;账上有一格没人登记(那只扩展不在了)就写明不起作用,也清得掉', async () => {
    world = await buildWorld({ extensions: [tone] })
    const session = await world.sessions.create({ settings: { tone: ' 轻快 ' } })
    expect(session.task().settings.values).toEqual({ tone: '轻快' })
    expect(session.task().memory.system).toContainEqual({ id: 'tone', text: '语气:轻快' })
    expect(row(session.settingRows(), 'tone')).toEqual({ key: 'tone', label: '语气', value: '轻快', summary: '轻快的', source: { kind: 'own', label: '会话自己填的' }, note: null })
    await session.appendMeta({ type: 'session/configured', data: { set: { gone: 1 }, by: 'user' } })
    expect(row(session.settingRows(), 'gone')).toMatchObject({ value: 1, note: expect.stringContaining('没有人登记') })
    await session.configure({ clear: ['gone'] })
    expect(session.settingRows().some(({ key }) => key === 'gone')).toBe(false)
  })

  it('工作目录和别的格子一起改:正在跑时整条拒,别的格子也不动', async () => {
    world = await buildWorld()
    const other = path.join(world.root, 'other')
    await fs.mkdir(other)
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '!hang' })
    for (let i = 0; i < 400 && !session.status().running; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    await expect(session.configure({ set: { workdir: other, model: COUNTED } })).rejects.toMatchObject({ code: 'SESSION_RUNNING' })
    expect(session.task().settings.modelId).toBe('fake-1')
    session.abort('user')
    await session.idle()
    await session.configure({ set: { workdir: other, model: COUNTED } })
    expect(await configured(session)).toEqual([{ set: { workdir: other, model: COUNTED }, by: 'user' }])
  })
})
