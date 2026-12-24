import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { apiSpyContract, type ApiSpyCapture, type ApiSpyCaptureSummary } from '@onething/contract/api-spy'
import { assembleBackend, type Backend } from '../../../backend.js'
import { CaptureStore, captureOf } from '../api-spy-capture.js'
import { apiSpyExtension } from '../api-spy-extension.js'

/**
 * `api-spy` 扩展(2026-12-04):伪装成 OpenAI / Anthropic 的抓包口 + 契约面。
 *
 * 抓包口走真实端口(设置里 `port: 0` 让系统挑),请求用全局 fetch 发,不拿 token;
 * 读回的一侧走主后端的契约客户端(带 token)。量的是:两种线上形状都记得下来、
 * 流式答得出、关掉之后端口不再监听、清空真的清空、界面页能打开。
 */

let root: string
let backend: Backend
let transport: Transport

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-api-spy-'))
  backend = await assembleBackend({
    storeRoot: path.join(root, 'store'),
    extensions: [apiSpyExtension],
    defaults: { providerId: 'fake', modelId: 'fake-1' },
    http: {},
  })
  const address = backend.address()
  if (address === null) throw new Error('后端没在听')
  transport = new Transport({ baseUrl: address.baseUrl, token: address.token })
})

afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const spy = () => new Client(transport).of(apiSpyContract)
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function waitFor<T>(label: string, read: () => Promise<T | undefined>, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) return value
    await sleep(10)
  }
  throw new Error(`超时等待 ${label}`)
}

async function enable(): Promise<string> {
  await backend.settings.patch('api-spy', { enabled: true, port: 0, maxCaptures: 20 })
  const status = await waitFor('观测台开始监听', async () => {
    const now = await spy().queries.status({})
    return now.running ? now : undefined
  })
  if (status.baseUrl === null) throw new Error('监听起来了却没有地址')
  return status.baseUrl
}

describe('抓包口:OpenAI Chat', () => {
  it('不认 token 也收:记下 system、tools 与消息,再答一句已记录', async () => {
    const base = await enable()
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'claude-code/2.0' },
      body: JSON.stringify({
        model: 'claude-sonnet-4',
        stream: false,
        messages: [
          { role: 'system', content: '你是一个测试助手,只答一句话。' },
          { role: 'user', content: '读一下 README。' },
        ],
        tools: [{
          type: 'function',
          function: { name: 'read_file', description: '读取一个文件', parameters: { type: 'object', properties: { path: { type: 'string' } } } },
        }],
      }),
    })
    expect(response.status).toBe(200)
    const reply = await response.json() as { choices: { message: { content: string } }[] }
    expect(reply.choices[0]?.message.content).toContain('已记录这次请求')

    const listed = await spy().queries.captures({})
    expect(listed.items).toHaveLength(1)
    expect(listed.items[0]).toMatchObject({
      protocol: 'openai-chat',
      model: 'claude-sonnet-4',
      stream: false,
      messageCount: 2,
      toolCount: 1,
      systemChars: '你是一个测试助手,只答一句话。'.length,
    })
    const capture = await spy().queries.capture({ id: listed.items[0]!.id })
    expect(capture.system).toBe('你是一个测试助手,只答一句话。')
    expect(capture.tools[0]).toMatchObject({ name: 'read_file', description: '读取一个文件' })
    expect(capture.tools[0]?.inputSchema).toMatchObject({ type: 'object' })
    expect(capture.messages.map((message) => message.role)).toEqual(['system', 'user'])
    expect(capture.headers['user-agent']).toBe('claude-code/2.0')
    expect(capture.rawTruncated).toBe(false)
  })

  it('流式请求回一条 OpenAI 形状的 SSE(含 [DONE])', async () => {
    const base = await enable()
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-x', stream: true, messages: [{ role: 'user', content: '你好' }] }),
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const body = await response.text()
    expect(body).toContain('chat.completion.chunk')
    expect(body).toContain('data: [DONE]')
  })
})

describe('抓包口:Anthropic Messages', () => {
  it('system 是数组、tools 用 input_schema:按块记下来,流式答 message_start / message_stop', async () => {
    const base = await enable()
    const response = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'sk-ant-secret', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4',
        max_tokens: 256,
        stream: true,
        system: [{ type: 'text', text: '先读代码再动手。' }],
        tools: [{ name: 'bash', description: '跑一条命令', input_schema: { type: 'object', properties: { command: { type: 'string' } } } }],
        messages: [
          { role: 'user', content: [{ type: 'text', text: '看看仓库' }] },
          { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'bash', input: { command: 'ls' } }] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'README.md' }] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: [{ type: 'text', text: '截图' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }] }] },
        ],
      }),
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const body = await response.text()
    expect(body).toContain('event: message_start')
    expect(body).toContain('event: message_stop')

    const listed = await spy().queries.captures({})
    expect(listed.items[0]).toMatchObject({ protocol: 'anthropic-messages', stream: true, toolCount: 1, messageCount: 4 })
    const capture = await spy().queries.capture({ id: listed.items[0]!.id })
    expect(capture.system).toBe('先读代码再动手。')
    expect(capture.tools[0]?.name).toBe('bash')
    expect(capture.messages[1]?.blocks[0]).toMatchObject({ kind: 'tool_use', name: 'bash', id: 'toolu_1', json: { command: 'ls' } })
    expect(capture.messages[2]?.blocks[0]).toMatchObject({ kind: 'tool_result', id: 'toolu_1', text: 'README.md' })
    expect(capture.messages[3]?.blocks[0]).toMatchObject({ kind: 'tool_result', id: 'toolu_2', text: '截图\n[图片 image/png]' })
    expect(capture.headers['anthropic-version']).toBe('2023-06-01')
    expect(Object.keys(capture.headers)).not.toContain('x-api-key')
  })

  it('count_tokens 答一个粗估;models 答得出来', async () => {
    const base = await enable()
    const counted = await fetch(`${base}/v1/messages/count_tokens`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude', messages: [{ role: 'user', content: '四个字' }] }),
    })
    expect(counted.status).toBe(200)
    expect(await counted.json()).toMatchObject({ input_tokens: expect.any(Number) })
    const models = await fetch(`${base}/v1/models`)
    expect(models.status).toBe(200)
    expect(await models.json()).toMatchObject({ object: 'list', data: [{ id: 'api-spy' }] })
  })
})

