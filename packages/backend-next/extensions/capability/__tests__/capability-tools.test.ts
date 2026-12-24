import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '@onething/backend-next/extension'
import { CapabilityWebFetchTool, CapabilityWebSearchTool, type CapabilityToolDeps } from '../capability-tools.js'
import type { CapabilityPorts } from '../capability-types.js'
import { createBuiltinCapabilityRegistry } from '../capability-providers.js'
import { selectionOf } from '../capability-settings.js'

function textOf(result: { readonly text?: unknown; readonly ref?: unknown }): string {
  if (typeof result.text !== 'string') throw new Error('expected inline text')
  return result.text
}

const ports: CapabilityPorts = {
  async credential() { return undefined },
  fetch: () => (() => Promise.reject(new Error('unused'))) as unknown as typeof fetch,
}

function ctx(spaceId = 's1'): ToolContext {
  return { spaceId, signal: new AbortController().signal } as ToolContext
}

describe('capability tools', () => {
  it('web_search 按空间设置的选择解析 provider，并渲染结果', async () => {
    const search = vi.fn(async () => [{ title: 'A', url: 'https://a.example', snippet: 'ha' }])
    const resolve = vi.fn(async () => ({ impl: { search } }))
    const deps: CapabilityToolDeps = {
      registry: { resolve } as unknown as CapabilityToolDeps['registry'],
      ports,
      settings: () => ({ webSearch: 'deepseek', webFetch: 'auto', braveApiKey: '' }),
    }
    const tool = new CapabilityWebSearchTool(deps)
    const result = await tool.run(tool.parse({ query: 'q', count: 3 }), ctx())
    expect(textOf(result)).toContain('[1] A')
    expect(textOf(result)).toContain('https://a.example')
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({
      capabilityId: 'web_search', spaceId: 's1', selection: { provider: 'deepseek' },
    }))
    expect(search).toHaveBeenCalledWith({ query: 'q', count: 3, signal: expect.any(AbortSignal) })
  })

  it('web_fetch 把标题与正文交给模型', async () => {
    const fetchPage = vi.fn(async () => ({ url: 'https://a.example', title: 'A', markdown: 'body' }))
    const deps: CapabilityToolDeps = {
      registry: { resolve: vi.fn(async () => ({ impl: { fetchPage } })) } as unknown as CapabilityToolDeps['registry'],
      ports,
      settings: () => ({ webSearch: 'auto', webFetch: 'auto', braveApiKey: '' }),
    }
    const tool = new CapabilityWebFetchTool(deps)
    const result = await tool.run(tool.parse({ url: 'https://a.example' }), ctx())
    expect(textOf(result)).toContain('# A')
    expect(textOf(result)).toContain('body')
  })

  it.each([
    ['web_search', 'deepseek'],
    ['web_search', 'brave'],
    ['web_fetch', 'deepseek'],
  ] as const)('%s（%s）：点停止时立刻断开还没答完的请求', async (toolId, provider) => {
    let sent: RequestInit | undefined
    const neverAnswers = ((_url: string, init: RequestInit) => {
      sent = init
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => { reject(init.signal?.reason) }, { once: true })
      })
    }) as unknown as typeof fetch
    const deps: CapabilityToolDeps = {
      registry: createBuiltinCapabilityRegistry(),
      ports: { async credential() { return 'KEY' }, fetch: () => neverAnswers },
      settings: () => ({ webSearch: provider, webFetch: 'auto', braveApiKey: 'KEY' }),
    }
    const stop = new AbortController()
    const context = { spaceId: 's1', signal: stop.signal, sys: { fetch: (send: typeof fetch, ...request: Parameters<typeof fetch>) => send(...request) } } as unknown as ToolContext
    const start = {
      web_search: () => { const tool = new CapabilityWebSearchTool(deps); return tool.run(tool.parse({ query: 'q' }), context) },
      web_fetch: () => { const tool = new CapabilityWebFetchTool(deps); return tool.run(tool.parse({ url: 'https://a.example' }), context) },
    }
    const settled = expect(start[toolId]()).rejects.toThrow(/abort/i)
    await vi.waitFor(() => { expect(sent?.signal).toBe(stop.signal) })
    stop.abort()
    await settled
  })

  it('selectionOf：空与 auto 都算 auto，其他是 pin', () => {
    expect(selectionOf(undefined)).toEqual({ provider: 'auto' })
    expect(selectionOf('auto')).toEqual({ provider: 'auto' })
    expect(selectionOf(' deepseek ')).toEqual({ provider: 'deepseek' })
  })
})
