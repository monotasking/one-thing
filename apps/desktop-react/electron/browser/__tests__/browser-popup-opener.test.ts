/**
 * **登录弹窗要 opener**(12-30 真机:x.com 点「用谷歌登录」→ 弹窗里选完账号白屏,
 * x.com 什么都没收到)。
 *
 * 病根:从前每一发 `window.open` 都答 `deny`,再由我们自己 `loadURL` 一格新 tab ——
 * 新那一格与开它的页面没有任何关系,`window.opener` 是 `null`,登录结果无处可交。
 * 修法:前台开的那一格答 `allow` + `createWindow`,把 Chromium 建好的子窗口
 * webContents 原样收进一格 tab(判词在 `session-policy.ts` 的 `decideWindowOpen` 上)。
 *
 * 这份用例钉主进程那一半;opener 真的连得上,要在 Mac 上用真页面试(PR 里写了步骤)。
 * 一条 `import … from 'electron'` 都没有(与同目录别的用例同一条结构判据)。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserSessionPolicy } from '../session-policy.js'
import { BrowserService } from '../service.js'
import { GUEST_WAIT_MS, type WindowOpenResponse } from '../tab.js'

type Handler = (details: { url: string; disposition?: string }) => WindowOpenResponse

function fakeContents(name: string) {
  const listeners = new Map<string, ((...args: never[]) => void)[]>()
  const contents = {
    name,
    handler: undefined as Handler | undefined,
    loads: [] as string[],
    destroyed: false,
    on: (event: string, listener: (...args: never[]) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
    },
    emit: (event: string, ...args: unknown[]) => {
      for (const listener of listeners.get(event) ?? []) (listener as (...a: unknown[]) => void)(...args)
    },
    setWindowOpenHandler: (handler: Handler) => { contents.handler = handler },
    loadURL: async (url: string) => { contents.loads.push(url) },
    reload: () => {}, stop: () => {}, focus: () => {},
    close: vi.fn(() => { contents.destroyed = true }),
    isDestroyed: () => contents.destroyed,
    executeJavaScript: async () => '',
    capturePage: async () => ({ isEmpty: () => true, toDataURL: () => '' }),
    findInPage: () => 1, stopFindInPage: () => {},
    getZoomLevel: () => 0, setZoomLevel: () => {},
    navigationHistory: { canGoBack: () => false, canGoForward: () => false, goBack: () => {}, goForward: () => {} },
  }
  return contents
}

type FakeContents = ReturnType<typeof fakeContents>

/**
 * 收进 tab 的那一支答的是 `allow` + `createWindow`;浮动小窗那一支也是 `allow`,但带的是
 * `overrideBrowserWindowOptions`。这里先断言是前一支,再把 `createWindow` 交出来。
 */
function createWindowOf(response: WindowOpenResponse): (options: { readonly webContents?: unknown }) => unknown {
  if (!('createWindow' in response)) throw new Error(`expected a createWindow response, got ${JSON.stringify(response)}`)
  return response.createWindow
}

