import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { FileViewer } from '../viewer/FileViewer'
import { ViewerCloseHost, askViewerClose } from '../viewer/close-hub'
import {
  keymapById,
  listKeymaps,
  listNavigators,
  navigatorFor,
  registeredViewerIds,
  resolveViewer,
} from '../viewer/registry'
import '../viewer/kinds'
import '../viewer/navigators'
import '../viewer/keymaps'
import { configureFilesPort } from '../../data/files-port'
import type { FilesPort } from '../../data/files-port'
import { useViewerSource, viewerSaveKey, viewerSaveMutation } from '../../data/viewer-source'
import type { ViewerFile } from '../../data/viewer-source'
import { useFileOpenMode } from '../../data/file-open-mode'
import { useStageStore } from '../../stage/store'
import { useLiveTitleStore } from '../../stage/live-title'
import { FOCUS_SCOPES } from '../../focus/scopes'
import { focusTree } from '../../focus/registry'
import { FocusDispatchHarness } from '../../test/focus-harness'
import { pinMacUserAgent } from '../../test/mac-ua'


const CODE = "export const gate = 'F1'\nconst second = 2\nconst third = 3\n"

function installPort(overrides: Partial<FilesPort> = {}): FilesPort {
  const port: FilesPort = {
    ready: async () => undefined,
    listDirectory: vi.fn(async () => ({ success: true, entries: [] })),
    stat: vi.fn(async () => ({ success: true, type: 'file' as const, path: '/repo/a.ts' })),
    readContent: vi.fn(async () => ({ success: true, content: CODE, size: CODE.length })),
    saveContent: vi.fn(async () => ({ success: true, mtimeMs: 42 })),
    reveal: vi.fn(async () => ({ success: true })),
    list: vi.fn(async () => ({ success: true, files: [], entries: [] })),
    ...overrides,
  }
  configureFilesPort(port)
  return port
}

async function editViaMenu(): Promise<void> {
  fireEvent.contextMenu(screen.getByTestId('viewer-body'))
  await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
  fireEvent.click(screen.getByText('编辑'))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}

let opened = '/repo/a.ts'

async function open(path: string): Promise<void> {
  opened = path
  await act(async () => {
    await useViewerSource.getState().openFile(path)
  })
}

function Viewer(props: { path?: string; onReveal?: (p: string) => void; strip?: ReactNode }) {
  const { path = opened, ...rest } = props
  return <FileViewer path={path} {...rest} />
}

const inst = (path: string = opened) => useViewerSource.getState().instances[path]

beforeEach(() => {
  ;(window as unknown as { onethingHost?: unknown }).onethingHost = { clientAction: async () => ({ ok: true }) }
})
afterEach(() => {
  delete (window as unknown as { onethingHost?: unknown }).onethingHost
})

beforeEach(() => {
  pinMacUserAgent()
  useStageStore.setState({ locale: 'zh' })
  useViewerSource.getState().reset()
  useFileOpenMode.setState({ mode: 'panel' })
  useLiveTitleStore.setState({ titles: {} })
  opened = '/repo/a.ts'
})

afterEach(() => {
  focusTree.reset()
})

function renderViewer(node: React.ReactElement = <Viewer />) {
  const view = render(
    <>
      <FocusDispatchHarness />
      {node}
    </>,
  )
  act(() => {
    focusTree.activateScope('viewer')
  })
  return view
}


