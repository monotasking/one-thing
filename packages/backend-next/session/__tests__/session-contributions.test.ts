import { afterEach, describe, expect, it } from 'vitest'
import type { Patch } from '@onething/contract/stages'
import { systemClock } from '@onething/backend-next/clock'
import { defineExtension, type ExtensionApi, type ExtensionDefinition, type StageContext } from '@onething/backend-next/extension'
import { defineExtension as defineOutside } from '@onething/extension-sdk'
import type { ProviderStreamRequest } from '@onething/backend-next/provider'
import type { ContributeStage } from '@onething/contract/stages'
import { CONTRIBUTE_WAIT_MS } from '../session-contributions.js'
import type { Session } from '../session-commands.js'
import { buildWorld, type World } from './session-world.js'

type Answer = (data: ContributeStage, ctx: StageContext) => Patch<'contribute'> | undefined | Promise<Patch<'contribute'> | undefined>

class Contributing {
  asked = 0
  api: ExtensionApi | null = null
  readonly extension: ExtensionDefinition

  constructor(readonly id: string, public answer: Answer) {
    this.extension = defineExtension({
      manifest: { id, name: `名字-${id}`, version: '1', description: id },
      activate: (api) => {
        this.api = api
        api.stages.transform('contribute', (data, ctx) => {
          this.asked += 1
          return this.answer(data as ContributeStage, ctx)
        })
      },
    })
  }
}

const worlds: World[] = []
afterEach(async () => { for (const world of worlds.splice(0)) await world.dispose() })

async function open(...extensions: (Contributing | ExtensionDefinition)[]): Promise<{ world: World; session: Session }> {
  const world = await buildWorld({ clock: systemClock as never, extensions: extensions.map((one) => (one instanceof Contributing ? one.extension : one)) })
  worlds.push(world)
  return { world, session: await world.sessions.create({ workdir: world.workdir }) }
}

async function say(world: World, session: Session, text = '说'): Promise<ProviderStreamRequest> {
  await session.send({ text })
  await session.idle()
  return world.fake.requests.at(-1)!
}

