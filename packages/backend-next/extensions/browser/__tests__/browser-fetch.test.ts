import { describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import type { BrowserReply } from '@onething/contract/browser'
import type { BrowserAsk } from '../browser-desk.js'
import { BROWSER_FETCH_SESSION, fetchThroughBrowser } from '../browser-fetch.js'

const EMPTY: BrowserReply = { tab: null, element: null, tabs: null, page: null, image: null, problem: null }

describe('替 web_fetch 用浏览器抓一页', () => {
  it('请桌面做 fetch,不挂在任何会话名下,交回整页', async () => {
    const asks: BrowserAsk[] = []
    const fetched = { url: 'https://example.com/app', title: 'App', html: '<html><body>hi</body></html>' }
    const outcome = await fetchThroughBrowser({ ask: (request) => { asks.push(request); return Promise.resolve({ ...EMPTY, fetched }) } }, 'https://example.com/app')
    expect(asks).toEqual([{ sessionId: BROWSER_FETCH_SESSION, op: 'fetch', url: 'https://example.com/app' }])
    expect(outcome).toEqual({ kind: 'page', page: fetched })
  })

  it('桌面报的问题原样交回;没交页面算没加载成', async () => {
    expect(await fetchThroughBrowser({ ask: () => Promise.resolve({ ...EMPTY, problem: 'blocked' }) }, 'https://x.example/')).toEqual({ kind: 'problem', problem: 'blocked' })
    expect(await fetchThroughBrowser({ ask: () => Promise.resolve(EMPTY) }, 'https://x.example/')).toEqual({ kind: 'problem', problem: 'load-failed' })
  })

  it('没有桌面、桌面没按时回执,都变成问题而不是异常', async () => {
    expect(await fetchThroughBrowser({ ask: () => Promise.reject(new ContractError('BROWSER_NO_SHELL', 'gone')) }, 'https://x.example/')).toEqual({ kind: 'problem', problem: 'no-shell' })
    expect(await fetchThroughBrowser({ ask: () => Promise.reject(new ContractError('BROWSER_TIMEOUT', 'slow')) }, 'https://x.example/')).toEqual({ kind: 'problem', problem: 'timeout' })
  })
})