describe('注册表:查看器是壳,型从表里来', () => {
  const file = (kind: ViewerFile['kind']): ViewerFile => {
    switch (kind) {
      case 'code':
        return { kind, path: '/a.ts', name: 'a.ts', lang: 'typescript', content: 'x', size: 1, loaded: 1, truncated: false }
      case 'markdown':
        return { kind, path: '/a.md', name: 'a.md', content: '# x', size: 3, loaded: 3, truncated: false }
      case 'image':
        return { kind, path: '/a.png', name: 'a.png', src: 'file:///a.png' }
      case 'media':
        return { kind, path: '/a.mp4', name: 'a.mp4', src: 'file:///a.mp4', audio: false }
      case 'binary':
        return { kind, path: '/a.bin', name: 'a.bin', size: 9 }
      case 'oversize':
        return { kind, path: '/a.log', name: 'a.log', size: 99, limit: 9 }
      case 'error':
        return { kind, path: '/a.ts', name: 'a.ts', failure: 'denied' }
    }
  }

  it('五个处理器 + 一个兜底,各认各的', () => {
    expect(registeredViewerIds()).toEqual(['code', 'markdown', 'image', 'media', 'unsupported'])
    expect(resolveViewer(file('code')).id).toBe('code')
    expect(resolveViewer(file('markdown')).id).toBe('markdown')
    expect(resolveViewer(file('image')).id).toBe('image')
    expect(resolveViewer(file('media')).id).toBe('media')
  })

  it('打不开的三种都落兜底 —— 未知不是崩溃,是一种展示', () => {
    for (const kind of ['binary', 'oversize', 'error'] as const) {
      expect(resolveViewer(file(kind)).id).toBe('unsupported')
    }
  })
})

describe('注册表:跳转提供者(⌘L 唯一入口)', () => {
  it('四档在表里,F2 起行号与检索真接上(符号 / diff 画成灰的,不藏起来)', () => {
    const navigators = listNavigators()
    expect(navigators.map((n) => n.id)).toEqual(['line', 'search', 'symbol', 'diff'])
    expect(navigators.filter((n) => n.list).map((n) => n.id)).toEqual(['line', 'search'])
    expect(navigators.find((n) => n.id === 'search')?.cycle).toBe(true)
    expect(navigators.find((n) => n.id === 'line')?.cycle).toBeUndefined()
  })

  it('前缀分岔:# / @ 各归各的,纯数字落行号档', () => {
    expect(navigatorFor('42')?.id).toBe('line')
    expect(navigatorFor('#foo')?.id).toBe('symbol')
    expect(navigatorFor('/bar')?.id).toBe('search')
    expect(navigatorFor('@1')?.id).toBe('diff')
  })

  it('行号档吃掉 Vim 的那个冒号 —— `:42` 与 `42` 是同一个落点', () => {
    const line = listNavigators()[0]
    const ctx = { file: { kind: 'code' } as ViewerFile, lineCount: 100 }
    expect(line.list?.('42', ctx)[0].line).toBe(42)
    expect(line.list?.(':42', ctx)[0].line).toBe(42)
  })

  it('超出行数就夹到最后一行,并**说出来**(hint),不静默改数', () => {
    const line = listNavigators()[0]
    const hit = line.list?.('999', { file: { kind: 'code' } as ViewerFile, lineCount: 12 })[0]
    expect(hit?.line).toBe(12)
    expect(hit?.hint).toBe('12')
  })
})

describe('注册表:键位档', () => {
  it('默认档两条,Vim 档立了表形但**没接上绑定**(如实标出来)', () => {
    expect(listKeymaps().map((k) => k.id)).toEqual(['default', 'vim'])
    expect(keymapById('default')?.implemented).toBe(true)
    expect(keymapById('vim')?.implemented).toBe(false)
    expect(keymapById('vim')?.modes).toEqual(['normal', 'insert'])
  })

  it('作用域实例注入的 `commands` 名单 = FOCUS_SCOPES.viewer.answers 的命令集合', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer()
    const node = focusTree.dump().nodes.find((n) => n.scope === 'viewer')
    expect(node?.keys.slice().sort()).toEqual([
      ...new Set(FOCUS_SCOPES.viewer.answers?.map((a) => a.command) ?? []),
    ].sort())
  })

  it('档里**没有** bindings 那一格:键位路由归响应链的作用域声明', () => {
    const map = keymapById('default') as unknown as Record<string, unknown>
    expect('bindings' in map).toBe(false)
    expect(FOCUS_SCOPES.viewer.answers?.map((a) => a.command)).toEqual([
      'view.save',
      'viewer.gotoLine',
      'view.find',
      'change.previous',
      'change.next',
      'change.swap',
    ])
  })
})