describe('登录弹窗:前台开的那一格接住 Chromium 的子窗口,opener 不断', () => {
  let store: string
  let tabsPath: string
  beforeEach(() => {
    store = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-popup-'))
    tabsPath = path.join(store, 'browser', 'tabs.json')
  })
  afterEach(() => {
    vi.useRealTimers()
    fs.rmSync(store, { recursive: true, force: true })
  })

  function build() {
    const created: FakeContents[] = []
    const adopted: FakeContents[] = []
    const observer = {
      onOpened: vi.fn(), onClosed: vi.fn(), onNavigated: vi.fn(), onLoading: vi.fn(),
      onMaterialized: vi.fn(), onDematerialized: vi.fn(), onFind: vi.fn(), onSpawned: vi.fn(), onSpawnBlocked: vi.fn(),
    }
    const sessionPolicy = new BrowserSessionPolicy(() => ({
      getUserAgent: () => 'X Electron/1 Y', setUserAgent: () => {},
      setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {},
      clearStorageData: () => Promise.resolve(),
    }))
    const service = new BrowserService({
      sessionPolicy,
      tabsPath,
      persistDelayMs: 0,
      createView: () => {
        const contents = fakeContents(`own-${created.length}`)
        created.push(contents)
        return { webContents: contents, setBounds: () => {}, setVisible: () => {} } as never
      },
      adoptView: guest => {
        adopted.push(guest as FakeContents)
        return { webContents: guest, setBounds: () => {}, setVisible: () => {} } as never
      },
      observer,
    })
    return { service, observer, created, adopted }
  }

  /** x.com 那一格 + 它点「用谷歌登录」开出来的弹窗。 */
  function openPopup(disposition = 'new-window') {
    const built = build()
    const opener = built.service.open({ url: 'https://x.test/login' })
    const openerContents = built.created[0]
    const response = openerContents.handler!({ url: 'https://accounts.google.test/gsi/select', disposition })
    return { ...built, opener, openerContents, response }
  }

  it('答 allow + createWindow,而且关掉开它的那一格不连带关掉弹窗', () => {
    const { response, service, observer, opener } = openPopup()
    expect(response).toMatchObject({ action: 'allow', outlivesOpener: true })
    expect(service.list()).toHaveLength(2)
    const [state, openerId] = observer.onSpawned.mock.calls[0]
    expect(openerId).toBe(opener.id)
    expect(state.url).toBe('https://accounts.google.test/gsi/select')
    expect(state.profile).toBe(opener.profile)
    expect(service.activeId).toBe(state.id)
  })

  it('createWindow 交来的那份原样收下、原样答回去,而且我们不再 loadURL 冲掉它', () => {
    const { response, created, adopted, observer } = openPopup()
    const guest = fakeContents('guest')
    observer.onMaterialized.mockClear()

    const returned = createWindowOf(response)({ webContents: guest })

    expect(returned).toBe(guest)
    expect(adopted).toEqual([guest])
    expect(created).toHaveLength(1) // 只有 x.com 那一格自己建过视图
    expect(guest.loads).toEqual([])
    expect(observer.onMaterialized).toHaveBeenCalledTimes(1)
    // 弹窗里再开弹窗(登录页常这样跳)也走同一条路。
    expect(guest.handler).toBeDefined()
  })

  it('壳抢先报「可见」:等子窗口的那几拍不自己建视图,子窗口来了只有一片', () => {
    const { response, service, observer, created, adopted } = openPopup()
    const popupId = observer.onSpawned.mock.calls[0][0].id
    service.materialize(popupId)
    expect(created).toHaveLength(1)

    const guest = fakeContents('guest')
    ;createWindowOf(response)({ webContents: guest })
    expect(adopted).toEqual([guest])
    expect(created).toHaveLength(1)
  })

  it('子窗口一直没来(Chromium 自己拦了):过了等的时限按普通 tab 补建并加载', async () => {
    vi.useFakeTimers()
    const { service, observer, created } = openPopup()
    const popupId = observer.onSpawned.mock.calls[0][0].id
    service.materialize(popupId)
    expect(created).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(GUEST_WAIT_MS + 1)
    expect(created).toHaveLength(2)
    expect(created[1].loads).toEqual(['https://accounts.google.test/gsi/select'])
  })

  it('弹窗交完结果自己 window.close():那一格关掉,活动位回到 x.com', () => {
    const { response, service, observer, opener } = openPopup()
    const popupId = observer.onSpawned.mock.calls[0][0].id
    const guest = fakeContents('guest')
    ;createWindowOf(response)({ webContents: guest })

    guest.destroyed = true
    guest.emit('destroyed')

    expect(service.list().map(tab => tab.id)).toEqual([opener.id])
    expect(observer.onClosed).toHaveBeenCalledWith(popupId)
    expect(observer.onDematerialized).toHaveBeenCalledWith(popupId)
    expect(service.activeId).toBe(opener.id)
  })

  it('普通 tab 的 webContents 被销毁(关窗、退出)不删账本里那一格', () => {
    const { service, openerContents, opener } = openPopup()
    openerContents.destroyed = true
    openerContents.emit('destroyed')
    expect(service.list().map(tab => tab.id)).toContain(opener.id)
  })

  it('等子窗口时那一格被关掉:子窗口来了当场关掉,不留一个看不见的页面', () => {
    const { response, service, observer } = openPopup()
    const popupId = observer.onSpawned.mock.calls[0][0].id
    service.close(popupId)
    const guest = fakeContents('guest')
    const returned = createWindowOf(response)({ webContents: guest })
    expect(returned).toBe(guest)
    expect(guest.close).toHaveBeenCalled()
  })

  it('⌘-click(后台开)照旧 deny + 惰性 tab,不建视图', () => {
    const built = build()
    built.service.open({ url: 'https://search.test/q' })
    const response = built.created[0].handler!({ url: 'https://video.test/watch', disposition: 'background-tab' })
    expect(response).toEqual({ action: 'deny' })
    expect(built.created).toHaveLength(1)
    expect(built.service.list()).toHaveLength(2)
  })

  it('空白弹窗(window.open 后由开它的页面改地址)也收下', () => {
    const built = build()
    built.service.open({ url: 'https://x.test/login' })
    const response = built.created[0].handler!({ url: 'about:blank', disposition: 'new-window' })
    expect(response).toMatchObject({ action: 'allow' })
    const guest = fakeContents('guest')
    expect(createWindowOf(response)({ webContents: guest })).toBe(guest)
  })
})
