import { describe, expect, it } from 'vitest'
import { OverlayLayer, OVERLAY_FRAME_PREFIX } from '../overlay-layer'
import type { OverlayHost, OverlayView } from '../overlay-layer'
import { parseNativeViewRequest } from '../browser/native-view-ipc'

function fakes() {
  const calls: string[] = []
  const views: OverlayView[] = []
  const focusListeners: Array<() => void> = []
  const host: OverlayHost = {
    addChildView: view => { calls.push(`add:${views.indexOf(view)}`) },
    removeChildView: view => { calls.push(`remove:${views.indexOf(view)}`) },
  }
  const layer = new OverlayLayer(host, () => {
    const at = views.length
    let destroyed = false
    const view: OverlayView = {
      webContents: {
        close: () => { destroyed = true; calls.push(`close:${at}`) },
        isDestroyed: () => destroyed,
        on: (_event: 'focus', listener: () => void) => { focusListeners.push(listener) },
      },
      setBounds: b => { calls.push(`bounds:${at}:${b.x},${b.y},${b.width},${b.height}`) },
      setVisible: v => { calls.push(`visible:${at}:${v}`) },
      setBackgroundColor: c => { calls.push(`bg:${at}:${c}`) },
    }
    views.push(view)
    return view
  }, () => { calls.push('refocus-shell') })
  return { calls, layer, views, focusListeners }
}

describe('浮层层:主进程那一侧', () => {
  it('只认 about:blank + 带前缀的名字;别的 window.open 交回调用方', () => {
    const { layer } = fakes()
    expect(layer.decide({ url: 'https://example.com', frameName: `${OVERLAY_FRAME_PREFIX}o0` })).toBeUndefined()
    expect(layer.decide({ url: 'about:blank', frameName: '' })).toBeUndefined()
    expect(layer.decide({ url: 'about:blank', frameName: `${OVERLAY_FRAME_PREFIX}../x` })).toBeUndefined()
    expect(layer.decide({ url: 'about:blank', frameName: `${OVERLAY_FRAME_PREFIX}o0` })?.action).toBe('allow')
  })

  it('建出来就是透明、零大小、不可见,并且挂进窗口', () => {
    const { layer, calls, views } = fakes()
    const allow = layer.decide({ url: 'about:blank', frameName: `${OVERLAY_FRAME_PREFIX}o0` })!
    const contents = allow.createWindow({ webContents: {} })
    expect(contents).toBe(views[0]!.webContents)
    expect(calls).toEqual(['bg:0:#00000000', 'bounds:0:0,0,0,0', 'visible:0:false', 'add:0'])
    // 同一个名字第二次不认(已经有了)。
    expect(layer.decide({ url: 'about:blank', frameName: `${OVERLAY_FRAME_PREFIX}o0` })).toBeUndefined()
  })

  it('显示时先抬到最上、矩形取整;藏起来时零大小', () => {
    const { layer, calls } = fakes()
    layer.decide({ url: 'about:blank', frameName: `${OVERLAY_FRAME_PREFIX}o0` })!.createWindow({})
    calls.length = 0
    layer.frame('o0', { x: 10.4, y: 20.6, width: 99.5, height: 40.2 }, true)
    expect(calls).toEqual(['add:0', 'bounds:0:10,21,100,40', 'visible:0:true'])
    calls.length = 0
    layer.frame('o0', { x: 0, y: 0, width: 0, height: 0 }, false)
    expect(calls).toEqual(['visible:0:false', 'bounds:0:0,0,0,0'])
    calls.length = 0
    layer.frame('nobody', { x: 0, y: 0, width: 5, height: 5 }, true)
    expect(calls).toEqual([])
  })

  it('浮层视图拿到焦点就还给壳(键盘派发都在壳的文档里)', () => {
    const { layer, calls, focusListeners } = fakes()
    layer.decide({ url: 'about:blank', frameName: `${OVERLAY_FRAME_PREFIX}o0` })!.createWindow({})
    calls.length = 0
    focusListeners[0]!()
    expect(calls).toEqual(['refocus-shell'])
  })

  it('dispose 摘掉并关掉每一片,之后不再认新请求', () => {
    const { layer, calls } = fakes()
    layer.decide({ url: 'about:blank', frameName: `${OVERLAY_FRAME_PREFIX}o0` })!.createWindow({})
    calls.length = 0
    layer.dispose()
    layer.dispose()
    expect(calls).toEqual(['remove:0', 'close:0'])
    expect(layer.decide({ url: 'about:blank', frameName: `${OVERLAY_FRAME_PREFIX}o1` })).toBeUndefined()
  })

  it('overlay-frame 载荷逐格校验,认不出就丢', () => {
    expect(parseNativeViewRequest({ verb: 'overlay-frame', overlayId: 'o1', bounds: { x: 1, y: 2, width: 3, height: 4 }, visible: true }))
      .toEqual({ verb: 'overlay-frame', overlayId: 'o1', bounds: { x: 1, y: 2, width: 3, height: 4 }, visible: true })
    expect(parseNativeViewRequest({ verb: 'overlay-frame', overlayId: 'a b', bounds: { x: 1, y: 2, width: 3, height: 4 } })).toBeUndefined()
    expect(parseNativeViewRequest({ verb: 'overlay-frame', overlayId: 'o1', bounds: { x: 'no' } })).toBeUndefined()
  })
})