describe('头:身份与去向(大小与时间不在这里)', () => {
  it('查看器身上一件檐上的东西都没有(名 / 关闭 / 撤下去那四件)', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    expect(screen.queryByTestId('viewer-name')).toBeNull()
    expect(screen.queryByTestId('viewer-close')).toBeNull()
    expect(screen.queryByTestId('viewer-copy-path')).toBeNull()
    expect(screen.queryByTestId('viewer-open-mode')).toBeNull()
    expect(screen.queryByTestId('viewer-edit-toggle')).toBeNull()
    expect(screen.queryByRole('button', { name: '在文件管理器中显示' })).toBeNull()
    expect(screen.queryByText(/KB|MB|B$/)).toBeNull()
    expect(useLiveTitleStore.getState().titles['file:/repo/a.ts']).toMatchObject({
      text: 'a.ts',
      tip: { path: '/repo/a.ts' },
    })
  })

  it('身上右键 = 那张动作菜单(与树行同一件);编辑 / 复制 / Finder / 六档都在里面', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.contextMenu(screen.getByTestId('viewer-body'))
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
    const menu = screen.getByRole('menu')
    expect(within(menu).getByText('编辑')).toBeTruthy()
    expect(within(menu).getByText('复制路径')).toBeTruthy()
    expect(within(menu).getByText('在文件管理器中显示')).toBeTruthy()
    expect(within(menu).queryAllByRole('menuitemradio')).toHaveLength(0)
    fireEvent.click(within(menu).getByRole('menuitem', { name: /^打开方式/ }))
    await waitFor(() => expect(screen.getAllByRole('menuitemradio')).toHaveLength(6))
  })

  it('六档全能选,一格禁灰与那句「下一批」都不该再有', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.contextMenu(screen.getByTestId('viewer-body'))
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
    fireEvent.click(screen.getByRole('menuitem', { name: /^打开方式/ }))
    await waitFor(() => expect(screen.getAllByRole('menuitemradio')).toHaveLength(6))
    const options = screen.getAllByRole('menuitemradio')
    expect(options).toHaveLength(6)
    expect(options.filter((el) => el.hasAttribute('disabled'))).toHaveLength(0)
    expect(screen.queryAllByText('架子与浮窗的标签下一批')).toHaveLength(0)
    fireEvent.click(screen.getByText('右侧钉'))
    await waitFor(() => expect(useFileOpenMode.getState().mode).toBe('edge-right'))
  })

  it('菜单里的 Finder 走 files 端口那条唯一的写口', async () => {
    const port = installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.contextMenu(screen.getByTestId('viewer-body'))
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
    fireEvent.click(screen.getByText('在文件管理器中显示'))
    await waitFor(() => expect(port.reveal).toHaveBeenCalledWith('/repo/a.ts'))
  })
})


describe('一格一檐:查看器自己不画檐(W1)', () => {
  it('查看器身上没有檐:没有名、没有关闭、没有那条 data-viewer-chrome', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer()
    expect(screen.queryByTestId('viewer-name')).toBeNull()
    expect(screen.queryByTestId('viewer-close')).toBeNull()
    expect(document.querySelector('[data-viewer-chrome]')).toBeNull()
    expect(screen.getByTestId('viewer-body')).toBeTruthy()
    expect(screen.getByTestId('viewer-status')).toBeTruthy()
  })

  it('查看器身上永远没有那条工具带子 —— 型工具条长在檐上', async () => {
    installPort({
      readContent: vi.fn(async () => ({ success: true, content: '# md\n', size: 5 })),
    })
    await open('/repo/a.md')
    renderViewer()
    expect(screen.queryByTestId('viewer-toolbar')).toBeNull()
    expect(screen.queryByRole('radio', { name: '渲染' })).toBeNull()
  })

  it('`strip`:宿主那条檐挂在查看器**盒子里**、而且是第一个孩子', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer strip={<div data-testid="host-strip" />} />)
    const box = screen.getByTestId('file-viewer')
    const band = screen.getByTestId('host-strip')
    expect(box.contains(band)).toBe(true)
    expect(box.firstElementChild).toBe(band)
    expect(screen.queryByTestId('viewer-toolbar')).toBeNull()
  })

  it('不给 `strip`(有叶的宿主):盒子的第一个孩子就是身,不留一条空带子', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer()
    const box = screen.getByTestId('file-viewer')
    expect(box.firstElementChild?.firstElementChild).toBe(screen.getByTestId('viewer-body'))
  })

  it('滚动的前提写在样式里:.viewer 有确定高度,.body 自己 overflow:auto', () => {
    const here = path.dirname(fileURLToPath(import.meta.url))
    const css = readFileSync(path.join(here, '../viewer/FileViewer.module.css'), 'utf-8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    expect(css).toMatch(/\.viewer\s*\{[^}]*height:\s*100%/)
    expect(css).toMatch(/\.body\s*\{[^}]*overflow:\s*auto/)
    expect(css).toMatch(/\.body\s*\{[^}]*--code-gutter-bleed:\s*var\(--sp-3\)/)
  })
})

