import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import type { SettingPresets, SystemPromptMode, ToolResultData } from '@onething/contract/stages'
import { defineExtension, type ExtensionApi, type ExtensionDefinition } from '@onething/backend-next/extension'
import type { ProviderStreamRequest } from '@onething/backend-next/provider'
import { Tool } from '@onething/backend-next/toolkit'
import { agentExtension } from '../../extensions/agent/agent-extension.js'
import { projectInstructionsExtension } from '../../extensions/project-instructions/project-instructions-extension.js'
import { threadsExtension } from '../../extensions/threads/threads-extension.js'
import { workspaceExtension } from '../../extensions/workspace/workspace-extension.js'
import { TASK_CHANGED_SIGNAL, type Session } from '../session-commands.js'
import { buildWorld, type World } from './session-world.js'

const DAY_MS = 24 * 60 * 60 * 1_000

interface Edition {
  version: number
  presets?: SettingPresets
  requiredTools?: readonly string[]
  systemPrompt?: SystemPromptMode
}

const from = { kind: 'preset', label: '手册' }

class Gate {
  private release: () => void = () => {}
  private readonly opened = new Promise<void>((resolve) => { this.release = resolve })
  arrived = false
  open(): void { this.release() }
  pass(): Promise<void> {
    this.arrived = true
    return this.opened
  }
}

class WaitTool extends Tool {
  readonly id = 'wait_gate'
  readonly description = '等测试放行'
  readonly inputSchema = { type: 'object' }
  constructor(private readonly gate: () => Gate) { super() }
  parse(args: unknown): unknown { return args }
  async run(): Promise<ToolResultData> {
    await this.gate().pass()
    return { text: '放行了' }
  }
}

class TellTool extends Tool<{ readonly to: string; readonly text: string }> {
  readonly id = 'tell'
  readonly description = '给另一个会话发一句话'
  readonly inputSchema = { type: 'object' }
  constructor(private readonly api: ExtensionApi) { super() }
  parse(args: unknown): { to: string; text: string } { return z.object({ to: z.string(), text: z.string() }).parse(args) }
  async run({ to, text }: { readonly to: string; readonly text: string }): Promise<ToolResultData> {
    return { text: JSON.stringify(await this.api.sessions.send(to, text)) }
  }
}

class Handbook {
  edition: Edition = { version: 1 }
  gate = new Gate()
  api: ExtensionApi | null = null
  duringTurnSetup: (() => void) | null = null
  assembledFor: string[] = []

  readonly extension = defineExtension({
    manifest: { id: 'handbook', name: '手册', version: '0', description: '把手册现在的版本写进设置、system 与环境块' },
    activate: (api) => {
      this.api = api
      api.tools.register(new WaitTool(() => this.gate))
      api.tools.register(new TellTool(api))
      api.stages.transform('settings', () => {
        const { version, presets = {}, requiredTools = [], systemPrompt } = this.edition
        return { flags: { [`v${version}`]: true }, presets, requiredTools: ['wait_gate', ...requiredTools], ...(systemPrompt === undefined ? {} : { systemPrompt }) }
      })
      api.stages.transform('memory', ({ identity }) => {
        this.assembledFor.push(identity.id)
        return { system: [{ id: 'handbook', text: `手册第 ${this.edition.version} 版` }], turn: [{ key: 'handbook', text: `第 ${this.edition.version} 版` }] }
      })
      api.stages.transform('turnSetup', () => {
        this.duringTurnSetup?.()
        return undefined
      })
    },
  })

  publish(edition: Edition, sessionId?: string): void {
    this.edition = edition
    this.api!.sessions.invalidate(sessionId)
  }
}

const extensionOf = (id: string, activate: ExtensionDefinition['activate'], more: Partial<ExtensionDefinition['manifest']> = {}): ExtensionDefinition =>
  defineExtension({ manifest: { id, name: id, version: '0', description: '', ...more }, activate })

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const environmentTexts = (request: ProviderStreamRequest): string[] =>
  request.messages.filter((m) => m.role === 'system').map((m) => m.content.map((p) => (p.kind === 'text' ? p.text : '')).join(''))
