import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { systemClock, type Clock } from '@onething/backend-next/clock'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { ON_DEMAND_IDLE_MS } from '../../../extension/extension-on-demand.js'
import { historyCompactExtension } from '../../history-compact/history-compact-extension.js'
import { externalExtension } from '../external-extension.js'
import { bash, processesOf, put, until } from './external-world.js'

const worlds: World[] = []
afterEach(async () => { for (const world of worlds.splice(0)) await world.dispose() })

const quickIdle: Clock = { ...systemClock, setTimeout: (run, ms) => systemClock.setTimeout(run, ms === ON_DEMAND_IDLE_MS ? 400 : ms) }

interface Shape { readonly before?: string; readonly answer?: string; readonly model?: string }

const code = (id: string, { before = '', answer = `yield { type: 'text', text: '答' }`, model = 'chat' }: Shape = {}): string => `import { defineExtension } from '@onething/extension-sdk'
import { appendFileSync, existsSync } from 'node:fs'
const at = (name) => new URL('../../../../../../' + name, import.meta.url)
export default defineExtension({
  manifest: { id: '${id}', name: '${id}', version: '1.0.0', description: '', provides: { provider: { id: '${id}', name: '${id}', needsKey: false, models: [{ id: '${model}', contextWindow: 8000, tools: false }] } } },
  async activate(api) {
    appendFileSync(at('starts'), '.')
    ${before}
    api.provider.answer(async function* () { ${answer} })
    api.stages.answer('compact', { at: null }, () => undefined)
  },
})
`

async function enabled(id: string, shape?: Shape): Promise<World> {
  const world = await buildWorld({ clock: quickIdle as never, extensions: [historyCompactExtension, externalExtension] })
  worlds.push(world)
  await put(world, id, { 'extension.ts': code(id, shape) })
  await bash(world, `extension enable ${id}`, 'allow')
  await until(() => world.providers.has('default', id), '进菜单')
  await until(() => processesOf(id) === 0, '试过就停')
  return world
}

const starts = async (world: World): Promise<number> => (await fs.readFile(path.join(world.root, 'starts'), 'utf8')).length
const picked = async (world: World, id: string, modelId = 'chat') => {
  const session = await world.sessions.create({ workdir: world.workdir })
  await session.configure({ set: { model: { providerId: id, modelId } } })
  return session
}
type Chat = Awaited<ReturnType<typeof picked>>
const say = async (session: Chat, text: string) => {
  await session.send({ text })
  await session.idle()
  return (await session.records()).filter(({ type }) => type === 'run/end').at(-1)!.data as { outcome: string; error?: { message: string } }
}
const said = (session: Chat): string => JSON.stringify(session.fold().messages.at(-1))

