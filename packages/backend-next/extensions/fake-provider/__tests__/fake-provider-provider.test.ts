import { describe, expect, it } from 'vitest'
import type { ProviderSink, ProviderStreamRequest } from '@onething/backend-next/extension'
import { FakeProvider } from '../fake-provider-provider.js'

const clock = { setTimeout: (run: () => void, ms: number) => { const handle = setTimeout(run, ms); return () => clearTimeout(handle) } }

function requestOf(text: string, system: string): ProviderStreamRequest {
  return { modelId: 'fake-1', system, messages: [{ role: 'user', content: [{ kind: 'text', text }] }], tools: [], params: {}, signal: new AbortController().signal } as unknown as ProviderStreamRequest
}

function collect(): { sink: ProviderSink; text: () => string } {
  const parts: string[] = []
  return {
    sink: { partStart: () => {}, chunk: () => {}, partEnd: (_index, content) => { parts.push(content) } },
    text: () => parts.join(''),
  }
}

describe('假服务商的指令', () => {
  it('「!system」把这次请求的 system 原样答出来;别的话照旧回显', async () => {
    const provider = new FakeProvider(clock)
    const system = collect()
    await provider.streamTurn(requestOf('!system', '门规:先说结论。'), system.sink)
    expect(system.text()).toBe('门规:先说结论。')
    const echo = collect()
    await provider.streamTurn(requestOf('你好', '门规:先说结论。'), echo.sink)
    expect(echo.text()).toBe('echo(1): 你好')
  })
})

describe('「!cutoff」:以输出达到上限收场', () => {
  it('「!cutoff <字数>」吐那么多字的数字串、finish length;「!cutoff thinking」只吐思考、一个字正文都没有,推理 token 等于输出 token', async () => {
    const provider = new FakeProvider(clock)
    const kinds: string[] = []
    const cut = collect()
    const cutResult = await provider.streamTurn(requestOf('!cutoff 12', ''), { ...cut.sink, partStart: (_index, kind) => { kinds.push(kind) } })
    expect([cut.text(), cutResult.finish, cutResult.usage.outputTokens, kinds]).toEqual(['012345678901', 'length', 12, ['text']])
    const thoughtKinds: string[] = []
    const thought = collect()
    const thoughtResult = await provider.streamTurn(requestOf('!cutoff thinking', ''), { ...thought.sink, partStart: (_index, kind) => { thoughtKinds.push(kind) } })
    expect(thoughtKinds).toEqual(['reasoning'])
    expect(thoughtResult.finish).toBe('length')
    expect(thoughtResult.usage.reasoningTokens).toBe(thoughtResult.usage.outputTokens)
    expect(thoughtResult.usage.outputTokens).toBe(thought.text().length)
  })
})