describe('开关、清空、页面', () => {
  it('关掉之后端口不再监听;开着时整页界面可以打开', async () => {
    const base = await enable()
    const page = await fetch(`${base}/`)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    expect(await page.text()).toContain('API 观测台')

    await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }),
    })
    expect((await spy().queries.captures({})).items).toHaveLength(1)

    expect(await spy().commands.setEnabled({ enabled: false })).toEqual({ enabled: false })
    const status = await spy().queries.status({})
    expect(status.running).toBe(false)
    expect(status.baseUrl).toBeNull()
    await expect(fetch(`${base}/v1/models`)).rejects.toThrow()
  })

  it('清空把内存里的抓包清掉(设置与端口不动)', async () => {
    const base = await enable()
    await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }),
    })
    expect((await spy().queries.captures({})).items).toHaveLength(1)
    expect(await spy().commands.clear({})).toEqual({ cleared: 1 })
    expect((await spy().queries.captures({})).items).toHaveLength(0)
    expect((await spy().queries.status({})).running).toBe(true)
  })

  it('没有这一条抓包时 capture 答 NO_SUCH_CAPTURE', async () => {
    await enable()
    await expect(spy().queries.capture({ id: 'nope' })).rejects.toMatchObject({ code: 'NO_SUCH_CAPTURE' })
  })

  it('抓到的请求落盘:重启后端还在;清空也落盘', async () => {
    const base = await enable()
    await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'm',
        messages: [{ role: 'system', content: '会被保存的提示词' }, { role: 'user', content: 'hi' }],
      }),
    })
    const file = backend.storage.pathOf('ext', 'api-spy', 'derived', 'captures.json')
    const persisted = await waitFor('抓到写盘', async () => {
      const text = await fs.readFile(file, 'utf8').catch(() => null)
      return text !== null && text.includes('会被保存的提示词') ? text : undefined
    })
    expect(persisted).toContain('captures')

    const storeRoot = path.join(root, 'store')
    await backend.dispose()
    backend = await assembleBackend({
      storeRoot,
      extensions: [apiSpyExtension],
      defaults: { providerId: 'fake', modelId: 'fake-1' },
      http: {},
    })
    const address = backend.address()
    if (address === null) throw new Error('重启后后端没在听')
    transport = new Transport({ baseUrl: address.baseUrl, token: address.token })
    await waitFor('重启后开始监听', async () => {
      const now = await spy().queries.status({})
      return now.running ? true : undefined
    })

    const listed = await spy().queries.captures({})
    expect(listed.items).toHaveLength(1)
    const capture = await spy().queries.capture({ id: listed.items[0]!.id })
    expect(capture.system).toBe('会被保存的提示词')

    expect(await spy().commands.clear({})).toEqual({ cleared: 1 })
    await waitFor('清空后写盘', async () => {
      const text = await fs.readFile(file, 'utf8').catch(() => null)
      if (text === null) return undefined
      const parsed = JSON.parse(text) as { captures: unknown[] }
      return parsed.captures.length === 0 ? true : undefined
    })
  })
})

describe('memory store 与归一化', () => {
  it('环形表按上限挤掉最旧的,列表与全文读的是同一份', () => {
    const store = new CaptureStore(2)
    for (const id of ['a', 'b', 'c']) {
      store.add(captureOf({
        id, at: 1, protocol: 'openai-chat', raw: '{}', headers: {},
        body: { model: 'm', messages: [{ role: 'user', content: id }] },
      }))
    }
    expect(store.summaries().map((item: ApiSpyCaptureSummary) => item.id)).toEqual(['c', 'b'])
    expect(store.get('a')).toBeUndefined()
    expect(store.size()).toBe(2)
    store.setLimit(1)
    expect(store.size()).toBe(1)
    expect(store.clear()).toBe(1)
    expect(store.size()).toBe(0)
  })

  it('OpenAI 的 tool_calls 与 tool 消息落成 tool_use / tool_result 两个块', () => {
    const capture: ApiSpyCapture = captureOf({
      id: 'x', at: 1, protocol: 'openai-chat', raw: '{}', headers: {},
      body: {
        model: 'm',
        messages: [
          { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', function: { name: 'read_file', arguments: '{"path":"a.ts"}' } }] },
          { role: 'tool', tool_call_id: 'call_1', content: '文件内容' },
        ],
      },
    })
    expect(capture.messages[0]?.blocks[0]).toMatchObject({ kind: 'tool_use', name: 'read_file', id: 'call_1', json: { path: 'a.ts' } })
    expect(capture.messages[1]?.blocks[0]).toMatchObject({ kind: 'tool_result', id: 'call_1', text: '文件内容' })
  })
})
