import { describe, expect, it, vi } from 'vitest'
import type { CapabilityPorts, ScriptedPage } from '../../../capability-types.js'
import { PageFetchError } from '../../../capability-web-fetch.js'
import { createBrowserWebFetchProvider } from '../capability-browser-web-fetch.js'

const SHELL = '<html><head><title>壳</title></head><body><div id="root"></div><script src="a.js"></script></body></html>'

function ports(rendered: ScriptedPage | Error, patch: Partial<CapabilityPorts> = {}): CapabilityPorts {
  return {
    credential: () => Promise.resolve(undefined),
    fetch: () => globalThis.fetch,
    publicFetch: globalThis.fetch,
    requirePublic: vi.fn(() => Promise.resolve()),
    hasScriptedPages: () => true,
    scriptedPage: vi.fn(() => (rendered instanceof Error ? Promise.reject(rendered) : Promise.resolve(rendered))),
    ...patch,
  }
}

const signal = new AbortController().signal

describe('web_fetch 的浏览器那一家', () => {
  it('排在本机之后、DeepSeek 之前;没有桌面就不可用', async () => {
    const provider = createBrowserWebFetchProvider()
    expect(provider.priority).toBeLessThan(100)
    expect(provider.priority).toBeGreaterThan(30)
    expect(await provider.isAvailable?.('space', ports(new Error('x'), { hasScriptedPages: () => false }))).toBe(false)
    expect(await provider.isAvailable?.('space', ports(new Error('x'), { hasScriptedPages: undefined }))).toBe(false)
    expect(await provider.isAvailable?.('space', ports(new Error('x')))).toBe(true)
  })

  it('跑完脚本的整页照本机那一套取正文转 Markdown', async () => {
    const html = '<html><head><title>应用</title></head><body><main><h1>标题</h1><p>脚本画出来的正文,有好几句话。这是第二句。</p></main></body></html>'
    const port = ports({ url: 'https://example.com/app', title: '应用', html })
    const page = await createBrowserWebFetchProvider().create('space', port).fetchPage({ url: 'https://example.com/app', signal })
    expect(port.requirePublic).toHaveBeenCalledWith('https://example.com/app')
    expect(page.url).toBe('https://example.com/app')
    expect(page.markdown).toContain('脚本画出来的正文')
  })

  it('网页跳到别处时,最终落脚的网址也要过一遍公网判', async () => {
    const requirePublic = vi.fn((url: string) => (url.includes('intranet') ? Promise.reject(new PageFetchError('internal-address')) : Promise.resolve()))
    const port = ports({ url: 'https://intranet.example.com/', title: '', html: '<p>x</p>' }, { requirePublic })
    await expect(createBrowserWebFetchProvider().create('space', port).fetchPage({ url: 'https://example.com/', signal })).rejects.toMatchObject({ problem: 'internal-address' })
  })

  it('跑完脚本还是空壳,答 no-text(轮到下一家)', async () => {
    const port = ports({ url: 'https://example.com/', title: '壳', html: SHELL })
    await expect(createBrowserWebFetchProvider().create('space', port).fetchPage({ url: 'https://example.com/', signal })).rejects.toMatchObject({ problem: 'no-text' })
  })
})
