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
