import { describe, expect, it } from 'vitest'
import type { ListedModel } from '@onething/backend-next/extension'
import { OpencodeProvider } from '../opencode-provider.js'

const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
const refusing: typeof fetch = async (input, init) => {
  requests.push({ url: String(input), headers: new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]), body: JSON.parse(String(init?.body)) as Record<string, unknown> })
  return new Response(JSON.stringify({ error: { message: 'no' } }), { status: 401 })
}
const signal = new AbortController().signal
const send = async (provider: OpencodeProvider, modelId: string, firstId = 'u', params: Record<string, unknown> = {}): Promise<(typeof requests)[number]> => {
  await expect(provider.streamTurn({ modelId, system: '规矩', messages: [{ id: firstId, role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params, signal } as never, { partStart: () => {}, chunk: () => {}, partEnd: () => {} })).rejects.toMatchObject({ status: 401 })
  return requests.at(-1)!
}

describe('opencode', () => {
  it('按型号走各自的原生协议,老的预算制 Claude 与别家都走 Chat', async () => {
    const provider = new OpencodeProvider('k', 'zen', refusing)
    const root = 'https://opencode.ai/inference'
    const urls: Record<string, string> = {}
    for (const id of ['claude-opus-5-6', 'claude-opus-4-5', 'claude-haiku-4-5', 'gpt-6.3-astra', 'grok-4.7', 'gemini-4-argon', 'glm-5.3']) urls[id] = (await send(provider, id)).url
    expect(urls).toEqual({
      'claude-opus-5-6': `${root}/anthropic/v1/messages`, 'claude-opus-4-5': `${root}/openai/v1/chat/completions`, 'claude-haiku-4-5': `${root}/openai/v1/chat/completions`,
      'gpt-6.3-astra': `${root}/openai/v1/responses`, 'grok-4.7': `${root}/openai/v1/responses`,
      'gemini-4-argon': `${root}/google/v1beta/models/gemini-4-argon:streamGenerateContent?alt=sse`, 'glm-5.3': `${root}/openai/v1/chat/completions`,
    })
  })

  it('Go 走订阅地址;换了服务地址就全部走 Chat', async () => {
    expect((await send(new OpencodeProvider('k', 'go', refusing), 'glm-5.3')).url).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions')
    expect((await send(new OpencodeProvider('k', 'zen', refusing, 'http://127.0.0.1:9/v1'), 'claude-opus-5-6')).url).toBe('http://127.0.0.1:9/v1/chat/completions')
  })

  it('每个请求带会话指纹:同一会话不变、不同会话不同,也不把消息 id 原样发出去', async () => {
    const provider = new OpencodeProvider('k', 'go', refusing)
    const keys = [await send(provider, 'glm-5.3', 'first'), await send(provider, 'claude-opus-5-6', 'first'), await send(provider, 'glm-5.3', 'other')].map((request) => request.headers.get('x-opencode-session'))
    expect(keys[0]).toBe(keys[1])
    expect(keys[0]).not.toBe(keys[2])
    expect(keys).not.toContain('first')
    expect(requests.at(-1)!.headers.get('user-agent')).toBe('onething')
  })

  it('Claude 请求带提示缓存标记', async () => {
    expect((await send(new OpencodeProvider('k', 'zen', refusing), 'claude-opus-5-6')).body).toMatchObject({ cache_control: { type: 'ephemeral' }, system: [{ type: 'text', text: '规矩', cache_control: { type: 'ephemeral' } }] })
  })

  it('模型列表只留聊天模型,-free 的不列', async () => {
    const listing: typeof fetch = async () => new Response(JSON.stringify({ data: [
      { id: 'a', type: 'chat', limit: { context: 9, output: 3 }, modalities: { input: ['text/plain', 'image/*'] }, capabilities: { reasoning: { supported: true, effort: ['none', 'low', 'high'], default: { value: 'high' } } } },
      { id: 'b-free', type: 'chat' }, { id: 'c', type: 'image' },
    ] }), { headers: { 'content-type': 'application/json' } })
    expect(await new OpencodeProvider('k', 'zen', listing).listModels(signal)).toEqual([{ id: 'a', contextWindow: 9, maxOutputTokens: 3, inputs: { image: true, document: false }, thinking: { thinks: true, graded: ['low', 'high'], switchable: true, default: 'high' } }])
  })

  const listedBy = (plan: 'zen' | 'go', rows: readonly Record<string, unknown>[]): Promise<readonly ListedModel[] | null> =>
    new OpencodeProvider('k', plan, async () => new Response(JSON.stringify({ data: rows.map((row) => ({ type: 'chat', ...row })) }), { headers: { 'content-type': 'application/json' } })).listModels(signal)

  it('按用量那边标价为 0 的不列,名字不带 -free 也一样;Go 订阅里的 0 元模型照列', async () => {
    const priced = (input: number, output: number): Record<string, unknown> => ({ cost: { text: { input: { price: input }, output: { price: output } } } })
    const rows = [{ id: 'big-pickle', ...priced(0, 0) }, { id: 'paid', ...priced(1, 2) }, { id: 'unpriced' }]
    expect((await listedBy('zen', rows))?.map((model) => model.id)).toEqual(['paid', 'unpriced'])
    expect((await listedBy('go', rows))?.map((model) => model.id)).toEqual(['big-pickle', 'paid', 'unpriced'])
  })

  it('能不能关思考:认清单的 toggle 与 none,Claude 按官方能关的补上,关不掉的不给', async () => {
    const effort = ['low', 'high']
    const thinks = (id: string, reasoning: Record<string, unknown> = { effort }): Record<string, unknown> => ({ id, capabilities: { reasoning: { supported: true, ...reasoning } } })
    const listed = await listedBy('zen', [
      thinks('deepseek-v4.1-flash', { toggle: true, effort }), thinks('minimax-m3', { toggle: true }), thinks('gpt-5.5', { effort: ['none', ...effort] }), thinks('glm-5.3'),
      ...['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5', 'claude-sonnet-5', 'claude-opus-4-8', 'claude-haiku-4-5', 'claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5'].map((id) => thinks(id)),
    ])
    expect(listed?.filter((model) => model.thinking?.switchable === true).map((model) => model.id)).toEqual(['deepseek-v4.1-flash', 'minimax-m3', 'gpt-5.5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5', 'claude-sonnet-5', 'claude-opus-4-8', 'claude-haiku-4-5'])
  })

  it('选了关:Sonnet 5.5 发 between_tools,别的 Claude 发 disabled;走 Chat 的老 Claude 什么都不带,其余发 none', async () => {
    const provider = new OpencodeProvider('k', 'zen', refusing)
    const ids = ['claude-sonnet-5-5', 'claude-opus-5', 'claude-haiku-4-5', 'deepseek-v4.1-flash']
    provider.adoptModelList(ids.map((id) => ({ id, contextWindow: 9_000, maxOutputTokens: 900, pricePerMillionTokens: { input: 1, output: 1 }, thinking: { levels: ['off', 'low', 'high'], default: 'high' }, inputs: { image: false, document: false } })))
    const bodies = []
    for (const id of ids) bodies.push((await send(provider, id, 'u', { thinking: 'off' })).body)
    expect(bodies.map(({ thinking, reasoning_effort }) => ({ thinking, reasoning_effort }))).toEqual([
      { thinking: { type: 'between_tools' } }, { thinking: { type: 'disabled' } }, {}, { reasoning_effort: 'none' },
    ])
  })
})
