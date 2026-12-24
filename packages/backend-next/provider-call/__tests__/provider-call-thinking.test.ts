import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { modelsContract } from '@onething/contract/models'
import { sessionContract } from '@onething/contract/session'
import { taskContract } from '@onething/contract/task'
import { settingsContract } from '@onething/contract/settings'
import { defineExtension } from '@onething/backend-next/extension'
import type { LogFields, Logger } from '@onething/backend-next/logging'
import { AnthropicMessagesProvider, OpenAIChatProvider, type ModelInfo } from '@onething/backend-next/provider'
import type { ProviderRegistry } from '../provider-call-registry.js'
import { ModelThinking } from '../provider-call-thinking.js'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const clientOf = (w: World) => new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
const models = (w: World) => clientOf(w).of(modelsContract)

function recordingLogger(warnings: Array<{ msg: string; fields: LogFields | undefined }>): Logger {
  const noop = (): void => {}
  const logger: Logger = { debug: noop, info: noop, warn: (msg, fields) => { warnings.push({ msg, fields }) }, error: noop, child: () => logger }
  return logger
}

const WIRE_MODEL = (id: string, levels: ModelInfo['thinking']['levels'], fallback: ModelInfo['thinking']['default']): ModelInfo => ({
  id, contextWindow: 200_000, maxOutputTokens: 8_000, pricePerMillionTokens: { input: 1, output: 2 }, thinking: { levels, default: fallback }, inputs: { image: false, document: false },
})

class WireOpenAI extends OpenAIChatProvider {
  readonly id = 'wire-openai'
  catalog(): readonly ModelInfo[] {
    return [WIRE_MODEL('thinker', ['low', 'medium', 'high'], 'medium')]
  }
}

class WireAnthropic extends AnthropicMessagesProvider {
  readonly id = 'wire-anthropic'
  catalog(): readonly ModelInfo[] {
    return [WIRE_MODEL('switchable', ['off', 'low', 'medium', 'high'], 'high')]
  }
}

