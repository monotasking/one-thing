import { describe, expect, it } from 'vitest'
import type { BrowserReply } from '@onething/contract/browser'
import { BrowserDesk } from '../browser-desk.js'

const EMPTY: BrowserReply = { tab: null, element: null, tabs: null, page: null, image: null, problem: null }

function rig() {
  const timers: Array<{ fire: () => void; cancelled: boolean }> = []
  const emitted: Array<{ name: string; payload: Record<string, unknown> }> = []
  const desk = new BrowserDesk({
    clock: {
      now: () => 1_000 + emitted.length,
      setTimeout: (callback) => {
        const timer = { fire: callback, cancelled: false }
        timers.push(timer)
        return () => { timer.cancelled = true }
      },
    },
    log: { warn: () => undefined },
    emit: (name, payload) => { emitted.push({ name, payload: payload as Record<string, unknown> }) },
  })
  const requested = () => emitted.filter((event) => event.name === 'browser.requested').at(-1)?.payload
  return { desk, timers, emitted, requested }
}

describe('agent 浏览器的在线表与往返', () => {
  it('没有桌面时答 BROWSER_NO_SHELL', async () => {
    const { desk } = rig()
    expect(desk.hasShell()).toBe(false)
    await expect(desk.ask({ sessionId: 's1', op: 'tabs' })).rejects.toMatchObject({ code: 'BROWSER_NO_SHELL' })
  })

  it('请求推给最近报到的桌面,回执原样交回', async () => {
    const { desk, requested } = rig()
    desk.hello({ clientId: 'old', name: 'a' })
    desk.hello({ clientId: 'new', name: 'b' })
    const pending = desk.ask({ sessionId: 's1', op: 'open', url: 'https://example.com/' })
    const request = requested()
    expect(request).toMatchObject({ clientId: 'new', sessionId: 's1', op: 'open', url: 'https://example.com/', tabId: null })
    const tab = { id: 't1', url: 'https://example.com/', title: 'Example', loading: false, active: false }
    expect(desk.report({ clientId: 'new', requestId: String(request?.requestId), ...EMPTY, tab })).toEqual({ accepted: true })
    expect(await pending).toEqual({ ...EMPTY, tab })
  })

  it('别的桌面冒名回执、或回执晚到,都不收', async () => {
    const { desk, requested, timers } = rig()
    desk.hello({ clientId: 'c1', name: 'a' })
    const pending = desk.ask({ sessionId: 's1', op: 'tabs' })
    const requestId = String(requested()?.requestId)
    expect(desk.report({ clientId: 'intruder', requestId, ...EMPTY })).toEqual({ accepted: false })
    timers[0]?.fire()
    await expect(pending).rejects.toMatchObject({ code: 'BROWSER_TIMEOUT' })
    expect(desk.report({ clientId: 'c1', requestId, ...EMPTY })).toEqual({ accepted: false })
  })

  it('桌面 bye 时它名下的请求当场失败', async () => {
    const { desk } = rig()
    desk.hello({ clientId: 'c1', name: 'a' })
    const pending = desk.ask({ sessionId: 's1', op: 'tabs' })
    desk.bye({ clientId: 'c1' })
    await expect(pending).rejects.toMatchObject({ code: 'BROWSER_NO_SHELL' })
    expect(desk.list()).toEqual([{ clientId: 'c1', name: 'a', online: false, lastSeenAt: expect.any(Number) }])
  })
})