describe('体:code 型', () => {
  it('行由我们自己切(不等高亮器),每一行一个块级盒 —— 行号是生成内容,不进选区;文末换行后面那一行也在,光标停得过去', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    const pre = screen.getByTestId('viewer-code')
    expect(pre.getAttribute('data-viewer-lines')).toBe('4')
    expect(Array.from(pre.querySelectorAll('[data-line]')).map((el) => el.textContent)).toEqual(CODE.split('\n'))
  })

  it('当前行由 ⌘L 落点(**行本身不挂交互** —— 一行代码不是控件)', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.click(document.querySelector('[data-line="2"]')!)
    expect(inst().view.currentLine).toBe(0)

    act(() => {
      useViewerSource.getState().setView(opened, { currentLine: 2 })
    })
    await waitFor(() =>
      expect(document.querySelector('[data-line="2"]')?.getAttribute('data-current')).toBe('true'),
    )
    expect(document.querySelector('[data-line="1"]')?.getAttribute('data-current')).toBeNull()
  })

  it('折行开关长在状态栏(它是这一型自己声明的那一格)', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    const wrap = within(screen.getByTestId('viewer-status')).getByRole('button', { name: '折行' })
    expect(wrap.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(wrap)
    await waitFor(() => expect(inst().view.wrap).toBe(true))
  })
})

describe('体:markdown 型', () => {
  it('渲染面走块系统(与聊天同一条路),源码面走 code 本体', async () => {
    installPort({ readContent: vi.fn(async () => ({ success: true, content: '# 标题\n\n一段话', size: 12 })) })
    await open('/repo/README.md')
    renderViewer(<Viewer />)
    expect(screen.getByTestId('viewer-markdown')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '标题' })).toBeTruthy()

    act(() => useViewerSource.getState().setView('/repo/README.md', { showSource: true }))
    await waitFor(() => expect(screen.getByTestId('viewer-code')).toBeTruthy())
    expect(screen.queryByTestId('viewer-markdown')).toBeNull()
  })
})

describe('体:诚实态', () => {
  it('二进制不画乱码,给类型徽 + 大小 + 一颗 Finder', async () => {
    installPort({
      readContent: vi.fn(async () => ({ success: true, content: '', isBinary: true, size: 2048 })),
    })
    await open('/repo/blob.dat')
    renderViewer(<Viewer onReveal={vi.fn()} />)
    expect(screen.getByTestId('viewer-honest')).toBeTruthy()
    expect(screen.getByText('这是二进制文件,没法按文本查看')).toBeTruthy()
    expect(screen.getByText('2.0 KB')).toBeTruthy()
  })

  it('读不到:三档失败各一句话 + 后端原话原样', async () => {
    installPort({
      readContent: vi.fn(async () => ({ success: false, error: 'EACCES: permission denied' })),
    })
    await open('/repo/secret.ts')
    renderViewer(<Viewer />)
    expect(screen.getByText('没有权限读这个文件')).toBeTruthy()
    expect(screen.getByText('EACCES: permission denied')).toBeTruthy()
  })
})


