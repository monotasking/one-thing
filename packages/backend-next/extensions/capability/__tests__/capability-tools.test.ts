import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '@onething/backend-next/extension'
import { CapabilityOcrTool, CapabilityWebFetchTool, CapabilityWebSearchTool, type CapabilityToolDeps } from '../capability-tools.js'
import { FileOnDisk } from '../../../toolkit/toolkit-opened-file.js'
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

function ctxIn(root: string, signal: AbortSignal): ToolContext {
  const file = path.join(root, 'page.png')
  const sys = {
    open: () => Promise.resolve(new FileOnDisk(file, file, 'read')),
    fetch: (send: typeof fetch, ...request: Parameters<typeof fetch>) => send(...request),
  }
  return { spaceId: 's1', workdir: root, signal, sys } as unknown as ToolContext
}

describe('capability tools', () => {
  it('web_search 按空间设置的选择解析 provider，并渲染结果', async () => {
    const search = vi.fn(async () => [{ title: 'A', url: 'https://a.example', snippet: 'ha' }])
    const resolve = vi.fn(async () => ({ impl: { search } }))
    const deps: CapabilityToolDeps = {
      registry: { resolve } as unknown as CapabilityToolDeps['registry'],
      ports,
      settings: () => ({ webSearch: 'deepseek', webFetch: 'auto', ocr: 'auto', braveApiKey: '' }),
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
      settings: () => ({ webSearch: 'auto', webFetch: 'auto', ocr: 'auto', braveApiKey: '' }),
    }
    const tool = new CapabilityWebFetchTool(deps)
    const result = await tool.run(tool.parse({ url: 'https://a.example' }), ctx())
    expect(textOf(result)).toContain('# A')
    expect(textOf(result)).toContain('body')
  })

  it('ocr 读本地文件、按空间选择 provider，并逐页渲染', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'capability-ocr-'))
    try {
      await fs.writeFile(path.join(root, 'page.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
      const recognize = vi.fn(async () => ({ pageCount: 2, pages: [{ index: 0, text: '第一页' }, { index: 1, text: '第二页', finishReason: 'stop' as const }] }))
      const deps: CapabilityToolDeps = {
        registry: { resolve: vi.fn(async () => ({ impl: { recognize } })) } as unknown as CapabilityToolDeps['registry'],
        ports,
        settings: () => ({ webSearch: 'auto', webFetch: 'auto', ocr: 'deepseek', braveApiKey: '' }),
      }
      const tool = new CapabilityOcrTool(deps)
      const result = await tool.run(tool.parse({ path: 'page.png' }), ctxIn(root, new AbortController().signal))
      expect(textOf(result)).toContain('[第 1 页]')
      expect(textOf(result)).toContain('第二页')
      expect(recognize).toHaveBeenCalledWith(expect.objectContaining({ filename: 'page.png', mimeType: 'image/png' }))
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it.each([
    ['web_search', 'deepseek'],
    ['web_search', 'brave'],
    ['web_fetch', 'deepseek'],
    ['ocr', 'deepseek'],
  ] as const)('%s（%s）：点停止时立刻断开还没答完的请求', async (toolId, provider) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'capability-abort-'))
    try {
      await fs.writeFile(path.join(root, 'page.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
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
        settings: () => ({ webSearch: provider, webFetch: 'auto', ocr: 'auto', braveApiKey: 'KEY' }),
      }
      const stop = new AbortController()
      const context = ctxIn(root, stop.signal)
      const start = {
        web_search: () => { const tool = new CapabilityWebSearchTool(deps); return tool.run(tool.parse({ query: 'q' }), context) },
        web_fetch: () => { const tool = new CapabilityWebFetchTool(deps); return tool.run(tool.parse({ url: 'https://a.example' }), context) },
        ocr: () => { const tool = new CapabilityOcrTool(deps); return tool.run(tool.parse({ path: 'page.png' }), context) },
      }
      const settled = expect(start[toolId]()).rejects.toThrow(/abort/i)
      await vi.waitFor(() => { expect(sent?.signal).toBe(stop.signal) })
      stop.abort()
      await settled
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it('selectionOf：空与 auto 都算 auto，其他是 pin', () => {
    expect(selectionOf(undefined)).toEqual({ provider: 'auto' })
    expect(selectionOf('auto')).toEqual({ provider: 'auto' })
    expect(selectionOf(' deepseek ')).toEqual({ provider: 'deepseek' })
  })
})
