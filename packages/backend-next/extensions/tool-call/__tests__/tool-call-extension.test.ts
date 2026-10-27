import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { toolCallContract } from '@onething/contract/tool-call'
import type { ModelMessage } from '@onething/contract/stages'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { toolCallExtension, type ToolCallModelExports } from '../tool-call-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [toolCallExtension] }) })
afterEach(async () => { await world.dispose() })

const MESSAGES: ModelMessage[] = [{ id: 'm', role: 'user', content: [{ kind: 'text', text: '起个标题' }] }]
const AUTO_TITLE = { id: 'auto-title', label: '自动标题' }
const TOOL_REVIEW = { id: 'tool-review', label: '工具前审查' }

function toolCall(): ToolCallModelExports {
  return world.host.exportsOf('tool-call') as ToolCallModelExports
}

describe('工具调用模型扩展', () => {
  it('配了总的 provider / model / 思考档:消费者没单独设时用这一组,params 里带思考档', async () => {
    await world.settings.patch('tool-call', { providerId: 'fake', modelId: 'fake-counted', thinking: 'high' }, 'default')
    const session = await world.sessions.create({ workdir: world.workdir })
    const completion = await toolCall().complete({ consumer: AUTO_TITLE, sessionId: session.id, purpose: 'title', system: 'S', messages: MESSAGES })
    expect(completion.text).toBe('echo(1): 起个标题')
    const request = world.fake.requests.at(-1)
    expect(request?.modelId).toBe('fake-counted')
    expect(request?.params.thinking).toBe('high')
  })

  it('每个消费者可以单独设:标题用自己那组,没单独设的消费者走总的;思考档留 inherit 也走总的', async () => {
    await world.settings.patch('tool-call', {
      providerId: 'fake',
      modelId: 'fake-1',
      thinking: 'off',
      consumers: { 'auto-title': { providerId: 'fake', modelId: 'fake-counted', thinking: 'high' } },
    }, 'default')
    const session = await world.sessions.create({ workdir: world.workdir })

    await toolCall().complete({ consumer: AUTO_TITLE, sessionId: session.id, purpose: 'title', system: 'S', messages: MESSAGES })
    expect(world.fake.requests.at(-1)?.modelId).toBe('fake-counted')
    expect(world.fake.requests.at(-1)?.params.thinking).toBe('high')

    await toolCall().complete({ consumer: TOOL_REVIEW, sessionId: session.id, purpose: 'tool-review', system: 'S', messages: MESSAGES })
    expect(world.fake.requests.at(-1)?.modelId).toBe('fake-1')
    expect(world.fake.requests.at(-1)?.params.thinking).toBe('off')
  })

  it('将来的消费者把覆盖写进 consumers.<id>:不用改扩展就能单独设', async () => {
    await world.settings.patch('tool-call', {
      providerId: 'fake',
      modelId: 'fake-1',
      thinking: 'off',
      consumers: { 'custom-plugin': { providerId: 'fake', modelId: 'fake-counted', thinking: 'medium' } },
    }, 'default')
    const session = await world.sessions.create({ workdir: world.workdir })
    await toolCall().complete({ consumer: { id: 'custom-plugin', label: '自定义插件' }, sessionId: session.id, purpose: 'custom', system: 'S', messages: MESSAGES })
    expect(world.fake.requests.at(-1)?.modelId).toBe('fake-counted')
    expect(world.fake.requests.at(-1)?.params.thinking).toBe('medium')
  })

  it('关掉这只扩展 = 完全不覆盖;两个都留空 = 跟会话模型,但思考档仍生效', async () => {
    await world.settings.patch('tool-call', { enabled: false, providerId: 'fake', modelId: 'fake-counted', thinking: 'high' }, 'default')
    const session = await world.sessions.create({ workdir: world.workdir })
    await toolCall().complete({ consumer: AUTO_TITLE, sessionId: session.id, purpose: 'title', system: 'S', messages: MESSAGES })
    expect(world.fake.requests.at(-1)?.modelId).toBe('fake-1')

    await world.settings.patch('tool-call', { enabled: true, providerId: '', modelId: '', thinking: 'off' }, 'default')
    await toolCall().complete({ consumer: AUTO_TITLE, sessionId: session.id, purpose: 'title', system: 'S', messages: MESSAGES })
    expect(world.fake.requests.at(-1)?.modelId).toBe('fake-1')
    expect(world.fake.requests.at(-1)?.params.thinking).toBe('off')
  })

  it('配了但服务商 / 模型在这个空间里找不到:退回会话模型,不挡这次调用', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await world.settings.patch('tool-call', { providerId: 'ghost', modelId: 'nope', thinking: 'off' }, 'default')
    await toolCall().complete({ consumer: AUTO_TITLE, sessionId: session.id, purpose: 'title', system: 'S', messages: MESSAGES })
    expect(world.fake.requests.at(-1)?.modelId).toBe('fake-1')

    await world.settings.patch('tool-call', { providerId: 'fake', modelId: 'ghost-model', thinking: 'off' }, 'default')
    await toolCall().complete({ consumer: AUTO_TITLE, sessionId: session.id, purpose: 'title', system: 'S', messages: MESSAGES })
    expect(world.fake.requests.at(-1)?.modelId).toBe('fake-1')
  })

  it('没告诉工具调用模型自己是谁:拒绝,不当成匿名调用', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    await expect(toolCall().complete({ sessionId: session.id, purpose: 'title', system: 'S', messages: MESSAGES } as never)).rejects.toThrow(/没有告诉自己是哪个插件/)
  })

  it('契约:登记过的消费者出现在 list;setDefaults / setConsumer 写给工具调用模型,没登记的消费者拒', async () => {
    await world.dispose()
    world = await buildWorld({ http: true, extensions: [toolCallExtension] })
    const address = world.address
    if (address === null) throw new Error('没有 HTTP 地址')
    const client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(toolCallContract)
    const off = toolCall().register({ id: 'demo', label: '演示插件', description: '演示用' })

    let listed = await client.queries.list({ spaceId: 'default' })
    expect(listed.consumers.map((row) => [row.id, row.label, row.effective.source])).toEqual([['demo', '演示插件', 'session']])

    await client.commands.setDefaults({ spaceId: 'default', enabled: true, providerId: 'fake', modelId: 'fake-counted', thinking: 'high' })
    listed = await client.queries.list({ spaceId: 'default' })
    expect(listed.settings).toEqual({ enabled: true, providerId: 'fake', modelId: 'fake-counted', thinking: 'high' })
    expect(listed.consumers[0]?.effective).toMatchObject({ providerId: 'fake', modelId: 'fake-counted', thinking: 'high', source: 'default' })

    const consumer = await client.commands.setConsumer({ spaceId: 'default', consumerId: 'demo', providerId: 'fake', modelId: 'fake-1', thinking: 'low' })
    expect(consumer).toMatchObject({ id: 'demo', override: { providerId: 'fake', modelId: 'fake-1', thinking: 'low' }, effective: { modelId: 'fake-1', thinking: 'low', source: 'consumer' } })

    await expect(client.commands.setConsumer({ spaceId: 'default', consumerId: 'ghost', providerId: '', modelId: '', thinking: 'inherit' })).rejects.toMatchObject({ code: 'TOOL_CALL_CONSUMER_NOT_FOUND' })
    off()
  })


  it('配置指向已停用 / 不存在的服务商或模型时,list 直接当成跟会话模型:provider / model 清空,思考保留', async () => {
    await world.dispose()
    world = await buildWorld({ http: true, extensions: [toolCallExtension] })
    const address = world.address
    if (address === null) throw new Error('没有 HTTP 地址')
    const client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token })).of(toolCallContract)
    toolCall().register({ id: 'demo', label: '演示插件' })
    await world.settings.patch('tool-call', {
      providerId: 'ghost',
      modelId: 'nope',
      thinking: 'high',
      consumers: { demo: { providerId: 'ghost', modelId: 'nope', thinking: 'low' } },
    }, 'default')

    const listed = await client.queries.list({ spaceId: 'default' })
    expect(listed.settings).toEqual({ enabled: true, providerId: '', modelId: '', thinking: 'high' })
    expect(listed.consumers[0]).toMatchObject({
      override: { providerId: '', modelId: '', thinking: 'low' },
      effective: { providerId: '', modelId: '', thinking: 'low', source: 'session' },
    })
  })

})