describe('四律:切文件不闪 / 骨架只首载 / 异步钮有 pending', () => {
  it('① 重读期间旧内容留在屏上,脚上那格读数说「正在读取…」', async () => {
    let release: ((v: { success: true; content: string; size: number }) => void) | undefined
    const slow = new Promise<{ success: true; content: string; size: number }>((resolve) => {
      release = resolve
    })
    let call = 0
    installPort({
      readContent: vi.fn(() => {
        call += 1
        return call === 1
          ? Promise.resolve({ success: true as const, content: CODE, size: CODE.length })
          : slow
      }),
    })
    await open('/repo/a.ts')
    const { rerender } = renderViewer(<Viewer />)
    expect(screen.getByTestId('viewer-code')).toBeTruthy()

    let opening: Promise<void> | undefined
    await act(async () => {
      opening = useViewerSource.getState().reload('/repo/a.ts')
    })
    rerender(<Viewer />)
    expect(screen.getByTestId('viewer-code')).toBeTruthy()
    expect(screen.getByTestId('viewer-inflight')).toBeTruthy()

    await act(async () => {
      release?.({ success: true, content: 'later', size: 5 })
      await opening
    })
  })

  it('② 骨架**只首载**:手上什么都没有、而且正在读的那一帧才画转圈', async () => {
    installPort()
    let release: ((v: { success: true; content: string; size: number }) => void) | undefined
    installPort({
      readContent: vi.fn(
        () =>
          new Promise<{ success: true; content: string; size: number }>((resolve) => {
            release = resolve
          }),
      ),
    })
    let opening: Promise<void> | undefined
    await act(async () => {
      opening = useViewerSource.getState().openFile('/repo/a.ts')
    })
    renderViewer(<Viewer />)
    expect(screen.getByTestId('viewer-first-load')).toBeTruthy()
    await act(async () => {
      release?.({ success: true, content: CODE, size: CODE.length })
      await opening
    })
    await waitFor(() => expect(screen.queryByTestId('viewer-first-load')).toBeNull())
  })

  it('挂上来就自己把文件读回来(拖进来的 tab / 重启恢复的 tab)', async () => {
    const port = installPort()
    opened = '/repo/a.ts'
    expect(inst()).toBeUndefined()
    renderViewer(<Viewer />)
    await waitFor(() => expect(screen.getByTestId('viewer-code')).toBeTruthy())
    expect(port.readContent).toHaveBeenCalledWith('/repo/a.ts', expect.any(Number))
    expect(screen.queryByTestId('viewer-empty')).toBeNull()
  })

  it('已经读过的那一份重挂(隐藏/请回、换宿主)不再多读一发', async () => {
    const port = installPort()
    await open('/repo/a.ts')
    const before = (port.readContent as ReturnType<typeof vi.fn>).mock.calls.length
    const view = renderViewer(<Viewer />)
    await waitFor(() => expect(screen.getByTestId('viewer-code')).toBeTruthy())
    view.unmount()
    renderViewer(<Viewer />)
    await waitFor(() => expect(screen.getByTestId('viewer-code')).toBeTruthy())
    expect((port.readContent as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before)
  })

  it('刷新:那颗钮把盘上最新的一份拿回来', async () => {
    const port = installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    await waitFor(() => expect(screen.getByTestId('viewer-code')).toBeTruthy())

    const LATER = "export const gate = 'refreshed'\n"
    ;(port.readContent as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      content: LATER,
      size: LATER.length,
    })
    fireEvent.click(screen.getByTestId('viewer-reload'))
    await waitFor(() => {
      const live = inst('/repo/a.ts').file
      expect(live && 'content' in live ? live.content : '').toBe(LATER)
    })
  })

  it('③ 存盘在飞时那颗钮禁用并换字', async () => {
    let release: ((v: { success: true }) => void) | undefined
    installPort({
      saveContent: vi.fn(
        () =>
          new Promise<{ success: true }>((resolve) => {
            release = resolve
          }),
      ),
    })
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    await editViaMenu()
    fireEvent.change(screen.getByTestId('viewer-editor'), { target: { value: 'changed' } })
    fireEvent.click(screen.getByTestId('viewer-save'))
    await waitFor(() => expect(screen.getByTestId('viewer-save').textContent).toBe('正在保存…'))
    expect(screen.getByTestId('viewer-save')).toHaveProperty('disabled', true)
    await act(async () => {
      release?.({ success: true })
    })
  })

  it('存盘的忙态由写路**逐格**给:飞的是这个文件那一格,别的路径不受连累', async () => {
    let release: ((v: { success: true }) => void) | undefined
    installPort({
      saveContent: vi.fn(
        () =>
          new Promise<{ success: true }>((resolve) => {
            release = resolve
          }),
      ),
    })
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    await editViaMenu()
    fireEvent.change(screen.getByTestId('viewer-editor'), { target: { value: 'changed' } })
    fireEvent.click(screen.getByTestId('viewer-save'))

    await waitFor(() =>
      expect(viewerSaveMutation.isPending(viewerSaveKey('/repo/a.ts'))).toBe(true),
    )
    expect(viewerSaveMutation.isPending(viewerSaveKey('/repo/other.ts'))).toBe(false)
    expect(screen.getByTestId('viewer-save').getAttribute('data-save-key')).toBe('save:/repo/a.ts')

    await act(async () => {
      release?.({ success: true })
    })
    expect(viewerSaveMutation.isPending(viewerSaveKey('/repo/a.ts'))).toBe(false)
  })
})