function sse(frames: readonly string[]): Response {
  return new Response(frames.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

function wireExtension(bodies: Record<string, Array<Record<string, unknown>>>) {
  const capture = (providerId: string, reply: () => Response): typeof fetch => async (_url, init) => {
    bodies[providerId].push(JSON.parse(String(init?.body)))
    return reply()
  }
  const openaiReply = () => sse([`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: '答' } }] })}\n\n`, 'data: [DONE]\n\n'])
  const anthropicReply = () => sse([
    { type: 'message_start', message: { usage: { input_tokens: 1, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '答' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`))
  return defineExtension({
    manifest: { id: 'wire', name: '线上请求', version: '0', description: '两家走真协议类的服务商,fetch 换成记请求体' },
    activate(api) {
      api.providers.register(new WireOpenAI({ baseUrl: 'https://wire.invalid/v1', apiKey: 'k', fetch: capture('wire-openai', openaiReply), maxRetries: 0 }))
      api.providers.register(new WireAnthropic({ baseUrl: 'https://wire.invalid', apiKey: 'k', fetch: capture('wire-anthropic', anthropicReply), maxRetries: 0 }))
    },
  })
}

describe('models.setThinking', () => {
  it('只收模型声明过的档:声明的落进设置 models 一节并在模型卡上答 configured;没声明的 THINKING_LEVEL_NOT_DECLARED、目录里没有的 MODEL_NOT_FOUND,都不落盘;null 删掉这一行回到缺省', async () => {
    const w = world = await buildWorld({ http: true })
    const api = models(w)
    const table = async () => (await clientOf(w).of(settingsContract).queries.get({ id: 'models' })).value

    const card = await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: 'high' })
    expect(card).toMatchObject({ providerId: 'fake', id: 'fake-counted', thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'off', configured: 'high' } })
    expect(await table()).toEqual({ thinking: { fake: { 'fake-counted': 'high' } } })
    expect((await api.queries.list({})).models.map((model) => [model.id, model.thinking.configured])).toEqual([['fake-1', null], ['fake-counted', 'high']])

    await expect(api.commands.setThinking({ providerId: 'fake', modelId: 'fake-1', level: 'high' })).rejects.toMatchObject({ code: 'THINKING_LEVEL_NOT_DECLARED', details: { levels: ['off'] } })
    await expect(api.commands.setThinking({ providerId: 'fake', modelId: 'ghost', level: 'low' })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    await expect(api.commands.setThinking({ providerId: 'nope', modelId: 'fake-1', level: null })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' })
    await expect(api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: 'ultra' as never })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(await table()).toEqual({ thinking: { fake: { 'fake-counted': 'high' } } })

    expect((await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-1', level: 'off' })).thinking.configured).toBe('off')
    expect((await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: null })).thinking).toEqual({ levels: ['off', 'low', 'medium', 'high'], default: 'off', configured: null })
    expect(await table()).toEqual({ thinking: { fake: { 'fake-1': 'off' } } })
    await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-1', level: null })
    expect(await table()).toEqual({ thinking: {} })
  })

  it('并发改两个模型的档,两行都落盘(读改写排队,后一笔不盖掉前一笔)', async () => {
    const w = world = await buildWorld({ http: true })
    const api = models(w)
    await Promise.all([
      api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: 'low' }),
      api.commands.setThinking({ providerId: 'fake', modelId: 'fake-1', level: 'off' }),
    ])
    expect(w.settings.get('models', 'default')).toEqual({ thinking: { fake: { 'fake-counted': 'low', 'fake-1': 'off' } } })
  })
})

describe('表里的档这个模型没有', () => {
  it('厂商换了档名之后旧值照用:取最近的那一档,同样近取强的;只有开关的模型把强度当开;只有一档的模型不带档', async () => {
    const levelOf = async (levels: ModelInfo['thinking']['levels'], stored: string): Promise<unknown> => {
      const table = new ModelThinking({
        settings: { get: () => ({ thinking: { vendor: { m: stored } } }), patch: async () => undefined },
        providers: { info: () => WIRE_MODEL('m', levels, levels[0]) } as unknown as ProviderRegistry,
        log: recordingLogger([]),
      })
      return table.levelFor('default', 'vendor', 'm')
    }
    expect(await levelOf(['off', 'low', 'high', 'max'], 'medium')).toBe('high')
    expect(await levelOf(['off', 'on'], 'high')).toBe('on')
    expect(await levelOf(['off', 'on'], 'off')).toBe('off')
    expect(await levelOf(['off', 'low', 'medium', 'xhigh'], 'max')).toBe('xhigh')
    expect(await levelOf(['on'], 'high')).toBeNull()
    expect(await levelOf(['off', 'low', 'high'], 'ultra')).toBeNull()
  })
})

describe('思考档位表按空间分', () => {
  it('每个空间一张表:setThinking 带 spaceId 只改那个空间的(不给是 default),list 的 configured 按入参的空间答;会话按自己所在的空间用表;空间删了,它那些删掉的会话查环境答 null(没有表),别的空间改表照常;不在清单的空间 SPACE_NOT_FOUND', async () => {
    const w = world = await buildWorld({ http: true })
    const api = models(w)
    const settings = clientOf(w).of(settingsContract)
    await w.spaces.create({ id: 'work', name: '工作' })
    expect((await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: 'high', spaceId: 'work' })).thinking.configured).toBe('high')
    await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: 'low' })
    const configured = async (spaceId?: string) => (await api.queries.list(spaceId === undefined ? {} : { spaceId })).models.find((model) => model.id === 'fake-counted')?.thinking.configured
    expect([await configured(), await configured('default'), await configured('work')]).toEqual(['low', 'low', 'high'])
    expect((await settings.queries.get({ id: 'models', spaceId: 'work' })).value).toEqual({ thinking: { fake: { 'fake-counted': 'high' } } })
    expect((await settings.queries.get({ id: 'models' })).value).toEqual({ thinking: { fake: { 'fake-counted': 'low' } } })

    const atWork = await w.sessions.create({ spaceId: 'work', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    const atHome = await w.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    expect([atWork.task().settings.thinking, atHome.task().settings.thinking]).toEqual(['high', 'low'])
    await atWork.send({ text: '上班' })
    await atWork.idle()
    expect(w.fake.requests.at(-1)?.params.thinking).toBe('high')
    await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: null, spaceId: 'work' })
    expect([atWork.task().settings.thinking, atHome.task().settings.thinking]).toEqual([null, 'low'])

    await w.spaces.delete('work')
    await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: 'medium' })
    expect(atHome.task().settings.thinking).toBe('medium')
    expect((await clientOf(w).of(taskContract).queries.describe({ id: atWork.id })).settings?.thinking).toBeNull()
    await expect(api.queries.list({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await expect(api.queries.list({ spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await expect(api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: 'low', spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
  })
})

describe('每一轮按模型用表里那一档', () => {
  it('会话与线程用这个模型那一行;表一改开着的会话下一轮就跟;换模型跟新模型那一行,新模型没有行就不带档(模型自带缺省);override 指定的模型用它自己那一行', async () => {
    const w = world = await buildWorld({ http: true })
    const api = models(w)
    await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: 'medium' })
    const session = await w.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    expect(session.task().settings.thinking).toBe('medium')
    await session.send({ text: '一' })
    await session.idle()
    expect(w.fake.requests.at(-1)?.params.thinking).toBe('medium')

    await api.commands.setThinking({ providerId: 'fake', modelId: 'fake-counted', level: 'high' })
    expect(session.task().settings.thinking).toBe('high')
    await session.send({ text: '二' })
    await session.idle()
    expect(w.fake.requests.at(-1)?.params.thinking).toBe('high')

    await clientOf(w).of(sessionContract).commands.configure({ sessionId: session.id, set: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    expect(session.task().settings.thinking).toBeNull()
    await session.send({ text: '三' })
    await session.idle()
    expect(w.fake.requests.at(-1)?.modelId).toBe('fake-1')
    expect(w.fake.requests.at(-1)?.params).not.toHaveProperty('thinking')

    await session.send({ text: '四', override: { providerId: 'fake', modelId: 'fake-counted' } })
    await session.idle()
    expect(w.fake.requests.at(-1)?.modelId).toBe('fake-counted')
    expect(w.fake.requests.at(-1)?.params.thinking).toBe('high')

    const project = await w.sessions.create({ kind: 'project', workdir: w.workdir })
    const thread = await w.sessions.create({ parentSessionId: project.id, settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    expect(thread.task().settings.thinking).toBe('high')
    await thread.send({ text: '线程里' })
    await thread.idle()
    expect(w.fake.requests.at(-1)?.params.thinking).toBe('high')
    expect(project.task().settings.thinking).toBeNull()
  })

  it('编出来的请求带着这一档:OpenAI Chat 协议类发 reasoning_effort,Anthropic Messages 协议类发 adaptive + output_config.effort;没行的模型不定档(Anthropic 缺省会想的只要摘要,好把想的内容拿回来)', async () => {
    const bodies: Record<string, Array<Record<string, unknown>>> = { 'wire-openai': [], 'wire-anthropic': [] }
    const w = world = await buildWorld({ http: true, extensions: [wireExtension(bodies)] })
    const turn = async (providerId: string, modelId: string) => {
      const session = await w.sessions.create({ settings: { model: { providerId, modelId } } })
      await session.send({ text: '想一想' })
      const result = await session.idle()
      expect(result?.outcome).toBe('completed')
      return bodies[providerId].at(-1)!
    }
    const thinkingFields = (body: Record<string, unknown>) => ({ reasoning_effort: body.reasoning_effort, thinking: body.thinking, output_config: body.output_config })

    expect(thinkingFields(await turn('wire-openai', 'thinker'))).toEqual({ reasoning_effort: undefined, thinking: undefined, output_config: undefined })
    expect(thinkingFields(await turn('wire-anthropic', 'switchable'))).toEqual({ reasoning_effort: undefined, thinking: { type: 'adaptive', display: 'summarized' }, output_config: undefined })

    await models(w).commands.setThinking({ providerId: 'wire-openai', modelId: 'thinker', level: 'low' })
    await models(w).commands.setThinking({ providerId: 'wire-anthropic', modelId: 'switchable', level: 'medium' })
    expect((await turn('wire-openai', 'thinker')).reasoning_effort).toBe('low')
    expect(thinkingFields(await turn('wire-anthropic', 'switchable'))).toEqual({ reasoning_effort: undefined, thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'medium' } })

    await models(w).commands.setThinking({ providerId: 'wire-anthropic', modelId: 'switchable', level: 'off' })
    expect((await turn('wire-anthropic', 'switchable')).thinking).toEqual({ type: 'disabled' })
  })

  it('手改设置文件写了模型没声明的档:这一轮照跑、用模型缺省(不带档),同一行只记一条 warn', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-thinking-'))
    await fs.mkdir(path.join(root, 'store'), { recursive: true })
    await fs.writeFile(path.join(root, 'store', 'settings.json'), JSON.stringify({ models: { version: 1, value: { thinking: { fake: { 'fake-counted': 'ultra', 'fake-1': 'high' } } } } }))
    const warnings: Array<{ msg: string; fields: LogFields | undefined }> = []
    const w = world = await buildWorld({ root, http: true, log: recordingLogger(warnings) })
    const session = await w.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    for (const text of ['一', '二']) {
      await session.send({ text })
      expect((await session.idle())?.outcome).toBe('completed')
      expect(w.fake.requests.at(-1)?.params).not.toHaveProperty('thinking')
    }
    expect((await w.sessions.create({ settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })).task().settings.thinking).toBeNull()
    const cards = (await models(w).queries.list({})).models
    await models(w).queries.list({})
    expect(cards.map((card) => [card.id, card.thinking.configured])).toEqual([['fake-1', null], ['fake-counted', null]])
    const undeclared = warnings.filter((warning) => warning.msg === 'thinking level in settings is not declared by the model, using its default').map((warning) => [warning.fields?.modelId, warning.fields?.level])
    expect(undeclared).toEqual([['fake-counted', 'ultra'], ['fake-1', 'high']])
  })
})
