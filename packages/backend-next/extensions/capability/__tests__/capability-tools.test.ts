import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '@onething/backend-next/extension'
import { CapabilityWebFetchTool, CapabilityWebSearchTool, type CapabilityToolDeps } from '../capability-tools.js'
import type { CapabilityPorts } from '../capability-types.js'
import { createBuiltinCapabilityRegistry } from '../capability-providers.js'
import { selectionOf } from '../capability-settings.js'
import { SeenLog } from '../capability-seen.js'

function textOf(result: { readonly text?: unknown; readonly ref?: unknown }): string {
  if (typeof result.text !== 'string') throw new Error('expected inline text')
  return result.text
}

const ports: CapabilityPorts = {
  async credential() { return undefined },
  fetch: () => (() => Promise.reject(new Error('unused'))) as unknown as typeof fetch,
  publicFetch: (() => Promise.reject(new Error('unused'))) as typeof fetch,
  async requirePublic() {},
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
      now: () => 0,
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
      ports: { ...ports, async credential() { return 'KEY' }, fetch: () => neverAnswers },
      settings: () => ({ webSearch: provider, webFetch: provider, braveApiKey: 'KEY' }),
      now: () => 0,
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

describe('web_fetch 的浏览器兜底(Agent 浏览器第三期)', () => {
  const SHELL = `<html><head><title>应用</title></head><body><div id="root"></div>${'<script src="x.js"></script>'.repeat(5)}</body></html>`
  const RENDERED = '<html><head><title>应用</title></head><body><main><h1>标题</h1><p>脚本跑完才出来的正文,写了好几句。第二句也在。</p></main></body></html>'

  function fetchCtx() {
    const asked: string[] = []
    const context = {
      spaceId: 's1',
      sessionId: 'sess',
      signal: new AbortController().signal,
      log: { info: () => undefined },
      text: (key: string) => key,
      sys: {
        ask: (question: { kind: string; title: string }) => { asked.push(`${question.kind} ${question.title}`); return Promise.resolve() },
        fetch: (send: typeof fetch, ...request: Parameters<typeof fetch>) => send(...request),
      },
    } as unknown as ToolContext
    return { context, asked }
  }

  it('本机抓回来是要跑脚本的空壳时,auto 换浏览器那一家,同样先过 net_fetch 那一问', async () => {
    const scriptedPage = vi.fn(async (url: string) => ({ url, title: '应用', html: RENDERED }))
    const seen = new SeenLog(() => 0)
    const deps: CapabilityToolDeps = {
      registry: createBuiltinCapabilityRegistry(),
      ports: {
        ...ports,
        publicFetch: (async () => new Response(SHELL, { headers: { 'content-type': 'text/html' } })) as typeof fetch,
        hasScriptedPages: () => true,
        scriptedPage,
      },
      settings: () => ({ webSearch: 'auto', webFetch: 'auto', braveApiKey: '' }),
      now: () => 0,
      seen,
    }
    const { context, asked } = fetchCtx()
    const tool = new CapabilityWebFetchTool(deps)
    const text = textOf(await tool.run(tool.parse({ url: 'https://app.example.com/page' }), context))
    expect(scriptedPage).toHaveBeenCalledWith('https://app.example.com/page', expect.any(AbortSignal))
    expect(text).toContain('脚本跑完才出来的正文')
    expect(asked).toContain('net_fetch fetch https://app.example.com/page')
    expect(seen.textOf('sess')).toContain('脚本跑完才出来的正文')
  })

  it('没有桌面时不试浏览器那一家', async () => {
    const scriptedPage = vi.fn()
    const deps: CapabilityToolDeps = {
      registry: createBuiltinCapabilityRegistry(),
      ports: {
        ...ports,
        publicFetch: (async () => new Response(SHELL, { headers: { 'content-type': 'text/html' } })) as typeof fetch,
        hasScriptedPages: () => false,
        scriptedPage,
      },
      settings: () => ({ webSearch: 'auto', webFetch: 'auto', braveApiKey: '' }),
      now: () => 0,
    }
    const tool = new CapabilityWebFetchTool(deps)
    await tool.run(tool.parse({ url: 'https://app.example.com/page' }), fetchCtx().context).catch(() => undefined)
    expect(scriptedPage).not.toHaveBeenCalled()
  })
})
