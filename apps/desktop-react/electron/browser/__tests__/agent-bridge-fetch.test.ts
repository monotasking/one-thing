import { describe, expect, it } from 'vitest'
import { AgentBrowserBridge, type AgentTabOps, type BrowserRequest } from '../agent-bridge.js'
import type { AgentFetchOutcome } from '../agent-render.js'

function bridgeWith(fetchPage?: (url: string) => Promise<AgentFetchOutcome>) {
  const touched: string[] = []
  const none = (name: string) => () => { touched.push(name); throw new Error(`不该碰标签:${name}`) }
  const ops = {
    list: () => [], get: () => undefined, open: none('open'), navigate: none('navigate'), back: none('back'), close: none('close'), activate: none('activate'),
    materialize: none('materialize'), evaluate: none('evaluate'), capture: none('capture'), click: none('click'), insertText: none('insertText'), key: none('key'),
    ...(fetchPage === undefined ? {} : { fetchPage }),
  } as unknown as AgentTabOps
  const bridge = new AgentBrowserBridge({
    link: { call: () => Promise.resolve({}), stream: async function* () { /* 不连 */ } },
    ops,
    clientId: 'c1',
    log: { info: () => undefined, warn: () => undefined },
    sleep: () => Promise.resolve(),
  })
  const request: BrowserRequest = { requestId: 'r1', clientId: 'c1', sessionId: 'web_fetch', op: 'fetch', tabId: null, url: 'https://example.com/app', direction: null, ref: null, text: null, replace: null, submit: null, keys: null }
  return { bridge, request, touched }
}

describe('agent 浏览器应答方的 fetch(第三期)', () => {
  it('交给看不见的页面去抓,交回整页,不碰任何一格标签', async () => {
    const page = { url: 'https://example.com/app', title: 'App', html: '<html></html>' }
    const { bridge, request, touched } = bridgeWith(() => Promise.resolve({ kind: 'page', page }))
    expect(await bridge.handle(request)).toMatchObject({ fetched: page, tab: null, page: null, problem: null })
    expect(touched).toEqual([])
  })

  it('抓不成的原因交回给后端;这台桌面不会抓就答 load-failed', async () => {
    const blocked = bridgeWith(() => Promise.resolve({ kind: 'problem', problem: 'blocked' }))
    await expect(blocked.bridge.handle(blocked.request)).rejects.toMatchObject({ problem: 'blocked' })
    const old = bridgeWith()
    await expect(old.bridge.handle(old.request)).rejects.toMatchObject({ problem: 'load-failed' })
  })
})
