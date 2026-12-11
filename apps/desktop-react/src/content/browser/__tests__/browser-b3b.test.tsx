import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { configureBrowserPort } from '../../../data/browser-port'
import type { BrowserPort } from '../../../data/browser-port'
import { browserTabsQuery, onBrowserFact, resetBrowserSource } from '../../../data/browser-source'
import {
  browserSettingsQuery,
  saveBrowserProfilesMutation,
  setBrowserSearchEngineMutation,
  setBrowserCdpEnabledMutation,
} from '../../../data/browser-settings-source'
import {
  configureBrowserSettingsPort,
  type BrowserSettingsPort,
} from '../../../data/browser-settings-port'
import {
  configureComposerReferenceSink,
  resetComposerReferenceSink,
  type ComposerReference,
} from '../../../composer/references'
import { materializePageReferences } from '../../../data/page-references'
import '../../../references'
import { referenceKindOf } from '../../../references/registry'
import { focusTree } from '../../../focus/registry'
import { resetNativeViewKeymapDownlink } from '../../native-view/keymap-downlink'
import { resetBrowserFind } from '../../../data/browser-find'
import { resetBrowserSettled } from '../../../data/browser-settled'
import { resetBrowserNotices } from '../../../data/browser-notices'
import { BrowserLeaf } from '../BrowserLeaf'
import { BrowserActionsMenu } from '../BrowserActionsMenu'
import type { AppSettings } from '@shared/ipc/settings'
import { t } from '../../../i18n'


const TAB = {
  id: 't1',
  url: 'https://example.test/a',
  title: 'Example',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  zoomLevel: 0,
  active: true,
  profile: 'default',
}

class SilentResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function settingsWith(
  profiles: { id: string; name: string }[],
  searchEngine = 'google',
): AppSettings {
  return {
    ai: {} as AppSettings['ai'],
    theme: 'dark',
    general: {} as AppSettings['general'],
    tools: {} as AppSettings['tools'],
    browser: {
      cdp: { enabled: false, port: 9333 },
      profiles,
      defaultProfile: profiles[0]?.id ?? 'default',
      searchEngine,
    },
  } as AppSettings
}

function settingsPort(initial: AppSettings): BrowserSettingsPort & { saves: AppSettings[] } {
  let settings = initial
  const port = {
    saves: [] as AppSettings[],
    ready: () => Promise.resolve(undefined),
    readSettings: () => Promise.resolve({ success: true, settings }),
    saveSettings: (next: AppSettings) => {
      port.saves.push(next)
      settings = next
      return Promise.resolve({ success: true, settings: next })
    },
  }
  configureBrowserSettingsPort(port)
  return port
}

interface Harness {
  reads: { ref: string; name: string }[]
  did: { ref: string; op: string; params?: Record<string, unknown> }[]
  row: typeof TAB
}

function harness(tab: Partial<typeof TAB> = {}, over: Partial<BrowserPort> = {}): Harness {
  const reads: { ref: string; name: string }[] = []
  const did: { ref: string; op: string; params?: Record<string, unknown> }[] = []
  const row = { ...TAB, ...tab }
  const port: BrowserPort = {
    ready: () => Promise.resolve(undefined),
    read: (ref, name) => {
      reads.push({ ref, name })
      if (name === 'tabs') {
        return Promise.resolve({ kind: 'ok', value: { tabs: [{ ...row }], activeId: row.id } })
      }
      return Promise.resolve({
        kind: 'ok',
        value: {
          title: row.title,
          url: row.url,
          text: `<untrusted-content source="${row.url}">正文</untrusted-content>`,
        },
      })
    },
    do: (ref, op, params) => {
      did.push({ ref, op, ...(params ? { params } : {}) })
      return Promise.resolve({ kind: 'ok', text: '' })
    },
    onResourceEvent: () => () => undefined,
    nativeView: {
      send: () => {},
      on: () => () => undefined,
    },
    ...over,
  }
  configureBrowserPort(port)
  return { reads, did, row }
}