describe('轻编辑:右键「编辑」→ 等宽文本 → ⌘S', () => {
  it('改了就挂「未保存」,没改不挂', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    const dirty = () => useLiveTitleStore.getState().titles['file:/repo/a.ts']?.dirty
    expect(dirty()).toBe(false)

    await editViaMenu()
    const editor = screen.getByTestId('viewer-editor')
    expect((editor as HTMLTextAreaElement).value).toBe(CODE)
    expect(dirty()).toBe(false)

    fireEvent.change(editor, { target: { value: `${CODE}// more\n` } })
    await waitFor(() => expect(dirty()).toBe(true))
  })

  it('⌘S 走端口那条唯一的写口,并把手上这份内容就地换成草稿', async () => {
    const port = installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    await editViaMenu()
    fireEvent.change(screen.getByTestId('viewer-editor'), { target: { value: 'next' } })
    fireEvent.keyDown(screen.getByTestId('file-viewer'), { key: 's', metaKey: true })

    await waitFor(() => expect(port.saveContent).toHaveBeenCalledWith('/repo/a.ts', 'next', undefined))
    await waitFor(() =>
      expect(useLiveTitleStore.getState().titles['file:/repo/a.ts']?.dirty).toBe(false),
    )
    expect(screen.getByTestId('viewer-saved')).toBeTruthy()
    expect(inst()?.file).toMatchObject({ content: 'next', mtimeMs: 42 })
  })

  it('盘上被别人改过:如实说,**不覆盖**(乐观锁的回执自成一句话)', async () => {
    installPort({
      readContent: vi.fn(async () => ({ success: true, content: CODE, size: 9, mtimeMs: 7 })),
      saveContent: vi.fn(async () => ({ success: false, conflict: true, error: 'stale' })),
    })
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    await editViaMenu()
    fireEvent.change(screen.getByTestId('viewer-editor'), { target: { value: 'mine' } })
    fireEvent.click(screen.getByTestId('viewer-save'))
    await waitFor(() =>
      expect(screen.getByText('这个文件在你打开之后被改过 —— 没有覆盖')).toBeTruthy(),
    )
    expect(inst().edit.draft).toBe('mine')
  })

  it('未保存时问一句 = 三按钮确认(取消 / 不保存 / 保存并关闭)', async () => {
    const port = installPort()
    await open('/repo/a.ts')
    renderViewer(
      <>
        <Viewer />
        <ViewerCloseHost />
      </>,
    )
    await editViaMenu()
    fireEvent.change(screen.getByTestId('viewer-editor'), { target: { value: 'dirty' } })

    let answer: Promise<'close' | 'cancel'> | undefined
    await act(async () => {
      answer = askViewerClose('/repo/a.ts')
    })
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('button', { name: '取消' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: '不保存' })).toBeTruthy()
    expect(inst()?.file).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: '保存并关闭' }))
    await waitFor(() => expect(port.saveContent).toHaveBeenCalled())
    await expect(answer).resolves.toBe('close')
  })

  it('「取消」= 这一次关闭作废(树一个字不动)', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(
      <>
        <Viewer />
        <ViewerCloseHost />
      </>,
    )
    await editViaMenu()
    fireEvent.change(screen.getByTestId('viewer-editor'), { target: { value: 'dirty' } })
    let answer: Promise<'close' | 'cancel'> | undefined
    await act(async () => {
      answer = askViewerClose('/repo/a.ts')
    })
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    await expect(answer).resolves.toBe('cancel')
    expect(inst()?.file).toBeTruthy()
  })

  it('没有未保存的改动就直接答「关」,不问', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(
      <>
        <Viewer />
        <ViewerCloseHost />
      </>,
    )
    await expect(askViewerClose('/repo/a.ts')).resolves.toBe('close')
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('不用进编辑:点进代码就能打字,打的字立刻带着行号出现,没改过时没有「保存」', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    expect(screen.queryByTestId('viewer-save')).toBeNull()
    fireEvent.change(screen.getByTestId('viewer-editor'), { target: { value: `// 新的第一行\n${CODE}` } })
    expect(document.querySelector('[data-line="1"]')?.textContent).toBe('// 新的第一行')
    expect(screen.getByTestId('viewer-code').getAttribute('data-viewer-lines')).toBe('5')
    expect(screen.getByTestId('viewer-save')).toBeTruthy()
    fireEvent.change(screen.getByTestId('viewer-editor'), { target: { value: CODE } })
    expect(screen.queryByTestId('viewer-save')).toBeNull()
  })

  it('没读全的大文件只能看:存下去会把后半截丢掉', async () => {
    installPort({ readContent: vi.fn(async () => ({ success: true as const, content: CODE, size: 6_000_000 })) })
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    expect(screen.getByTestId('viewer-editor')).toHaveProperty('readOnly', true)
    act(() => useViewerSource.getState().setDraft('/repo/a.ts', 'x'))
    expect(await useViewerSource.getState().save('/repo/a.ts')).toMatchObject({ ok: false, reason: 'not-editable' })
  })

  it('markdown 的「编辑」换到源码,换回渲染看到的是改过的字', async () => {
    installPort({ readContent: vi.fn(async () => ({ success: true as const, content: '# 旧标题\n', size: 12 })) })
    await open('/repo/readme.md')
    renderViewer(<Viewer />)
    expect(screen.queryByTestId('viewer-editor')).toBeNull()
    await editViaMenu()
    fireEvent.change(screen.getByTestId('viewer-editor'), { target: { value: '# 新标题\n' } })
    act(() => useViewerSource.getState().setView('/repo/readme.md', { showSource: false }))
    expect(screen.getByTestId('viewer-markdown').textContent).toContain('新标题')
  })

  it('代码上点右键出来的是文件菜单', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.contextMenu(screen.getByTestId('viewer-editor'))
    expect(screen.getByRole('menu')).toBeTruthy()
  })
})


