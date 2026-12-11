import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../browser-launcher', () => ({
  createBrowserTab: vi.fn(async (init: { url?: string; profile?: string } = {}) =>
    init.url === 'x://fail' ? null : `tab-${init.url ?? 'blank'}-${init.profile ?? 'none'}`,
  ),
}))
vi.mock('../terminal-launcher', () => ({
  createTerminalTab: vi.fn(async (cwd?: string) => `pty-${cwd ?? 'default'}`),
}))

import '../kinds/browser'
import { pickTerminalCwd } from '../kinds/terminal'
import '../kinds/session'
import { canSpawnContent, contentKindOf, restoreContent, snapshotContent, spawnContent } from '../../workbench/kinds'
import { useWorkbenchStore } from '../../workbench/store'
import { useExposeStore } from '../../expose/store'
import { BROWSER_KIND, browserRef } from '../browser/browser-ref'
import { TERMINAL_KIND, terminalRef } from '../terminal/terminal-ref'
import { SESSION_KIND, sessionRefOf } from '../session-ref'
import { takeBrowserFocusRequest } from '../browser/focus-request'
import { takeTerminalFocusRequest } from '../terminal/registry'
import { rememberTerminalCwd, resetTerminalMemory } from '../terminal/terminal-memory'


function treeRef() {
  return useWorkbenchStore.getState().regions
}

beforeEach(() => {
  takeBrowserFocusRequest('tab-blank-none')
  takeTerminalFocusRequest('pty-default')
  resetTerminalMemory()
})

describe('浏览器:再开一格空白页,身份跟着开它的那一格走', () => {
  it('`spawn` 答一格新 ref,而且**没动过树**', async () => {
    const before = treeRef()
    const made = await spawnContent(browserRef('t1'))
    expect(made).toEqual(browserRef('tab-blank-none'))
    expect(treeRef()).toBe(before)
  })

  it('`spawn` 顺手留下那张焦点条子(点名在这儿,不在叶那一头)', async () => {
    const made = await spawnContent(browserRef('t1'))
    expect(takeBrowserFocusRequest(made!.key)).toBe(true)
  })

  it('`snapshot` 是 `{url, profile}`,空 url 的影重开不出来', async () => {
    expect(snapshotContent(browserRef('t1'))).toEqual({ url: '', profile: undefined })
    expect(await restoreContent(BROWSER_KIND, { url: '' })).toBeNull()
    expect(await restoreContent(BROWSER_KIND, null)).toBeNull()
  })

  it('`restore` 按 url 再开一格,同样不摆放、同样点名', async () => {
    const before = treeRef()
    const made = await restoreContent(BROWSER_KIND, { url: 'https://a.test', profile: 'work' })
    expect(made).toEqual(browserRef('tab-https://a.test-work'))
    expect(treeRef()).toBe(before)
    expect(takeBrowserFocusRequest(made!.key)).toBe(true)
  })
})

describe('终端:在同一个目录里再开一台 shell', () => {
  it('`spawn` 答一格新 ref、不动树、留下条子', async () => {
    const before = treeRef()
    const made = await spawnContent(terminalRef('p1'))
    expect(made).toEqual(terminalRef('pty-default'))
    expect(treeRef()).toBe(before)
    expect(takeTerminalFocusRequest(made!.key)).toBe(true)
  })

  it('`snapshot` 装的是 cwd,`restore` 照它开一台**新**终端', async () => {
    rememberTerminalCwd('p1', '/tmp/gate-project')
    expect(snapshotContent(terminalRef('p1'))).toEqual({ cwd: '/tmp/gate-project' })

    const before = treeRef()
    const made = await restoreContent(TERMINAL_KIND, { cwd: '/tmp/gate-project' })
    expect(made).toEqual(terminalRef('pty-/tmp/gate-project'))
    expect(made).not.toEqual(terminalRef('p1'))
    expect(treeRef()).toBe(before)
    expect(takeTerminalFocusRequest(made!.key)).toBe(true)
  })

  it('cwd 两个产地:活的赢记的那一笔,活的没有才回落', () => {
    expect(pickTerminalCwd('/live/after-cd', '/born/at-create')).toBe('/live/after-cd')
    expect(pickTerminalCwd(undefined, '/born/at-create')).toBe('/born/at-create')
    expect(pickTerminalCwd('', '/born/at-create')).toBe('/born/at-create')
    expect(pickTerminalCwd(undefined, undefined)).toBeUndefined()
  })

  it('读不到 cwd 就交一格空影,重开按缺省目录落地', async () => {
    expect(snapshotContent(terminalRef('never-seen'))).toEqual({})
    const made = await restoreContent(TERMINAL_KIND, {})
    expect(made).toEqual(terminalRef('pty-default'))
    expect(await restoreContent(TERMINAL_KIND, { cwd: 42 })).toEqual(terminalRef('pty-default'))
  })
})

describe('会话:建一条新的,但不摆、不换当前会话', () => {
  it('`spawn` 走 `newSessionDetached`,答那条会话的 ref,树一个字不动', async () => {
    const before = treeRef()
    const restore = useExposeStore.getState().newSessionDetached
    useExposeStore.setState({ newSessionDetached: async () => 'sess-9' })
    try {
      expect(await spawnContent(sessionRefOf('s1'))).toEqual(sessionRefOf('sess-9'))
      expect(treeRef()).toBe(before)
    } finally {
      useExposeStore.setState({ newSessionDetached: restore })
    }
  })

  it('建不成(后端拒 / 一次创建已经在飞)答 null,叶那一头什么都不做', async () => {
    const restore = useExposeStore.getState().newSessionDetached
    useExposeStore.setState({ newSessionDetached: async () => undefined })
    try {
      expect(await spawnContent(sessionRefOf('s1'))).toBeNull()
    } finally {
      useExposeStore.setState({ newSessionDetached: restore })
    }
  })
})

describe('没自述 `spawn` 的种类:⌘T 是一个诚实的哑键', () => {
  it('`canSpawnContent` 答 false,`spawnContent` 答 null', async () => {
    expect(canSpawnContent(browserRef('t1'))).toBe(true)
    expect(canSpawnContent(terminalRef('p1'))).toBe(true)
    expect(canSpawnContent(sessionRefOf('s1'))).toBe(true)
    expect(canSpawnContent({ kind: 'nope', key: 'x' })).toBe(false)
    expect(await spawnContent({ kind: 'nope', key: 'x' })).toBeNull()
  })

  it('三种里 `session` 不自述快照(它的 ref 就是它的身份)', () => {
    expect(contentKindOf(SESSION_KIND)?.snapshot).toBeUndefined()
    expect(snapshotContent(sessionRefOf('s1'))).toEqual(sessionRefOf('s1'))
  })
})