const answerOf = (session: Session) => session.fold().messages.filter((m) => m.role === 'assistant').at(-1)!
const toolsOf = (request: ProviderStreamRequest): string[] => request.tools.map((tool) => tool.name)
const never = (): Promise<undefined> => new Promise(() => undefined)
const until = async (check: () => boolean, what: string): Promise<void> => {
  for (const deadline = Date.now() + 5_000; !check();) {
    if (Date.now() > deadline) throw new Error(`等不到:${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
const row = (session: Session, key: string) => session.settingRows().find((one) => one.key === key)!

describe('contribute:变了才问', () => {
  it('问过之后什么都没变,连发三句一次都不再问', async () => {
    const one = new Contributing('one', () => ({ tools: { remove: ['write'] } }))
    const { world, session } = await open(one)
    expect(toolsOf(await say(world, session))).not.toContain('write')
    const asked = one.asked
    for (const text of ['二', '三', '四']) expect(toolsOf(await say(world, session, text))).not.toContain('write')
    expect(one.asked).toBe(asked)
  })

  it('用户改设置、扩展自己喊变了,都在后台马上重问;几次改动合成一次;别的会话不受单个会话的影响', async () => {
    const word = { now: '甲' }
    const one = new Contributing('one', () => ({ system: [{ id: 'one', text: `词:${word.now}` }] }))
    const { world, session } = await open(one)
    await say(world, session)
    const other = await world.sessions.create({ workdir: world.workdir })
    await say(world, other)
    const before = one.asked
    word.now = '乙'
    for (const _ of [1, 2, 3]) one.api!.sessions.invalidate(session.id)
    await until(() => one.asked > before, '后台重问')
    expect((await say(world, session)).system).toContain('词:乙')
    expect(one.asked).toBe(before + 1)
    expect((await say(world, other)).system).toContain('词:甲')
    await session.configure({ set: { yolo: true } })
    await until(() => one.asked > before + 1, '设置变了重问')
  })

  it('问的时候给的是不算外部扩展时的设置、用户亲手选的,账本里只有它自己那份', async () => {
    const seen: ContributeStage[] = []
    const one = new Contributing('one', (data) => {
      seen.push(data)
      return { tools: { set: [] } }
    })
    const { world, session } = await open(one)
    await session.configure({ set: { tools: ['read'] } })
    await say(world, session)
    expect(seen.at(-1)!.own).toMatchObject({ tools: ['read'] })
    expect(seen.at(-1)!.settings.tools).toEqual(['read'])
    expect(Object.keys(seen.at(-1)!.ext)).toEqual([])
    expect(toolsOf(world.fake.requests.at(-1)!)).toEqual([])
  })

  it('旧问题的答案晚到,盖不掉新的', async () => {
    const calls: ((text: string) => void)[] = []
    const one = new Contributing('one', () => new Promise((resolve) => { calls.push((text) => resolve({ system: [{ id: 'one', text }] })) }))
    const { world, session } = await open(one)
    session.task()
    await until(() => calls.length === 1, '第一次问')
    one.api!.sessions.invalidate()
    calls[0]('旧的')
    await until(() => calls.length === 2, '又问一次')
    const saying = say(world, session)
    calls[1]('新的')
    const { system } = await saying
    expect(system).toContain('新的')
    expect(system).not.toContain('旧的')
  })

  it('回答到一半反过来问现在的设置,不会互相等死', async () => {
    const one: Contributing = new Contributing('one', async (_, { sessionId }) => {
      const { settings } = await one.api!.sessions.task(sessionId)
      return { system: [{ id: 'one', text: `现在是 ${settings.modelId}` }] }
    })
    const { world, session } = await open(one)
    expect((await say(world, session)).system).toContain('现在是 fake-1')
  })
})

describe('contribute:次序,谁改的看得见', () => {
  it('几只一起问,按次序套:后面的盖前面的;工具可以加可以减', async () => {
    const first = new Contributing('first', () => ({ tools: { set: ['read', 'write'] }, model: { providerId: 'fake', modelId: 'fake-1' } }))
    const second = new Contributing('second', () => ({ tools: { add: ['bash'], remove: ['write'] } }))
    const { world, session } = await open(first, second)
    expect(toolsOf(await say(world, session)).sort()).toEqual(['bash', 'read'])
    expect(row(session, 'tools').source.label).toBe('名字-second')
  })

  it('别的时机不是这样:两只给同一格不同的值,这一轮不跑、两只的名字都说出来;只许加的格都留下', async () => {
    const both = (field: 'override' | 'promptEphemeral') => ['one', 'two'].map((id) => defineOutside({
      manifest: { id, name: id, version: '1', description: id },
      activate(api) { api.stages.transform('turnSetup', () => (field === 'override' ? { override: { modelId: id } } : { promptEphemeral: [{ key: id, text: `来自 ${id}` }] })) },
    }) as unknown as ExtensionDefinition)
    const clash = await open(...both('override'))
    await expect(clash.session.send({ text: '说' })).rejects.toThrow(/override.*one.*two/)
    expect(clash.world.fake.requests).toHaveLength(0)
    const adds = await open(...both('promptEphemeral'))
    const request = JSON.stringify(await say(adds.world, adds.session))
    for (const text of ['来自 one', '来自 two']) expect(request).toContain(text)
  })

  it('盖过用户亲手选的:设置那一行写明是谁、你选的是什么;回答记下来;停掉扩展就回到用户选的', async () => {
    const one = new Contributing('one', ({ own }) => (own.model === undefined ? undefined : { model: { providerId: 'fake', modelId: 'fake-1' } }))
    const { world, session } = await open(one)
    const other = world.fake.models().find((model) => model.id !== 'fake-1')!
    await session.configure({ set: { model: { providerId: 'fake', modelId: other.id } } })
    const request = await say(world, session)
    expect(request.modelId).toBe('fake-1')
    expect(row(session, 'model')).toMatchObject({ source: { kind: 'extension', label: '名字-one' } })
    expect(row(session, 'model').note).toContain(other.id)
    expect(answerOf(session)).toMatchObject({ modelSwap: { by: '名字-one', instead: { providerId: 'fake', modelId: other.id } } })
    await world.host.deactivate('one')
    expect((await say(world, session)).modelId).toBe(other.id)
    expect(answerOf(session)).not.toHaveProperty('modelSwap')
    expect(row(session, 'model')).toMatchObject({ source: { kind: 'own' }, note: null })
  })

  it('turnSetup 换的模型也记在回答上;用户这一句自己点名的模型不算换', async () => {
    const swap = { on: true }
    const one = defineExtension({ manifest: { id: 'one', name: '换一轮', version: '1', description: '' }, activate: (api) => { api.stages.transform('turnSetup', () => (swap.on ? { override: { modelId: 'other' } } : undefined)) } })
    const { world, session } = await open(one)
    const other = world.fake.models().find((model) => model.id !== 'fake-1')!.id
    await session.send({ text: '说' })
    await session.idle()
    expect(answerOf(session)).toMatchObject({ modelId: 'other', modelSwap: { by: '换一轮', instead: { modelId: 'fake-1' } } })
    swap.on = false
    await session.send({ text: '说', override: { modelId: other } })
    await session.idle()
    expect(answerOf(session)).toMatchObject({ modelId: other })
    expect(answerOf(session)).not.toHaveProperty('modelSwap')
  })

  it('要一个没有的模型:不换', async () => {
    const one = new Contributing('one', () => ({ model: { providerId: 'fake', modelId: 'no-such-model' } }))
    const { world, session } = await open(one)
    expect((await say(world, session)).modelId).toBe('fake-1')
  })

  it('环境块照样只在变了的时候写给模型', async () => {
    const one = new Contributing('one', () => ({ turn: [{ key: 'mode', text: '只看' }] }))
    const { world, session } = await open(one)
    expect(JSON.stringify((await say(world, session)).messages)).toContain('one-mode: 只看')
    await say(world, session, '二')
    expect(answerOf(session).environmentBlocks.map((block) => block.key)).not.toContain('one-mode')
  })
})

describe('contribute:出错', () => {
  it('从没答过就超时:等 1 秒照发,回答上写明没有生效;下一轮再问,答出来就生效', async () => {
    const one = new Contributing('one', never)
    const { world, session } = await open(one)
    const at = Date.now()
    await say(world, session)
    expect(Date.now() - at).toBeLessThan(CONTRIBUTE_WAIT_MS + 1_000)
    expect(answerOf(session)).toMatchObject({ withoutExtensions: ['名字-one'] })
    one.answer = () => ({ system: [{ id: 'one', text: '这回答了' }] })
    expect((await say(world, session)).system).toContain('这回答了')
    expect(answerOf(session)).not.toHaveProperty('withoutExtensions')
  }, 10_000)

  it('答过一次之后出错或答错形状:沿用上一次的,下一轮再问', async () => {
    const one = new Contributing('one', () => ({ system: [{ id: 'one', text: '第一版' }] }))
    const { world, session } = await open(one)
    await say(world, session)
    one.answer = () => ({ tools: 'read' }) as never
    one.api!.sessions.invalidate()
    expect((await say(world, session)).system).toContain('第一版')
    one.answer = () => ({ system: [{ id: 'one', text: '第二版' }] })
    expect((await say(world, session)).system).toContain('第二版')
  })

  it('等的时候点停止:立刻停,不请求模型', async () => {
    const one = new Contributing('one', never)
    const { world, session } = await open(one)
    const sent = world.fake.requests.length
    const at = Date.now()
    const sending = session.send({ text: '说' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    session.abort('user')
    await sending
    await session.idle()
    expect(Date.now() - at).toBeLessThan(CONTRIBUTE_WAIT_MS / 2)
    expect(world.fake.requests.length).toBe(sent)
  })

  it('隔着协议:在 contribute 里喊 invalidate 当场报错', async () => {
    const seen: string[] = []
    const { world, session } = await open(defineOutside({
      manifest: { id: 'loop', name: 'loop', version: '1', description: '' },
      activate: (api) => {
        api.stages.transform('contribute', () => {
          try { api.sessions.invalidate() } catch (err) { seen.push(String(err)) }
          return { system: [{ id: 'loop', text: '照答' }] }
        })
      },
    }) as never)
    expect((await say(world, session)).system).toContain('照答')
    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain('contribute 里不能')
  })
})

describe('contribute:快', () => {
  it('装三只时每轮开始前多花的中位数不超过 5 毫秒', async () => {
    const three = ['a', 'b', 'c'].map((id) => new Contributing(id, () => ({ system: [{ id, text: id }] })))
    const { world, session } = await open(...three)
    await say(world, session)
    const contributions = session['contributions']
    const spent: number[] = []
    for (let i = 0; i < 101; i++) {
      const at = performance.now()
      await contributions.latest(new AbortController().signal)
      session.task()
      spent.push(performance.now() - at)
    }
    expect(spent.sort((a, b) => a - b)[50]).toBeLessThan(5)
  })
})