describe('⌘L 跳转条:跳转的唯一入口', () => {
  it('⌘L 开条;输入行号回车 → 落当前行', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.keyDown(screen.getByTestId('file-viewer'), { key: 'l', metaKey: true })
    const bar = await screen.findByTestId('viewer-jump-bar')

    fireEvent.change(within(bar).getByLabelText('跳转到'), { target: { value: '3' } })
    fireEvent.keyDown(within(bar).getByLabelText('跳转到'), { key: 'Enter' })
    await waitFor(() => expect(inst().view.currentLine).toBe(3))
    expect(screen.queryByTestId('viewer-jump-bar')).toBeNull()
  })

  it('状态栏那格「行 n:1 ⌘L」是它的第二个入口', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.click(screen.getByTestId('viewer-jump'))
    expect(await screen.findByTestId('viewer-jump-bar')).toBeTruthy()
  })

  it('没接上的那两档**画出来**,写着「还没接上」,不藏起来(F2:检索已接真)', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.click(screen.getByTestId('viewer-jump'))
    const bar = await screen.findByTestId('viewer-jump-bar')
    expect(within(bar).getByText('符号')).toBeTruthy()
    expect(within(bar).getByText('检索命中')).toBeTruthy()
    expect(within(bar).getAllByText('还没接上')).toHaveLength(2)
  })

  it('⌘F 开的是同一条跳转条,而且把 `/` 前缀先打上', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.keyDown(screen.getByTestId('file-viewer'), { key: 'f', metaKey: true })
    const bar = await screen.findByTestId('viewer-jump-bar')
    expect((within(bar).getByRole('textbox') as HTMLInputElement).value).toBe('/')
  })

  it('检索:一行一条命中,↵ 走一个、到底绕回第一个,当前行跟着走', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.keyDown(screen.getByTestId('file-viewer'), { key: 'f', metaKey: true })
    const bar = await screen.findByTestId('viewer-jump-bar')
    const input = within(bar).getByRole('textbox')
    fireEvent.change(input, { target: { value: '/const' } })
    await waitFor(() =>
      expect(screen.getByTestId('viewer-jump-count').textContent).toBe('第 1 个 · 共 3 个'),
    )
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(inst().view.currentLine).toBe(1)
    expect(screen.getByTestId('viewer-jump-bar')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(inst().view.currentLine).toBe(2)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(inst().view.currentLine).toBe(3)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(inst().view.currentLine).toBe(1)
  })

  it('检索没有命中时如实说一句,不给一张空表', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.keyDown(screen.getByTestId('file-viewer'), { key: 'f', metaKey: true })
    const bar = await screen.findByTestId('viewer-jump-bar')
    fireEvent.change(within(bar).getByRole('textbox'), { target: { value: '/zzz' } })
    await waitFor(() => expect(screen.getByTestId('viewer-jump-empty')).toBeTruthy())
  })

  it('不按行寻址的体没有那一格(markdown 的渲染面)', async () => {
    installPort({ readContent: vi.fn(async () => ({ success: true, content: '# x', size: 3 })) })
    await open('/repo/README.md')
    renderViewer(<Viewer />)
    expect(screen.queryByTestId('viewer-jump')).toBeNull()
  })

  it('Esc 关掉跳转条,并认领这一下(退层链据 defaultPrevented 让位)', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer()
    fireEvent.keyDown(screen.getByTestId('file-viewer'), { key: 'l', metaKey: true })
    await screen.findByTestId('viewer-jump-bar')

    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      window.dispatchEvent(esc)
    })
    await waitFor(() => expect(screen.queryByTestId('viewer-jump-bar')).toBeNull())
    expect(esc.defaultPrevented).toBe(true)
  })

  it('点条外面**不**关它(原语默认是关的,这一档是显式关掉的)', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    fireEvent.keyDown(screen.getByTestId('file-viewer'), { key: 'l', metaKey: true })
    await screen.findByTestId('viewer-jump-bar')

    fireEvent.pointerDown(document.body)
    expect(screen.getByTestId('viewer-jump-bar')).toBeTruthy()
  })
})