describe('选中才启动的服务商扩展', () => {
  it('只启用没有进程;选中就起;没人用就停,再发能重新起来;历史归它管', async () => {
    const world = await enabled('od-one')
    await until(() => processesOf('od-one') === 0, '试过就停')
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { model: { providerId: 'od-one', modelId: 'chat' } } })
    await until(() => processesOf('od-one') === 1, '选中就起')
    await until(() => processesOf('od-one') === 0, '没人用就停')
    expect(world.providers.has('default', 'od-one')).toBe(true)
    for (const text of ['x'.repeat(100_000), '一', '二', '三', '四', '五', '六']) {
      await session.send({ text })
      await session.idle()
      expect((await session.records()).filter(({ type }) => type === 'run/end').at(-1)?.data).toEqual({ runId: expect.any(String) as string, outcome: 'completed' })
    }
    expect((await session.records()).some(({ type }) => type === 'session/compacted')).toBe(false)
    await until(() => processesOf('od-one') === 0, '又停了')
    await expect(session.compactNow()).rejects.toMatchObject({ code: 'HISTORY_KEPT_BY_EXTENSION' })
  }, 60_000)

  it('重启后端:没启动过它,模型就在菜单里;发消息才起', async () => {
    const world = await enabled('od-again')
    expect(await starts(world)).toBe(1)
    const again = await world.reopen()
    worlds.splice(worlds.indexOf(world), 1, again)
    await until(() => again.providers.has('default', 'od-again'), '重启后进菜单')
    expect(await starts(again)).toBe(1)
    expect((await bash(again, 'extension list')).text).toContain('Extension od-again is enabled and loads without errors')
    expect(await say(await picked(again, 'od-again'), '一')).toMatchObject({ outcome: 'completed' })
    expect(await starts(again)).toBe(2)
  }, 40_000)

  it('起不来:这一轮失败并写明原因,自带的压缩不插手,手动压缩也答原因;好了再发就行', async () => {
    const world = await enabled('od-broken', { before: `if (existsSync(at('broken'))) throw new Error('服务连不上')` })
    await fs.writeFile(path.join(world.root, 'broken'), '')
    const session = await picked(world, 'od-broken')
    const ended = await say(session, 'x'.repeat(100_000))
    expect(ended).toMatchObject({ outcome: 'failed', error: { message: expect.stringMatching(/od-broken 没能启动.*服务连不上/) as string } })
    await expect(session.compactNow()).rejects.toMatchObject({ code: 'COMPACT_FAILED', message: expect.stringContaining('服务连不上') as string })
    expect((await session.records()).some(({ type }) => type === 'session/compacted')).toBe(false)
    expect(processesOf('od-broken')).toBe(0)
    await fs.rm(path.join(world.root, 'broken'))
    expect(await say(session, '二')).toMatchObject({ outcome: 'completed' })
  }, 40_000)

  it('还在启动时按停:马上停,不等它', async () => {
    const world = await enabled('od-slow', { before: `if (existsSync(at('slow'))) await new Promise((resolve) => setTimeout(resolve, 5000))` })
    await fs.writeFile(path.join(world.root, 'slow'), '')
    const session = await picked(world, 'od-slow')
    const asked = Date.now()
    const sending = session.send({ text: '一' }).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 200))
    session.abort('user')
    await sending
    await session.idle()
    expect(Date.now() - asked).toBeLessThan(3_000)
    expect((await session.records()).filter(({ type }) => type === 'run/end').at(-1)?.data).toMatchObject({ outcome: 'aborted' })
  }, 40_000)

  it('改了文件:停着也换成新的,菜单跟着变,再发用新的答;停用就从菜单里没了', async () => {
    const world = await enabled('od-edit')
    await put(world, 'od-edit', { 'extension.ts': code('od-edit', { answer: `yield { type: 'text', text: '新版' }`, model: 'chat-2' }) })
    await until(() => world.models.info('default', 'od-edit', 'chat-2') !== null, '菜单换新')
    expect(world.models.info('default', 'od-edit', 'chat')).toBeNull()
    const session = await picked(world, 'od-edit', 'chat-2')
    await say(session, '一')
    expect(said(session)).toContain('新版')
    await put(world, 'od-edit', { 'extension.ts': 'syntax error here' })
    await until(async () => (await bash(world, 'extension list')).text.includes('still running the previous version'), '说得出改坏了')
    expect(await say(session, '二')).toMatchObject({ outcome: 'completed' })
    await bash(world, 'extension disable od-edit')
    expect(world.providers.has('default', 'od-edit')).toBe(false)
    await until(() => processesOf('od-edit') === 0, '停用就停')
  }, 60_000)

  it('起标题用到它:起来答完,没人用再停', async () => {
    const world = await enabled('od-title')
    const context = { sessionId: '', spaceId: 'default', runId: null, providerId: 'od-title', signal: new AbortController().signal }
    const { text } = await world.models.complete({ providerId: 'od-title', modelId: 'chat', purpose: 'title', system: '', messages: [{ id: '1', role: 'user', content: [{ kind: 'text', text: '起个名' }] }] }, context as never)
    expect(text).toBe('答')
    expect(await starts(world)).toBe(2)
    await until(() => processesOf('od-title') === 0, '答完就停')
  }, 40_000)

  it('答得比「没人用」的时间久也不会被停;答到一半退出,这一轮失败,再发重新起', async () => {
    const world = await enabled('od-long', { answer: `await new Promise((resolve) => setTimeout(resolve, 1200)); if (existsSync(at('quit'))) process.exit(3); yield { type: 'text', text: '久' }` })
    const session = await picked(world, 'od-long')
    expect(await say(session, '一')).toMatchObject({ outcome: 'completed' })
    expect(await starts(world)).toBe(2)
    await fs.writeFile(path.join(world.root, 'quit'), '')
    expect(await say(session, '二')).toMatchObject({ outcome: 'failed', error: { message: expect.stringContaining('退出码 3') as string } })
    await fs.rm(path.join(world.root, 'quit'))
    expect(await say(session, '三')).toMatchObject({ outcome: 'completed' })
  }, 40_000)

  it('when 写别家、清单和登记对不上:启用不成,说得出哪里不对', async () => {
    const world = await buildWorld({ clock: quickIdle as never, extensions: [externalExtension] })
    worlds.push(world)
    const good = code('od-wrong')
    for (const [text, reason] of [
      [good.replace('{ at: null }', `{ at: null, when: { provider: 'fake' } }`), 'when 只能写 od-wrong'],
      [good.replace(/api\.provider\.answer\(.*\n/, ''), 'api.provider.answer'],
      [good.replace('models: [{', 'models: [], more: [{'), 'provides.provider 不对'],
      [good.replace('api.stages', `api.providers.register({ id: 'other', name: 'o', models: [{ id: 'm' }], async *stream() {} }); api.stages`), '不能再用 api.providers.register'],
    ]) {
      expect(text).not.toBe(good)
      await put(world, 'od-wrong', { 'extension.ts': text })
      expect((await bash(world, 'extension enable od-wrong', 'allow')).text).toContain(reason)
      expect(world.providers.has('default', 'od-wrong')).toBe(false)
      await bash(world, 'extension disable od-wrong')
    }
  }, 40_000)
})
