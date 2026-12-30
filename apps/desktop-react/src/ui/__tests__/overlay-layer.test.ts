import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureBrowserPort } from '../../data/browser-port'
import type { BrowserPort, NativeViewRequest } from '../../data/browser-port'
import { acquireOverlaySurface, overlayContentRect, overlayInkRect, resetOverlaySurfaces } from '../overlay-layer'

function installBridge(overlayLayer: boolean): NativeViewRequest[] {
  const sent: NativeViewRequest[] = []
  const port: BrowserPort = {
    ready: () => Promise.resolve(undefined),
    read: () => Promise.resolve({ kind: 'ok', value: {} }),
    do: () => Promise.resolve({ kind: 'ok', text: '' }),
    onResourceEvent: () => () => undefined,
    nativeView: { overlayLayer, send: m => { sent.push(m) }, on: () => () => undefined },
  }
  configureBrowserPort(port)
  return sent
}

function fakeOpen(): { opened: string[] } {
  const opened: string[] = []
  vi.spyOn(window, 'open').mockImplementation((_url, name) => {
    opened.push(String(name))
    const doc = document.implementation.createHTMLDocument('overlay')
    return { document: doc, closed: false, close: () => undefined } as unknown as Window
  })
  return { opened }
}

afterEach(() => {
  resetOverlaySurfaces()
  configureBrowserPort(undefined)
  vi.restoreAllMocks()
  document.documentElement.style.removeProperty('--overlay-bleed')
  window.localStorage.removeItem('onething.overlayLayer')
})

describe('浮层层:壳这一侧', () => {
  it('主进程没有浮层层 / 开关关着 → null,调用方照旧画进 body', () => {
    installBridge(false)
    expect(acquireOverlaySurface()).toBeNull()
    installBridge(true)
    window.localStorage.setItem('onething.overlayLayer', '0')
    expect(acquireOverlaySurface()).toBeNull()
  })

  it('借一片:按前缀开子窗口、拷样式、root 和壳窗口一样大', () => {
    installBridge(true)
    const { opened } = fakeOpen()
    const style = document.createElement('style')
    style.textContent = '.x{color:red}'
    document.head.appendChild(style)
    const surface = acquireOverlaySurface()!
    expect(opened).toEqual([expect.stringMatching(/^onething-overlay:o\d+$/)])
    const doc = surface.root.ownerDocument
    expect([...doc.head.querySelectorAll('style')].some(s => s.textContent === '.x{color:red}')).toBe(true)
    expect(surface.root.style.width).toBe(`${window.innerWidth}px`)
    style.remove()
    surface.release()
  })

  it('place 多铺一圈阴影、root 反向平移;release 藏起来;还回去的那片下次复用', () => {
    const sent = installBridge(true)
    const { opened } = fakeOpen()
    document.documentElement.style.setProperty('--overlay-bleed', '10px')
    const surface = acquireOverlaySurface()!
    surface.place({ left: 100, top: 50, right: 180, bottom: 80 })
    expect(surface.root.style.transform).toBe('translate(-90px, -40px)')
    expect(sent.at(-1)).toMatchObject({ verb: 'overlay-frame', bounds: { x: 90, y: 40, width: 100, height: 50 }, visible: true })
    surface.release()
    expect(sent.at(-1)).toMatchObject({ verb: 'overlay-frame', visible: false })
    acquireOverlaySurface()!.release()
    expect(opened.length).toBe(1)
  })

  it('跟随档:内容变了才报、一样就不再报;内容清空就藏;停表后不再量', async () => {
    const sent = installBridge(true)
    fakeOpen()
    const surface = acquireOverlaySurface()!
    const frames = () => sent.filter((m) => m.verb === 'overlay-frame')
    const stop = surface.follow()
    // 空的:藏。
    expect(frames().at(-1)).toMatchObject({ visible: false })
    const el = surface.root.ownerDocument.createElement('div')
    el.getBoundingClientRect = () => ({ left: 10, top: 10, right: 50, bottom: 30, width: 40, height: 20 }) as DOMRect
    surface.root.appendChild(el)
    await new Promise((r) => setTimeout(r, 60))
    const shown = frames().filter((m) => 'visible' in m && m.visible)
    expect(shown).toHaveLength(1)
    el.remove()
    await new Promise((r) => setTimeout(r, 60))
    expect(frames().at(-1)).toMatchObject({ visible: false })
    stop()
    const count = frames().length
    surface.root.appendChild(el)
    await new Promise((r) => setTimeout(r, 60))
    expect(frames().length).toBe(count)
    surface.release()
  })

  it('内容矩形不算 root 自己', () => {
    const root = document.createElement('div')
    root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 2000, bottom: 2000, width: 2000, height: 2000 }) as DOMRect
    expect(overlayContentRect(root)).toBeNull()
  })

  it('墨水矩形:子文档里量到的加回平移,就是壳坐标', () => {
    const root = document.createElement('div')
    const el = document.createElement('div')
    root.appendChild(el)
    root.getBoundingClientRect = () => ({ left: -90, top: -40, right: 0, bottom: 0, width: 0, height: 0 }) as DOMRect
    el.getBoundingClientRect = () => ({ left: 10, top: 10, right: 90, bottom: 40, width: 80, height: 30 }) as DOMRect
    expect(overlayInkRect(el, root)).toEqual({ left: 100, top: 50, right: 180, bottom: 80 })
  })
})
