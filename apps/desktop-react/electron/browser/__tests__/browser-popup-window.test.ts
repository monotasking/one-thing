/**
 * **登录弹窗 = 浮在主窗口上方的小窗口**(12-31,用户拍定「做成浮动小窗」;判词在
 * `popup-window.ts` 的文件头)。
 *
 * 钉三件事:带尺寸开的弹窗交给小窗、agent 身份的照旧进 tab;同名的第二扇顶替第一扇
 * (谷歌被 COOP 切开后拆成两扇的那个病);标题永远以域名打头。真窗口长什么样要在 Mac 上看。
 * 一条 `import … from 'electron'` 都没有(与同目录别的用例同一条结构判据)。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserSessionPolicy } from '../session-policy.js'
import { BrowserService } from '../service.js'
import type { WindowOpenResponse } from '../tab.js'
import {
  POPUP_DEFAULT_SIZE,
  PopupWindows,
  popupSizeFromFeatures,
  popupTitle,
  type PopupOpenDetails,
  type PopupOpenResponse,
  type PopupRect,
} from '../popup-window.js'

type Listener = (...args: unknown[]) => void

function fakeWindow(id: number, url = 'https://accounts.google.test/gsi/select', title = '') {
  const listeners = new Map<string, Listener[]>()
  const windowListeners = new Map<string, Listener[]>()
  const state = {
    url, title, destroyed: false, windowTitle: '', bounds: { x: 10, y: 20, width: 500, height: 600 } as PopupRect,
    handler: undefined as ((d: PopupOpenDetails) => PopupOpenResponse) | undefined,
  }
  const emit = (map: Map<string, Listener[]>, event: string, ...args: unknown[]) => {
    for (const listener of map.get(event) ?? []) listener(...args)
  }
  const window = {
    id,
    state,
    webContents: {
      on: (event: string, listener: Listener) => { listeners.set(event, [...(listeners.get(event) ?? []), listener]) },
      getURL: () => state.url,
      getTitle: () => state.title,
      setWindowOpenHandler: (handler: (d: PopupOpenDetails) => PopupOpenResponse) => { state.handler = handler },
    },
    emit: (event: string, ...args: unknown[]) => emit(listeners, event, ...args),
    isDestroyed: () => state.destroyed,
    close: vi.fn(() => {
      if (state.destroyed) return
      state.destroyed = true
      emit(windowListeners, 'closed')
    }),
    focus: () => {},
    setTitle: (t: string) => { state.windowTitle = t },
    getBounds: () => state.bounds,
    setBounds: (b: Partial<PopupRect>) => { state.bounds = { ...state.bounds, ...b } },
    on: (event: string, listener: Listener) => { windowListeners.set(event, [...(windowListeners.get(event) ?? []), listener]) },
  }
  return window
}

const parent = { isDestroyed: () => false, getBounds: () => ({ x: 100, y: 50, width: 1400, height: 900 }) }

describe('浮动小窗:尺寸、位置、标题', () => {
  it('只认 width / height;缺了用缺省大小', () => {
    expect(popupSizeFromFeatures('width=400,height=500,left=9999,top=-50')).toEqual({ width: 400, height: 500 })
    expect(popupSizeFromFeatures(undefined)).toEqual(POPUP_DEFAULT_SIZE)
    expect(popupSizeFromFeatures('width=abc')).toEqual(POPUP_DEFAULT_SIZE)
  })

  it('放在主窗口正中,而且不会比主窗口还大', () => {
    const popups = new PopupWindows({ parent })
    const options = popups.windowOptions('width=400,height=500')
    expect(options).toMatchObject({ width: 400, height: 500, x: 100 + 500, y: 50 + 200, parent, show: true })
    const huge = popups.windowOptions('width=5000,height=5000')
    expect(huge.width).toBe(1360)
    expect(huge.height).toBe(860)
  })

  it('标题以域名打头,页面改不了那一段', () => {
    expect(popupTitle('https://accounts.google.test/x', 'Sign in')).toBe('accounts.google.test — Sign in')
    expect(popupTitle('https://accounts.google.test/x', '')).toBe('accounts.google.test')
    expect(popupTitle('about:blank', '')).toBe('Popup')
  })
})

describe('浮动小窗:收下、接线、同名合并', () => {
  it('收下时就把标题换成域名打头;页面改标题被拦下、改成我们的写法', () => {
    const popups = new PopupWindows({ parent })
    const win = fakeWindow(1, 'https://accounts.google.test/select', 'One moment')
    popups.adopt(win as never, { openerTabId: 't1', openerKey: 't1', profile: 'default' })
    expect(win.state.windowTitle).toBe('accounts.google.test — One moment')

    const event = { preventDefault: vi.fn() }
    win.state.title = 'Choose an account'
    win.emit('page-title-updated', event, 'Choose an account')
    expect(event.preventDefault).toHaveBeenCalled()
    expect(win.state.windowTitle).toBe('accounts.google.test — Choose an account')
  })

  it('导航照 tab 的白名单走:file: 之类被拦', () => {
    const popups = new PopupWindows({ parent })
    const win = fakeWindow(1)
    popups.adopt(win as never, { openerTabId: 't1', openerKey: 't1', profile: 'default' })
    const blocked = { preventDefault: vi.fn() }
    win.emit('will-navigate', blocked, 'file:///etc/passwd')
    expect(blocked.preventDefault).toHaveBeenCalled()
    const allowed = { preventDefault: vi.fn() }
    win.emit('will-navigate', allowed, 'https://accounts.google.test/next')
    expect(allowed.preventDefault).not.toHaveBeenCalled()
  })

  it('⌘W 关这一扇', () => {
    const popups = new PopupWindows({ parent })
    const win = fakeWindow(1)
    popups.adopt(win as never, { openerTabId: 't1', openerKey: 't1', profile: 'default' })
    const event = { preventDefault: vi.fn() }
    win.emit('before-input-event', event, { type: 'keyDown', key: 'w', meta: true })
    expect(win.close).toHaveBeenCalled()
    expect(popups.count).toBe(0)
  })

  it('同一个开它的人、同一个窗口名的第二扇:顶替第一扇的位置,第一扇关掉', () => {
    const log = { info: vi.fn() }
    const popups = new PopupWindows({ parent, log })
    const first = fakeWindow(1, 'https://accounts.google.test/gsi/select')
    first.state.bounds = { x: 300, y: 200, width: 450, height: 550 }
    popups.adopt(first as never, { openerTabId: 't1', openerKey: 't1', frameName: 'gsiwin', profile: 'default' })
    const second = fakeWindow(2, 'https://accounts.google.test/v3/signin/accountchooser')
    popups.adopt(second as never, { openerTabId: 't1', openerKey: 't1', frameName: 'gsiwin', profile: 'default' })

    expect(first.close).toHaveBeenCalled()
    expect(second.close).not.toHaveBeenCalled()
    expect(second.state.bounds).toEqual({ x: 300, y: 200, width: 450, height: 550 })
    expect(popups.count).toBe(1)
    expect(log.info).toHaveBeenCalledWith('browser popup window merged', { closed: 1, kept: 2 })
  })

  it('没名字的、名字不同的、开它的人不同的:各开各的', () => {
    const popups = new PopupWindows({ parent })
    const a = fakeWindow(1); const b = fakeWindow(2); const c = fakeWindow(3); const d = fakeWindow(4)
    popups.adopt(a as never, { openerTabId: 't1', openerKey: 't1', profile: 'default' })
    popups.adopt(b as never, { openerTabId: 't1', openerKey: 't1', profile: 'default' })
    popups.adopt(c as never, { openerTabId: 't1', openerKey: 't1', frameName: 'x', profile: 'default' })
    popups.adopt(d as never, { openerTabId: 't2', openerKey: 't2', frameName: 'x', profile: 'default' })
    expect([a, b, c, d].some(w => w.close.mock.calls.length > 0)).toBe(false)
    expect(popups.count).toBe(4)
  })

  it('弹窗自己关掉之后,同名再开不会去关一扇已经没了的窗', () => {
    const popups = new PopupWindows({ parent })
    const first = fakeWindow(1)
    popups.adopt(first as never, { openerTabId: 't1', openerKey: 't1', frameName: 'g', profile: 'default' })
    first.close()
    first.close.mockClear()
    const second = fakeWindow(2)
    popups.adopt(second as never, { openerTabId: 't1', openerKey: 't1', frameName: 'g', profile: 'default' })
    expect(first.close).not.toHaveBeenCalled()
    expect(popups.count).toBe(1)
  })

  it('弹窗里再开:带尺寸的再开一扇小窗,普通新窗口交回 tab,开太快的拒', () => {
    const openTab = vi.fn()
    let admit = true
    const popups = new PopupWindows({ parent, openTab, admit: () => admit })
    const win = fakeWindow(7)
    popups.adopt(win as never, { openerTabId: 't1', openerKey: 't1', profile: 'work' })

    const nested = win.state.handler!({ url: 'https://appleid.test/auth', disposition: 'new-window', features: 'width=300,height=400' })
    expect(nested).toMatchObject({ action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: { width: 300, height: 400 } })

    expect(win.state.handler!({ url: 'https://help.test/', disposition: 'foreground-tab' })).toEqual({ action: 'deny' })
    expect(openTab).toHaveBeenCalledWith('t1', 'https://help.test/', false, 'work')

    expect(win.state.handler!({ url: 'mailto:a@b.c', disposition: 'new-window' })).toEqual({ action: 'deny' })
    admit = false
    expect(win.state.handler!({ url: 'https://appleid.test/auth', disposition: 'new-window' })).toEqual({ action: 'deny' })

    // Electron 建好嵌套那扇:开它的人记成这扇弹窗,同名合并按它算。
    const child = fakeWindow(8)
    win.emit('did-create-window', child, { frameName: 'apple' })
    expect(popups.count).toBe(2)
  })

  it('宿主拆除时全关;拆除之后再来的当场关掉', () => {
    const popups = new PopupWindows({ parent })
    const a = fakeWindow(1)
    popups.adopt(a as never, { openerTabId: 't1', openerKey: 't1', profile: 'default' })
    popups.dispose()
    expect(a.close).toHaveBeenCalled()
    const late = fakeWindow(2)
    popups.adopt(late as never, { openerTabId: 't1', openerKey: 't1', profile: 'default' })
    expect(late.close).toHaveBeenCalled()
  })
})

describe('service:哪种弹窗进小窗、哪种进 tab', () => {
  let store: string
  beforeEach(() => { store = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-popup-window-')) })
  afterEach(() => { fs.rmSync(store, { recursive: true, force: true }) })

  function build() {
    const handlers: ((d: { url: string; disposition?: string; frameName?: string; features?: string }) => WindowOpenResponse)[] = []
    const createdWindows: ((window: unknown, details: { frameName?: string }) => void)[] = []
    const popups = new PopupWindows({ parent })
    const adoptSpy = vi.spyOn(popups, 'adopt')
    const observer = {
      onOpened: vi.fn(), onClosed: vi.fn(), onNavigated: vi.fn(), onLoading: vi.fn(),
      onMaterialized: vi.fn(), onDematerialized: vi.fn(), onFind: vi.fn(), onSpawned: vi.fn(), onSpawnBlocked: vi.fn(),
    }
    const sessionPolicy = new BrowserSessionPolicy(() => ({
      getUserAgent: () => 'X Electron/1 Y', setUserAgent: () => {},
      setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {},
      clearStorageData: () => Promise.resolve(),
    }))
    const fakeContents = () => ({
      on: (event: string, listener: (...a: unknown[]) => void) => {
        if (event === 'did-create-window') createdWindows.push(listener as never)
      },
      setWindowOpenHandler: (h: (typeof handlers)[number]) => { handlers.push(h) },
      loadURL: async () => {}, reload: () => {}, stop: () => {}, focus: () => {}, close: () => {},
      isDestroyed: () => false, executeJavaScript: async () => '',
      capturePage: async () => ({ isEmpty: () => true, toDataURL: () => '' }),
      findInPage: () => 1, stopFindInPage: () => {},
      navigationHistory: { canGoBack: () => false, canGoForward: () => false, goBack: () => {}, goForward: () => {} },
    })
    const service = new BrowserService({
      sessionPolicy,
      tabsPath: path.join(store, 'browser', 'tabs.json'),
      persistDelayMs: 0,
      createView: () => ({ webContents: fakeContents(), setBounds: () => {}, setVisible: () => {} }) as never,
      adoptView: guest => ({ webContents: guest, setBounds: () => {}, setVisible: () => {} }) as never,
      popupWindows: popups,
      observer,
    })
    return { service, handlers, createdWindows, adoptSpy, observer }
  }

  it('人自己的身份:带尺寸的弹窗答 Electron 建小窗,不进 tab 表;建好了交给小窗那一块', () => {
    const { service, handlers, createdWindows, adoptSpy } = build()
    const opener = service.open({ url: 'https://x.test/login' })
    const response = handlers[0]({ url: 'https://accounts.google.test/gsi/select', disposition: 'new-window', frameName: 'gsiwin', features: 'width=400,height=500' })
    expect(response).toMatchObject({ action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: { width: 400, height: 500 } })
    expect(service.list()).toHaveLength(1)
    expect(service.activeId).toBe(opener.id)

    const win = fakeWindow(5)
    createdWindows[0](win, { frameName: 'gsiwin' })
    expect(adoptSpy).toHaveBeenCalledWith(win, { openerTabId: opener.id, openerKey: opener.id, frameName: 'gsiwin', profile: opener.profile })
  })

  it('不带尺寸的新窗口照旧收进一格 tab', () => {
    const { service, handlers } = build()
    service.open({ url: 'https://x.test/' })
    expect(handlers[0]({ url: 'https://docs.test/', disposition: 'foreground-tab' })).toMatchObject({ action: 'allow' })
    expect(service.list()).toHaveLength(2)
  })

  it('agent 身份:带尺寸的弹窗也进 tab(agent 只看得见 tab),同名的第二扇顶替第一扇', () => {
    const { service, handlers, observer } = build()
    const opener = service.open({ url: 'https://x.test/login', profile: 'agent' })
    const first = handlers[0]({ url: 'https://accounts.google.test/gsi/select', disposition: 'new-window', frameName: 'gsiwin' })
    expect(first).toMatchObject({ action: 'allow' })
    expect(first).toHaveProperty('createWindow')
    const firstId = observer.onSpawned.mock.calls[0][0].id
    handlers[0]({ url: 'https://accounts.google.test/v3/signin/accountchooser', disposition: 'new-window', frameName: 'gsiwin' })
    const secondId = observer.onSpawned.mock.calls[1][0].id
    expect(service.list().map(tab => tab.id)).toEqual([opener.id, secondId])
    expect(observer.onClosed).toHaveBeenCalledWith(firstId)
    expect(service.activeId).toBe(secondId)
  })
})
