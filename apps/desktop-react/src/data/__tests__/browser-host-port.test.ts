import { describe, expect, it } from 'vitest'
import { createHostBrowserPort } from '../browser-host-port'
import type { BrowserResourceEvent } from '../browser-port'
import type { NativeViewPush, NativeViewRequest } from '../../../electron/native-view-protocol'

function fakeBridge() {
  const sent: NativeViewRequest[] = []
  let push: (message: NativeViewPush) => void = () => {}
  return {
    sent,
    send(message: NativeViewRequest) { sent.push(message) },
    on(handler: (message: NativeViewPush) => void) {
      push = handler
      return () => { push = () => {} }
    },
    emit(message: NativeViewPush) { push(message) },
  }
}

describe('browser-host-port —— 新后端下的人用那一半', () => {
  it('`tabs` 读在命名空间坐标上;回执按 requestId 对号', async () => {
    const bridge = fakeBridge()
    const port = createHostBrowserPort(bridge)
    const answer = port.read('browser:@all', 'tabs')
    const request = bridge.sent[0] as Extract<NativeViewRequest, { verb: 'view-read' }>
    expect(request).toMatchObject({ verb: 'view-read', viewId: null, name: 'tabs' })
    bridge.emit({
      kind: 'view-result',
      requestId: request.requestId,
      result: { ok: true, value: { tabs: [{ id: 't1' }] } },
    })
    await expect(answer).resolves.toEqual({ kind: 'ok', value: { tabs: [{ id: 't1' }] } })
    port.dispose()
  })

  it('`back` 打在那一格 tab 上;ok 的那一支折成 text', async () => {
    const bridge = fakeBridge()
    const port = createHostBrowserPort(bridge)
    const answer = port.do('browser:t1', 'back', {})
    const request = bridge.sent[0] as Extract<NativeViewRequest, { verb: 'view-run' }>
    expect(request).toMatchObject({ verb: 'view-run', viewId: 't1', op: 'back', params: {} })
    bridge.emit({ kind: 'view-result', requestId: request.requestId, result: { ok: true, value: 'browser:t1 back' } })
    await expect(answer).resolves.toEqual({ kind: 'ok', text: 'browser:t1 back' })
    port.dispose()
  })

  it('失败带名字与一句人话,不是一次抛到调用方', async () => {
    const bridge = fakeBridge()
    const port = createHostBrowserPort(bridge)
    const answer = port.do('browser:t1', 'navigate', { url: 'file:///etc/passwd' })
    const request = bridge.sent[0] as Extract<NativeViewRequest, { verb: 'view-run' }>
    bridge.emit({
      kind: 'view-result',
      requestId: request.requestId,
      result: { ok: false, error: { name: 'BrowserNavigationRefusedError', message: '只许 http(s)' } },
    })
    await expect(answer).resolves.toEqual({
      kind: 'failed',
      error: { name: 'BrowserNavigationRefusedError', message: '只许 http(s)' },
    })
    port.dispose()
  })

  it('事实按前缀过滤;退订之后不再收', () => {
    const bridge = fakeBridge()
    const port = createHostBrowserPort(bridge)
    const seen: BrowserResourceEvent[] = []
    const off = port.onResourceEvent('browser:', event => seen.push(event))
    bridge.emit({ kind: 'view-event', viewId: 't1', name: 'navigated', payload: { url: 'https://a.test' } })
    bridge.emit({ kind: 'view-event', viewId: '', name: 'opened', payload: {} })
    expect(seen).toEqual([
      { ref: 'browser:t1', event: 'navigated', payload: { url: 'https://a.test' } },
      { ref: 'browser:', event: 'opened', payload: {} },
    ])
    off()
    bridge.emit({ kind: 'view-event', viewId: 't1', name: 'closed', payload: {} })
    expect(seen).toHaveLength(2)
    port.dispose()
  })
})