const userTexts = (request: ProviderStreamRequest): string[] =>
  request.messages.filter((m) => m.role === 'user').map((m) => m.content.map((p) => (p.kind === 'text' ? p.text : '')).join(''))
const versionIn = (text: string): number | null => {
  const found = /第 (\d+) 版/.exec(text)
  return found === null ? null : Number(found[1])
}
const systemVersion = (request: ProviderStreamRequest): number | null => versionIn(request.system)
const environmentVersion = (request: ProviderStreamRequest): number | null => environmentTexts(request).map(versionIn).filter((version) => version !== null).at(-1) ?? null
const toolNames = (request: ProviderStreamRequest): string[] => request.tools.map((tool) => tool.name).sort()

async function say(session: Session, text: string): Promise<ProviderStreamRequest> {
  await session.send({ text })
  await session.idle()
  return world!.fake.requests.at(-1)!
}

async function until(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 5_000
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`等不到:${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function withHandbook(extensions: ExtensionDefinition[] = []) {
  const book = new Handbook()
  const w = world = await buildWorld({ extensions: [book.extension, ...extensions] })
  return { book, w }
}

describe('改完马上发:请求带的一定是最新的', () => {
  it('扩展换了内容、通知全部会话或只通知这一个,紧接着发消息:这次请求的 system、环境块都是新的', async () => {
    const { book, w } = await withHandbook()
    const session = await w.sessions.create({ id: 'S' })
    expect(systemVersion(await say(session, '一'))).toBe(1)
    book.publish({ version: 2 })
    const afterAll = await say(session, '二')
    expect([systemVersion(afterAll), environmentVersion(afterAll)]).toEqual([2, 2])
    book.publish({ version: 3 }, 'S')
    const afterOne = await say(session, '三')
    expect([systemVersion(afterOne), environmentVersion(afterOne)]).toEqual([3, 3])
  })

  it('连着换几次再发:只看得到最后一次,中间的版本不会冒出来', async () => {
    const { book, w } = await withHandbook()
    const session = await w.sessions.create({})
    await say(session, '一')
    for (let version = 2; version <= 6; version++) book.publish({ version })
    const request = await say(session, '二')
    expect([systemVersion(request), environmentVersion(request)]).toEqual([6, 6])
    expect(environmentTexts(request)).toHaveLength(2)
  })

  it('扩展换了带的模型、思考档、工具与整份系统提示:下一次请求全部跟着换', async () => {
    const { book, w } = await withHandbook()
    const session = await w.sessions.create({ workdir: w.workdir })
    const before = await say(session, '一')
    expect(before.modelId).toBe('fake-1')
    expect(before.params.thinking).toBeUndefined()
    book.publish({
      version: 2, systemPrompt: { mode: 'replace', text: '只有这一句' }, requiredTools: ['write'],
      presets: { model: { value: { providerId: 'fake', modelId: 'fake-counted' }, from }, thinking: { value: 'high', from }, tools: { value: ['read'], from } },
    })
    const after = await say(session, '二')
    expect({ model: after.modelId, thinking: after.params.thinking, tools: toolNames(after), system: after.system })
      .toEqual({ model: 'fake-counted', thinking: 'high', tools: ['read', 'wait_gate', 'write'], system: '只有这一句' })
  })

  it('用户在会话里改了模型、思考档、工具,改完就发:请求用新的;只清掉一格,只有那一格回到缺省', async () => {
    const { w } = await withHandbook()
    const session = await w.sessions.create({ workdir: w.workdir })
    await say(session, '一')
    await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-counted' }, thinking: 'low', tools: ['read'] } })
    const changed = await say(session, '二')
    expect({ model: changed.modelId, thinking: changed.params.thinking, tools: toolNames(changed) }).toEqual({ model: 'fake-counted', thinking: 'low', tools: ['read', 'wait_gate'] })
    await session.configure({ clear: ['thinking'] })
    const cleared = await say(session, '三')
    expect({ model: cleared.modelId, tools: toolNames(cleared) }).toEqual({ model: 'fake-counted', tools: ['read', 'wait_gate'] })
    expect(cleared.params.thinking).toBeUndefined()
  })

  it('扩展自己的设置一改完就发:扩展读到的是新值,请求里也是', async () => {
    const seenOnChange: string[] = []
    const greeting = extensionOf('greeting', (api) => {
      const now = (): string => api.settings.get<{ word: string }>().word
      api.settings.onChange(() => {
        seenOnChange.push(now())
        api.sessions.invalidate()
      })
      api.stages.transform('memory', () => ({ system: [{ id: 'greeting', text: `称呼:${now()}` }] }))
    }, { settings: { version: 1, scope: 'global', schema: z.object({ word: z.string().default('朋友') }) } })
    const w = world = await buildWorld({ extensions: [greeting] })
    const session = await w.sessions.create({})
    expect((await say(session, '一')).system).toContain('称呼:朋友')
    await w.settings.patch('greeting', { word: '船长' })
    const request = await say(session, '二')
    expect(request.system).toContain('称呼:船长')
    expect(request.system).not.toContain('朋友')
    expect(seenOnChange).toEqual(['船长'])
  })

  it('重试也按最新的组装;关掉后端再开,第一次请求就带得上', async () => {
    const { book, w } = await withHandbook()
    const session = await w.sessions.create({ id: 'S' })
    const { messageId } = await session.send({ text: '一' })
    await session.idle()
    book.publish({ version: 2 })
    await session.retry(messageId)
    await session.idle()
    expect(systemVersion(w.fake.requests.at(-1)!)).toBe(2)
    await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    book.edition = { version: 3 }
    world = await w.reopen()
    const request = await say(await world.sessions.open('S'), '二')
    expect([systemVersion(request), environmentVersion(request), request.modelId]).toEqual([3, 3, 'fake-counted'])
  })
})

describe('一轮之内用同一版', () => {
  it('一轮跑到一半换了内容:这一轮剩下的请求(含插话)照旧用开头那一版,环境块不重发;下一轮才换', async () => {
    const { book, w } = await withHandbook()
    const session = await w.sessions.create({ workdir: w.workdir })
    w.fake.script([{ toolCalls: [{ id: 'w1', name: 'wait_gate', args: {} }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '一' })
    await until(() => book.gate.arrived, '工具开跑')
    book.publish({ version: 2, presets: { model: { value: { providerId: 'fake', modelId: 'fake-counted' }, from }, tools: { value: [], from } } })
    await session.configure({ set: { tools: ['read'] } })
    expect((await session.send({ text: '插一句' })).steered).toBe(true)
    book.gate.open()
    await session.idle()
    const [first, second] = w.fake.requests
    expect(w.fake.requests).toHaveLength(2)
    expect({ system: second.system, model: second.modelId, tools: toolNames(second), environment: environmentTexts(second) })
      .toEqual({ system: first.system, model: first.modelId, tools: toolNames(first), environment: environmentTexts(first) })
    const next = await say(session, '二')
    expect({ version: systemVersion(next), environment: environmentVersion(next), model: next.modelId, tools: toolNames(next) }).toEqual({ version: 2, environment: 2, model: 'fake-counted', tools: ['read', 'wait_gate'] })
  })

  it('开轮的准备还没做完时换了内容:这一轮的 system、环境块与账本记的还是同一版,下一轮用新的', async () => {
    const { book, w } = await withHandbook()
    const session = await w.sessions.create({})
    book.duringTurnSetup = () => {
      book.duringTurnSetup = null
      book.publish({ version: 2 })
    }
    const request = await say(session, '一')
    expect([systemVersion(request), environmentVersion(request)]).toEqual([1, 1])
    const start = (await session.records()).find((r) => r.type === 'run/start')!.data as { environment: { turn: unknown } }
    expect(start.environment.turn).toContainEqual({ key: 'handbook', text: '第 1 版' })
    expect(systemVersion(await say(session, '二'))).toBe(2)
  })

  it('不停地换、不停地发、同时改设置:每一次请求的 system 与环境块都是同一版,版本只往前走', async () => {
    const { book, w } = await withHandbook()
    const session = await w.sessions.create({})
    for (let version = 2; version <= 12; version++) {
      const sent = session.send({ text: `第 ${version} 句` })
      const configured = session.configure({ set: { tools: version % 2 === 0 ? ['read'] : [] } })
      book.publish({ version })
      await Promise.all([sent, configured])
      await session.idle()
    }
    const versions = w.fake.requests.map((request) => [systemVersion(request), environmentVersion(request)])
    expect(versions.length).toBeGreaterThanOrEqual(11)
    expect(versions.filter(([system, environment]) => system !== environment)).toEqual([])
    expect(versions.map(([system]) => system)).toEqual(versions.map(([system]) => system).sort((a, b) => a! - b!))
  })

  it('排在后面的那一轮按它开跑时的内容组装,不按排队那一刻的', async () => {
    const { book, w } = await withHandbook()
    const other = await w.sessions.create({ id: 'C' })
    const session = await w.sessions.create({ id: 'S', workdir: w.workdir })
    w.fake.script([{ toolCalls: [{ id: 'w1', name: 'wait_gate', args: {} }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '一' })
    await until(() => book.gate.arrived, '工具开跑')
    const fromOther = (request: ProviderStreamRequest): boolean => userTexts(request)[0] === '帮我转一句'
    w.fake.respond((request) => {
      if (!fromOther(request)) return undefined
      return request.messages.some((m) => m.role === 'assistant') ? { parts: [{ kind: 'text', text: '转过去了' }] } : { toolCalls: [{ id: 't1', name: 'tell', args: { to: 'S', text: 'C 说的' } }] }
    })
    await say(other, '帮我转一句')
    expect((await session.records()).some((r) => r.type === 'message/user' && r.data.queuedFor !== undefined)).toBe(true)
    book.publish({ version: 2 })
    book.gate.open()
    await session.idle()
    expect(w.fake.requests.filter((request) => !fromOther(request)).map(systemVersion)).toEqual([1, 1, 2])
  })
})

describe('会话之间不串', () => {
  it('几个会话同时发:每次请求只带自己的内容、自己的模型;只通知一个会话,别的会话不重新组装', async () => {
    const perSession = extensionOf('per-session', (api) => {
      api.stages.transform('memory', ({ identity, settings }) => ({ system: [{ id: 'who', text: `我是 ${identity.id},用 ${settings.modelId}` }] }))
    })
    const { book, w } = await withHandbook([perSession])
    const ids = ['A', 'B', 'C', 'D']
    const sessions = await Promise.all(ids.map((id, index) => w.sessions.create({ id, ...(index % 2 === 0 ? {} : { settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } }) })))
    await Promise.all(sessions.map(async (session) => {
      await session.send({ text: `来自 ${session.id}` })
      await session.idle()
    }))
    const said = w.fake.requests.map((request) => {
      const user = userTexts(request).at(-1)
      return `${user}|${/我是 .*/.exec(request.system)?.[0]}|${request.modelId}`
    })
    expect(said.sort()).toEqual(ids.map((id, index) => {
      const model = index % 2 === 0 ? 'fake-1' : 'fake-counted'
      return `来自 ${id}|我是 ${id},用 ${model}|${model}`
    }))
    book.assembledFor = []
    book.publish({ version: 2 }, 'B')
    await until(() => book.assembledFor.length > 0, '重新组装')
    expect([...new Set(book.assembledFor)]).toEqual(['B'])
  })
})

describe('先设置后提示词,两步的合并', () => {
  it('写提示词的扩展看得到最终的设置:别的扩展后加的工具、会话自己选的模型与思考档都算进去了', async () => {
    const seen: unknown[] = []
    const reader = extensionOf('reader', (api) => {
      api.stages.transform('memory', ({ settings }) => {
        seen.push({ model: settings.modelId, thinking: settings.thinking, tools: settings.tools, flags: settings.flags, executor: settings.executor })
        return {}
      })
    })
    const late = extensionOf('late', (api) => { api.stages.transform('settings', () => ({ requiredTools: ['write'], flags: { late: true } })) })
    const { w } = await withHandbook([reader, late])
    const session = await w.sessions.create({ workdir: w.workdir, settings: { tools: ['read'], model: { providerId: 'fake', modelId: 'fake-counted' }, thinking: 'high' } })
    await say(session, '一')
    expect(seen.at(-1)).toEqual({ model: 'fake-counted', thinking: 'high', tools: ['read', 'wait_gate', 'write'], flags: { v1: true, late: true }, executor: 'local' })
  })

  it('几只扩展写的段与块:段按各自的 order 排、块按扩展声明的先后排;后面的扩展看得到前面写了什么', async () => {
    const seen: string[][] = []
    const writer = (id: string, order?: number, after?: string[]) => extensionOf(id, (api) => {
      api.stages.transform('memory', ({ turn }) => {
        if (id === 'third') seen.push(turn.map(({ key }) => key))
        return { system: [{ id, text: `段 ${id}`, ...(order === undefined ? {} : { order }) }], turn: [{ key: id, text: `块 ${id}` }] }
      })
    }, after === undefined ? {} : { stages: { memory: { after } } })
    const w = world = await buildWorld({ extensions: [writer('third', undefined, ['second']), writer('first', 5), writer('second', -5)] })
    const session = await w.sessions.create({})
    const request = await say(session, '一')
    expect(request.system.match(/段 \w+/g)).toEqual(['段 second', '段 third', '段 first'])
    expect(environmentTexts(request)[0].match(/块 \w+/g)).toEqual(['块 second', '块 third', '块 first'])
    expect(seen[0]).toEqual(['second'])
  })
})

describe('扩展出错时', () => {
  it('写提示词的扩展抛错:消息照发,只少它那一段,别的都在;它好了、通知一声之后就回来', async () => {
    let broken = true
    const shaky = extensionOf('shaky', (api) => {
      api.stages.transform('memory', () => {
        if (broken) throw new Error('坏了')
        return { system: [{ id: 'shaky', text: '我好了' }] }
      })
    })
    const { book, w } = await withHandbook([shaky])
    const session = await w.sessions.create({})
    const without = await say(session, '一')
    expect(systemVersion(without)).toBe(1)
    expect(without.system).not.toContain('我好了')
    expect((await session.records()).filter((r) => r.type === 'run/end').map((r) => (r.data as { outcome: string }).outcome)).toEqual(['completed'])
    broken = false
    book.publish({ version: 2 })
    expect((await say(session, '二')).system).toContain('我好了')
  })

  it('改设置的扩展抛错:它带的模型与工具不算,照缺省发;会话自己选的不受影响', async () => {
    let broken = false
    const presets = extensionOf('presets', (api) => {
      api.stages.transform('settings', () => {
        if (broken) throw new Error('坏了')
        return { presets: { model: { value: { providerId: 'fake', modelId: 'fake-counted' }, from }, thinking: { value: 'high' as const, from } } }
      })
    })
    const { book, w } = await withHandbook([presets])
    const plain = await w.sessions.create({})
    const picky = await w.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' }, thinking: 'low' } })
    expect((await say(plain, '一')).modelId).toBe('fake-counted')
    broken = true
    book.publish({ version: 2 })
    const fallen = await say(plain, '二')
    expect({ model: fallen.modelId, version: systemVersion(fallen) }).toEqual({ model: 'fake-1', version: 2 })
    const own = await say(picky, '一')
    expect({ model: own.modelId, thinking: own.params.thinking }).toEqual({ model: 'fake-counted', thinking: 'low' })
  })

  it('两只扩展抢着写同一格:发消息当场报错、不请求模型,不会挑一个凑合发', async () => {
    let fighting = false
    const fighter = (id: string) => extensionOf(id, (api) => {
      api.stages.transform('settings', () => (fighting ? { executor: id } : {}))
    })
    const { book, w } = await withHandbook([fighter('left'), fighter('right')])
    const session = await w.sessions.create({})
    await say(session, '一')
    fighting = true
    book.publish({ version: 2 })
    await expect(session.send({ text: '二' })).rejects.toThrow(/left|right/)
    expect(w.fake.requests).toHaveLength(1)
    expect(session.busy()).toBe(false)
    fighting = false
    book.publish({ version: 3 })
    expect(systemVersion(await say(session, '三'))).toBe(3)
  })
})

describe('界面看到的', () => {
  it('收到「变了」的信号时再去读,读到的就是新的;内容没变就不发信号', async () => {
    const { book, w } = await withHandbook()
    const session = await w.sessions.create({ id: 'S' })
    await session.requestPreview()
    const readOnSignal: Array<Promise<number | null>> = []
    const off = w.signals.on(TASK_CHANGED_SIGNAL, () => { readOnSignal.push((async () => versionIn((await session.requestPreview()).system))()) })
    book.publish({ version: 2 })
    await until(() => readOnSignal.length > 0, '信号')
    expect(await Promise.all(readOnSignal)).toEqual([2])
    await session.requestPreview()
    await session.requestPreview()
    expect(readOnSignal).toHaveLength(1)
    off()
  })

  it('改设置的答复里就是改完的值;请求预览与说明来源同下一次真发出去的一致', async () => {
    const { book, w } = await withHandbook()
    const session = await w.sessions.create({ workdir: w.workdir })
    await say(session, '一')
    book.publish({ version: 2 })
    const { settingRows } = await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-counted' }, thinking: 'low' } })
    expect(Object.fromEntries(settingRows.filter(({ key }) => key === 'model' || key === 'thinking').map(({ key, value }) => [key, value]))).toEqual({ model: { providerId: 'fake', modelId: 'fake-counted' }, thinking: 'low' })
    const preview = await session.requestPreview()
    const sources = await session.memorySources()
    const request = await say(session, '二')
    expect(preview.system).toBe(request.system)
    expect(preview.environment).toBe(environmentTexts(request).at(-1))
    expect(preview.tools.map(({ name }) => name).sort()).toEqual(toolNames(request))
    expect(sources.system.map(({ text }) => text).every((text) => request.system.includes(text))).toBe(true)
  })
})

describe('内置扩展:变了马上发', () => {
  it('过了午夜第一句话就带新日期;改了会话自己的说明,下一句就用;AGENTS.md 改了,读到之后下一句就用', async () => {
    const w = world = await buildWorld({ extensions: [agentExtension, workspaceExtension, projectInstructionsExtension] })
    const manual = path.join(w.workdir, 'AGENTS.md')
    await fs.writeFile(manual, '旧规矩')
    const session = await w.sessions.create({ workdir: w.workdir })
    await until(async () => (await session.requestPreview()).system.includes('旧规矩'), '读到 AGENTS.md')
    const dateOf = (request: ProviderStreamRequest): string | undefined => environmentTexts(request).join('\n').match(/^date: .+$/gm)?.at(-1)
    const today = dateOf(await say(session, '一'))
    w.clock.advance(DAY_MS)
    const tomorrow = dateOf(await say(session, '二'))
    expect(today).toMatch(/^date: \d/)
    expect(tomorrow).not.toBe(today)
    await session.configure({ set: { system: '只说一个字' } })
    const own = await say(session, '三')
    expect(own.system).toContain('只说一个字')
    expect(own.system).toContain('旧规矩')
    await fs.writeFile(manual, '新规矩')
    await until(async () => (await session.requestPreview()).system.includes('新规矩'), '读到改过的 AGENTS.md')
    const updated = await say(session, '四')
    expect(updated.system).toContain('新规矩')
    expect(updated.system).not.toContain('旧规矩')
  })

  it('项目里新开一条线程,项目的下一句就认得它;线程改名、线程删掉,也是下一句就跟上', async () => {
    const w = world = await buildWorld({ extensions: [agentExtension, threadsExtension, workspaceExtension] })
    const project = await w.sessions.create({ kind: 'project', workdir: w.workdir })
    const latestNames = async (text: string): Promise<string> => environmentTexts(await say(project, text)).filter((block) => block.includes('names:')).at(-1) ?? ''
    await say(project, '一')
    const thread = await w.sessions.create({ parentSessionId: project.id, title: '写说明' })
    expect(await latestNames('二')).toContain('写说明')
    await w.sessions.rename(thread.id, '写手册', 'user')
    expect(await latestNames('三')).toContain('写手册')
    await w.sessions.delete(thread.id)
    expect(await latestNames('四')).not.toContain('写手册')
  })
})