describe('脚:26 的状态栏', () => {
  it('左段是这一型报的事实(语言 · 编码 · 换行符)', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    expect(within(screen.getByTestId('viewer-status')).getByText('typescript · UTF-8 · LF')).toBeTruthy()
  })

  it('只载了一段时中段报「已载入 x%」并给一颗「继续加载」', async () => {
    const port = installPort({
      readContent: vi.fn(async () => ({ success: true, content: CODE, size: 10 * 1024 * 1024 })),
    })
    await open('/repo/big.log')
    renderViewer(<Viewer />)
    expect(screen.getByText(/已载入/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '继续加载' }))
    await waitFor(() => expect(port.readContent).toHaveBeenCalledTimes(2))
  })

  it('Vim 开关就地换档:模式标出现,而且**不重挂**查看器(体还是同一个节点)', async () => {
    installPort()
    await open('/repo/a.ts')
    renderViewer(<Viewer />)
    const before = screen.getByTestId('viewer-code')
    fireEvent.click(screen.getByTestId('viewer-vim-toggle'))
    await waitFor(() => expect(screen.getByTestId('viewer-vim-mode').textContent).toBe('NORMAL'))
    expect(screen.getByTestId('viewer-code')).toBe(before)
    expect(inst().view.keymap).toBe('vim')
  })
})