beforeEach(() => {
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = SilentResizeObserver
  resetBrowserSource()
  resetNativeViewKeymapDownlink()
  browserSettingsQuery.reset()
})

afterEach(() => {
  resetBrowserSource()
  resetBrowserFind()
  resetBrowserSettled()
  resetBrowserNotices()
  resetNativeViewKeymapDownlink()
  resetComposerReferenceSink()
  browserSettingsQuery.reset()
  saveBrowserProfilesMutation.reset()
  setBrowserSearchEngineMutation.reset()
  setBrowserCdpEnabledMutation.reset()
  configureBrowserPort(undefined)
  configureBrowserSettingsPort(undefined)
  focusTree.reset()
})

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}


describe('起始页', () => {
  it('空标签页画壳自己的起始页,**不画占位格**(不报帧 = 那片视图保持隐藏)', async () => {
    harness({ url: '', title: '' })
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()

    expect(screen.getByTestId('browser-start')).toBeTruthy()
    expect(document.querySelector('[data-native-view]')).toBeNull()
    const engines = screen.getAllByTestId('browser-start-engine')
    expect(engines.length).toBe(4)
    expect(engines.find((el) => el.dataset.state === 'on')?.dataset.engineId).toBe('google')
  })

  it('去过地址的那一格画占位格,起始页不在', async () => {
    harness()
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()
    expect(screen.queryByTestId('browser-start')).toBeNull()
    expect(document.querySelector('[data-native-view="t1"]')).toBeTruthy()
  })

  it('点一枚引擎丸 = 存成缺省搜索引擎,**不跳转**', async () => {
    const h = harness({ url: '', title: '' })
    const port = settingsPort(settingsWith([{ id: 'default', name: '' }]))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()

    const bing = screen
      .getAllByTestId('browser-start-engine')
      .find((el) => el.dataset.engineId === 'bing')!
    await act(async () => { bing.click() })
    await settle()

    expect(port.saves.at(-1)?.browser?.searchEngine).toBe('bing')
    expect(h.did.filter((call) => call.op === 'navigate')).toEqual([])
  })

  it('起始页挑了百度再回车搜一句话 → navigate 去的是百度,不是谷歌', async () => {
    const h = harness({ url: '', title: '' })
    settingsPort(settingsWith([{ id: 'default', name: '' }], 'baidu'))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()
    expect(
      screen.getAllByTestId('browser-start-engine').find((el) => el.dataset.state === 'on')?.dataset
        .engineId,
    ).toBe('baidu')

    const input = screen.getByTestId('browser-address') as HTMLInputElement
    await act(async () => {
      fireEvent.focus(input)
      fireEvent.change(input, { target: { value: 'hello world' } })
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    await settle()
    const nav = h.did.filter((call) => call.op === 'navigate')
    expect(nav.length).toBe(1)
    expect(nav[0].params?.url).toBe('https://www.baidu.com/s?wd=hello%20world')
  })

  it('点一枚引擎丸之后**紧接着**回车,用的就是刚点的那一枚(乐观读数,不等设置落盘)', async () => {
    const h = harness({ url: '', title: '' })
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()
    const ddg = screen
      .getAllByTestId('browser-start-engine')
      .find((el) => el.dataset.engineId === 'duckduckgo')!
    await act(async () => { ddg.click() })
    const input = screen.getByTestId('browser-address') as HTMLInputElement
    await act(async () => {
      fireEvent.focus(input)
      fireEvent.change(input, { target: { value: 'onething' } })
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    await settle()
    const nav = h.did.filter((call) => call.op === 'navigate')
    expect(nav.map((call) => call.params?.url)).toEqual(['https://duckduckgo.com/?q=onething'])
  })

  it('从起始页出发的第一次加载:占位格与当底的起始页同在,起始页 inert', async () => {
    harness({ url: 'http://x.test', title: '', loading: true })
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()

    expect(document.querySelector('[data-native-view="t1"]')).toBeTruthy()
    const start = screen.getByTestId('browser-start')
    expect(start.dataset.backdrop).toBe('true')
    expect(start.hasAttribute('inert')).toBe(true)
    expect(start.getAttribute('aria-hidden')).toBe('true')
    expect(screen.queryAllByTestId('browser-start-engine')).toEqual([])
  })

  it('停过一次之后重挂(换宿主),页面正在加载也**不**再把起始页当底', async () => {
    const h = harness({ url: 'http://x.test', title: '', loading: false })
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    const first = render(<BrowserLeaf id="t1" />)
    await settle()
    expect(screen.queryByTestId('browser-start')).toBeNull()

    h.row.loading = true
    h.row.url = 'http://y.test'
    await act(async () => { await browserTabsQuery.refetch() })
    act(() => first.unmount())
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()
    expect(screen.queryByTestId('browser-start')).toBeNull()
    expect(document.querySelector('[data-native-view="t1"]')).toBeTruthy()
  })

  it('tab 关掉之后同一个 id 再出现,闩是新的(`closed` 事实把它忘掉)', async () => {
    const h = harness({ url: 'http://x.test', title: '', loading: false })
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    const first = render(<BrowserLeaf id="t1" />)
    await settle()
    act(() => first.unmount())
    onBrowserFact({ event: 'closed', ref: 'browser:t1', payload: { id: 't1' } } as never)

    h.row.loading = true
    await act(async () => { await browserTabsQuery.refetch() })
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()
    expect(screen.getByTestId('browser-start').dataset.backdrop).toBe('true')
  })

  it('第一次加载完成 → 起始页撤掉;第二次导航不再回来', async () => {
    const h = harness({ url: 'http://x.test', title: '', loading: true })
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()
    expect(screen.getByTestId('browser-start').dataset.backdrop).toBe('true')

    h.row.loading = false
    await act(async () => { await browserTabsQuery.refetch() })
    await settle()
    expect(screen.queryByTestId('browser-start')).toBeNull()

    h.row.loading = true
    h.row.url = 'http://y.test'
    await act(async () => { await browserTabsQuery.refetch() })
    await settle()
    expect(screen.queryByTestId('browser-start')).toBeNull()
    expect(document.querySelector('[data-native-view="t1"]')).toBeTruthy()
  })
})


describe('身份丸', () => {
  it('名册只有一格时**不画**(一句废话不值得占檐上的地)', async () => {
    harness()
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()
    expect(screen.queryByTestId('browser-profile-badge')).toBeNull()
  })

  it('多于一格时画这一格 tab 的身份名;没起过名的走字典那句', async () => {
    harness({ profile: 'work' })
    settingsPort(settingsWith([{ id: 'default', name: '' }, { id: 'work', name: '工作' }]))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()
    expect(screen.getByTestId('browser-profile-badge').textContent).toBe('工作')
  })

  it('这一格 tab 的身份在名册里认不出来 → **不编一个名字**,整枚不画', async () => {
    harness({ profile: 'ghost' })
    settingsPort(settingsWith([{ id: 'default', name: '' }, { id: 'work', name: '工作' }]))
    await act(async () => { render(<BrowserLeaf id="t1" />) })
    await settle()
    expect(screen.queryByTestId('browser-profile-badge')).toBeNull()
  })
})


describe('把这一页交给对话', () => {
  it('落进输入框的是一枚**零字节的引用**,而且点击那一刻一个字的正文都不取', async () => {
    const h = harness()
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    const landed: ComposerReference[] = []
    configureComposerReferenceSink('', (reference: ComposerReference) => { landed.push(reference) })

    await act(async () => {
      render(
        <BrowserActionsMenu
          tab={TAB}
          at={{ x: 10, y: 10 }}
          onClose={() => {}}
          onOpenInProfile={() => {}}
        />,
      )
    })
    await settle()
    await act(async () => { screen.getByText(t('browser.giveToChat')).click() })

    expect(landed).toEqual([
      {
        kindId: 'page',
        ref: { kind: 'pageRef', tabId: 't1', title: 'Example', url: 'https://example.test/a' },
      },
    ])
    expect(referenceKindOf('page')!.draft!.token(landed[0].ref)).toBe('{{page:t1}}')
    expect(h.reads.filter((call) => call.name === 'page')).toEqual([])
  })

  it('名册多于一格时表里多一节「在「X」中打开此页」,只列**别的**身份', async () => {
    harness()
    settingsPort(settingsWith([{ id: 'default', name: '' }, { id: 'work', name: '工作' }]))
    const picked: string[] = []
    await act(async () => {
      render(
        <BrowserActionsMenu
          tab={TAB}
          at={{ x: 10, y: 10 }}
          onClose={() => {}}
          onOpenInProfile={(profile) => picked.push(profile)}
        />,
      )
    })
    await settle()
    expect(screen.queryByText(t('browser.openInProfile', { name: t('browser.profileDefaultName') }))).toBeNull()
    await act(async () => { screen.getByText(t('browser.openInProfile', { name: '工作' })).click() })
    expect(picked).toEqual(['work'])
  })

  it('名册只有一格 → 那一节整个不画', async () => {
    harness()
    settingsPort(settingsWith([{ id: 'default', name: '' }]))
    await act(async () => {
      render(
        <BrowserActionsMenu
          tab={TAB}
          at={{ x: 10, y: 10 }}
          onClose={() => {}}
          onOpenInProfile={() => {}}
        />,
      )
    })
    await settle()
    expect(screen.queryByText(t('browser.profileSection'))).toBeNull()
  })
})


describe('materializePageReferences', () => {
  it('正文里没有页面引用 = 恒等,而且**一发请求都不打**', async () => {
    const h = harness()
    const out = await materializePageReferences('看看 {{file:/a.ts}} 这个')
    expect(out).toEqual({ text: '看看 {{file:/a.ts}} 这个', attachments: [] })
    expect(h.reads).toEqual([])
  })

  it('有引用 → token 连同一个尾随空格离开正文,正文变成一件带出处的文本附件', async () => {
    harness()
    const out = await materializePageReferences('总结一下 {{page:t1}} 谢谢')

    expect(out.text).toBe('总结一下 谢谢')
    expect(out.attachments.length).toBe(1)
    const one = out.attachments[0]!
    expect(one.sourceUrl).toBe('https://example.test/a')
    expect(one.sourceTitle).toBe('Example')
    expect(one.mediaType).toBe('file')
    expect(one.excerpt).toContain('<untrusted-content')
    expect(one.excerpt).toContain('正文')
    expect('filePath' in one).toBe(false)
    expect(one.base64Data).toBeUndefined()
  })

  it('tab 早关了(死 token)→ 那一枚连尾随空格一起消失,什么都不带', async () => {
    harness()
    const out = await materializePageReferences('看 {{page:gone}} 这个')
    expect(out.text).toBe('看 这个')
    expect(out.attachments).toEqual([])
  })

  it('读正文砸了 → 仍然带一件**只有出处没有正文**的附件(静默丢掉是骗)', async () => {
    harness({}, {
      read: (ref, name) => {
        if (name === 'tabs') {
          return Promise.resolve({ kind: 'ok', value: { tabs: [TAB], activeId: 't1' } })
        }
        return Promise.resolve({ kind: 'failed', error: { message: '页面导航走了' } } as never)
      },
    })
    const out = await materializePageReferences('{{page:t1}}')
    expect(out.attachments.length).toBe(1)
    expect(out.attachments[0]!.sourceUrl).toBe('https://example.test/a')
    expect(out.attachments[0]!.excerpt).toBe('')
  })
})

