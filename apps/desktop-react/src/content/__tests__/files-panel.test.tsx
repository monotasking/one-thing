import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMemo } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { FilesDirectoryEntry } from '@shared/ipc/files'
import { FilesPanel, retargetFilesRoot } from '../FilesPanel'
import { dirRef, DIR_KIND } from '../kinds/dir-ref'
import { openSessionDirectory } from '../files-launcher'
import { configureFilesPort } from '../../data/files-port'
import type { FilesPort } from '../../data/files-port'
import { FILES_ROW_H, useFilesSource } from '../../data/files-source'
import { useViewerSource } from '../../data/viewer-source'
import { ViewerCloseHost } from '../viewer/close-hub'
import { FILE_OPEN_MODES, FILE_OPEN_MODE_LABELS, useFileOpenMode } from '../../data/file-open-mode'
import { t } from '../../i18n'
import { sessionMutation, useSessionsSource } from '../../data/sessions-source'
import { configureSessionsPort } from '../../data/sessions-port'
import { configureDialogPort } from '../../data/dialog-port'
import { useExposeStore } from '../../expose/store'
import { useStageStore } from '../../stage/store'
import { useNotifyStore } from '../../services/notify-store'
import { ONETHING_DIR, seedSessionsSource } from '../../data/__fixtures__/sessions'
import { FOCUS_SCOPES } from '../../focus/scopes'
import { focusTree } from '../../focus/registry'
import { FocusDispatchHarness } from '../../test/focus-harness'
import { useWorkbenchStore } from '../../workbench/store'
import { focusIntoScopeOf } from '../../workbench/kinds'
import { leavesOf, refIdsOf } from '../../workbench/tree'
import '../kinds'
import { pinMacUserAgent } from '../../test/mac-ua'


const ROOT = ONETHING_DIR
const SESSION_WITH_DIR = 'os-provider'
const SESSION_WITHOUT_DIR = 'lo-notes'

function entry(name: string, type: 'file' | 'directory', at = ROOT): FilesDirectoryEntry {
  return { name, path: `${at}/${name}`, type }
}

const TREE: Record<string, FilesDirectoryEntry[]> = {
  [ROOT]: [entry('packages', 'directory'), entry('README.md', 'file')],
  [`${ROOT}/packages`]: [entry('core', 'directory', `${ROOT}/packages`)],
  [`${ROOT}/packages/core`]: [entry('engine.ts', 'file', `${ROOT}/packages/core`)],
}

function installPort(overrides: Partial<FilesPort> = {}): FilesPort {
  const port: FilesPort = {
    ready: async () => undefined,
    listDirectory: vi.fn(async (path: string) =>
      TREE[path]
        ? { success: true, entries: TREE[path] }
        : { success: false, error: 'Failed to list directory' },
    ),
    stat: vi.fn(async (path: string) => ({
      success: true,
      type: 'directory' as const,
      path: path === '~' ? '/home/me' : path,
    })),
    readContent: vi.fn(async () => ({
      success: true,
      content: 'export const engine = 1\n',
      size: 24,
    })),
    saveContent: vi.fn(async () => ({ success: true })),
    reveal: vi.fn(async () => ({ success: true })),
    list: vi.fn(async () => ({ success: true, files: [], entries: [] })),
    ...overrides,
  }
  configureFilesPort(port)
  return port
}

const REAL_SESSION_ACTIONS = {
  setWorkingDirectory: useSessionsSource.getState().setWorkingDirectory,
}

beforeEach(() => {
  ;(window as unknown as { onethingHost?: unknown }).onethingHost = { clientAction: async () => ({ ok: true }) }
})
afterEach(() => {
  delete (window as unknown as { onethingHost?: unknown }).onethingHost
})

beforeEach(() => {
  pinMacUserAgent()
  useStageStore.setState({ locale: 'zh' })
  useSessionsSource.setState(REAL_SESSION_ACTIONS)
  seedSessionsSource()
  useExposeStore.setState({ envSessionId: SESSION_WITH_DIR })
  useFilesSource.getState().reset()
  useViewerSource.getState().reset()
  useWorkbenchStore.getState().reset()
  useNotifyStore.setState({ items: [] })
  useFileOpenMode.setState({ mode: 'panel' })
  configureDialogPort({ showOpen: async () => ({ canceled: true, filePaths: [], unavailable: true }) })
})

afterEach(() => {
  focusTree.reset()
  configureDialogPort(undefined)
})

function FilesHarness() {
  const regions = useWorkbenchStore((st) => st.regions)
  const root = useMemo(() => {
    for (const tree of [regions.center, ...Object.values(regions)]) {
      for (const leaf of tree ? leavesOf(tree) : []) {
        for (const tab of leaf.tabs) if (tab.kind === DIR_KIND) return tab.key
      }
    }
    return null
  }, [regions])
  return root === null ? null : <FilesPanel root={root} />
}

function renderFiles(root: string = ROOT) {
  act(() => {
    useWorkbenchStore.getState().openRef(dirRef(root))
  })
  return render(
    <>
      <FocusDispatchHarness />
      <FilesHarness />
    </>,
  )
}

async function renderSessionFiles() {
  const view = render(
    <>
      <FocusDispatchHarness />
      <FilesHarness />
    </>,
  )
  await act(async () => {
    await openSessionDirectory()
  })
  return view
}

function shownRoot(): string {
  return screen.getByTestId('files-root').getAttribute('data-root') ?? ''
}

function row(path: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-file-path="${path}"]`)
  if (!el) throw new Error(`树上没有这一行:${path}`)
  return el
}

function viewerPath(): string | null {
  return (
    document.querySelector('[data-testid="file-viewer"]')?.getAttribute('data-viewer-path') ?? null
  )
}

async function rowMenu(path: string): Promise<void> {
  fireEvent.contextMenu(row(path))
  await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
}

async function openWithSubmenu(): Promise<void> {
  fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(`^${t('files.openWith')}`) }))
  await waitFor(() => expect(screen.getByText('主区域')).toBeTruthy())
}

async function closeViaMenu(path: string): Promise<void> {
  fireEvent.contextMenu(row(path))
  await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
  fireEvent.click(screen.getByText('关闭'))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}

describe('内容表:files 这一格是真面板', () => {
  it('`dir` 那一种画的是真树,不是写死的三行', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())
    expect(screen.queryByText('model-capability.ts')).toBeNull()
    expect(shownRoot()).toBe(ROOT)
  })

  it('面板里不再有第二个「文件」大标题(tab 已经叫这个名字)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())
    expect(screen.queryByRole('heading', { name: '文件' })).toBeNull()
  })
})

describe('根:目录那块启动瓦开出来的那一格', () => {
  it('点瓦 = 开一格 `dir:<活跃会话的工作目录>`,面板头上如实显示', async () => {
    const port = installPort()
    await renderSessionFiles()
    await waitFor(() => expect(shownRoot()).toBe(ROOT))
    const allRefs = Object.values(useWorkbenchStore.getState().regions)
      .flatMap((tree) => refIdsOf(tree))
    expect(allRefs).toContain(`${DIR_KIND}:${ROOT}`)
    expect(port.listDirectory).toHaveBeenCalledWith(ROOT)
    expect(port.stat).not.toHaveBeenCalled()
  })

  it('会话没有工作目录时退主目录,并**说出来**(那句话现在长在告知条上)', async () => {
    useExposeStore.setState({ envSessionId: SESSION_WITHOUT_DIR })
    installPort({
      listDirectory: vi.fn(async () => ({ success: true, entries: [] })),
    })
    await renderSessionFiles()
    await waitFor(() =>
      expect(screen.getByText('这条会话没有工作目录,显示的是主目录')).toBeTruthy(),
    )
    expect(screen.getByTestId('files-no-workdir')).toBeTruthy()
    expect(shownRoot()).toBe('/home/me')
  })

  it('用户自己打开的**别的**目录不说那句话(它与这条会话无关)', async () => {
    useExposeStore.setState({ envSessionId: SESSION_WITHOUT_DIR })
    installPort()
    await act(async () => {
      await openSessionDirectory()
    })
    renderFiles(`${ROOT}/packages`)
    await waitFor(() => expect(shownRoot()).toBe(`${ROOT}/packages`))
    expect(screen.queryByTestId('files-no-workdir')).toBeNull()
  })
})

describe('面包屑:各段可点回跳', () => {
  it('路径逐段画出来,尾段是当前所在(不是钮)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(shownRoot()).toBe(ROOT))
    const parts = ROOT.split('/').filter(Boolean)
    const last = parts[parts.length - 1]
    expect(screen.queryByRole('button', { name: last })).toBeNull()
    for (const part of parts.slice(0, -1)) {
      expect(screen.getByRole('button', { name: part })).toBeTruthy()
    }
  })

  it('深路径把**中段**折成 `…`;那条完整路径仍然原样挂在 data-root 上', async () => {
    const deep = '/a/b/c/d/e/f'
    useExposeStore.setState({ envSessionId: SESSION_WITH_DIR })
    installPort({ listDirectory: vi.fn(async () => ({ success: true, entries: [] })) })
    renderFiles()
    await waitFor(() => expect(shownRoot()).toBe(ROOT))
    await act(async () => {
      retargetFilesRoot(ROOT, deep)
    })
    await waitFor(() => expect(shownRoot()).toBe(deep))
    const crumbs = screen.getByTestId('files-root')
    expect(crumbs.textContent).toContain('…')
    expect(within(crumbs).getByRole('button', { name: 'a' })).toBeTruthy()
    expect(within(crumbs).queryByRole('button', { name: 'c' })).toBeNull()
    expect(crumbs.textContent).toContain('f')
  })

  it('点一个祖先段 = 根挪过去,并拉那一层的内容', async () => {
    const parts = ROOT.split('/').filter(Boolean)
    const parent = `/${parts.slice(0, -1).join('/')}`
    const port = installPort({
      listDirectory: vi.fn(async (path: string) =>
        path === parent
          ? { success: true, entries: [entry('sibling', 'directory', parent)] }
          : TREE[path]
            ? { success: true, entries: TREE[path] }
            : { success: false, error: 'Failed to list directory' },
      ),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: parts[parts.length - 2] }))
    await waitFor(() => expect(shownRoot()).toBe(parent))
    expect(port.listDirectory).toHaveBeenCalledWith(parent)
    await waitFor(() => expect(screen.getByText('sibling')).toBeTruthy())
    expect(screen.queryByTestId('files-no-workdir')).toBeNull()
  })
})

describe('行:二形标识(字标 | 图标)', () => {
  it('目录走图标那一形(展开换 FolderOpen),语言走字标那一形', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())

    const dir = row(`${ROOT}/packages`)
    const md = row(`${ROOT}/README.md`)
    expect(dir.getAttribute('data-file-form')).toBe('icon')
    expect(dir.getAttribute('data-file-icon')).toBe('FolderClosed')
    expect(dir.getAttribute('data-file-tone')).toBe('dir')
    expect(md.getAttribute('data-file-form')).toBe('brand')
    expect(md.getAttribute('data-file-brand')).toBe('md')
    expect(md.getAttribute('data-file-icon')).toBeNull()
    expect(md.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;base64,/)

    fireEvent.click(screen.getByText('packages'))
    await waitFor(() =>
      expect(row(`${ROOT}/packages`).getAttribute('data-file-icon')).toBe('FolderOpen'),
    )
    fireEvent.click(screen.getByText('core'))
    await waitFor(() => expect(screen.getByText('engine.ts')).toBeTruthy())
    expect(row(`${ROOT}/packages/core/engine.ts`).getAttribute('data-file-brand')).toBe('ts')
  })

  it('有官方 logo 的语言画 logo;没有包的脸时才落回字标方章', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    const md = row(`${ROOT}/README.md`)
    expect(md.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(md.querySelector('[data-ext]')).toBeNull()
  })

  it('隐藏文件整行标出来(淡显靠这一格,不靠正则散在组件里)', async () => {
    installPort({
      listDirectory: vi.fn(async () => ({
        success: true,
        entries: [entry('.gitignore', 'file'), entry('README.md', 'file')],
      })),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('.gitignore')).toBeTruthy())
    expect(row(`${ROOT}/.gitignore`).getAttribute('data-file-hidden')).toBe('true')
    expect(row(`${ROOT}/README.md`).getAttribute('data-file-hidden')).toBeNull()
  })

  it('行上没有大小 / 时间 —— 那两个数只活在详情浮层上', async () => {
    installPort({
      listDirectory: vi.fn(async () => ({
        success: true,
        entries: [
          {
            name: 'README.md',
            path: `${ROOT}/README.md`,
            type: 'file' as const,
            size: 4096,
            mtimeMs: 1_700_000_000_000,
          },
        ],
      })),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    expect(row(`${ROOT}/README.md`).textContent).toBe('README.md')
  })

  it('行尾那枚常驻 reveal 钮已退役(它的活儿在详情浮层与行菜单里)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    expect(screen.queryAllByLabelText('在文件管理器中显示')).toEqual([])
  })
})

describe('打开 ≠ 选中', () => {
  it('点一行 = 选中它;点开一个文件 = 那一行**另外**挂一颗打开点', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())

    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(row(`${ROOT}/packages`).getAttribute('data-file-selected')).toBe('true'))
    expect(document.querySelector('[data-testid="files-open-dot"]')).toBeNull()

    fireEvent.click(screen.getByText('README.md'))
    await waitFor(() => expect(row(`${ROOT}/README.md`).getAttribute('data-file-open')).toBe('shown'))
    expect(row(`${ROOT}/README.md`).getAttribute('data-file-selected')).toBe('true')
    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(row(`${ROOT}/packages`).getAttribute('data-file-selected')).toBe('true'))
    expect(row(`${ROOT}/README.md`).getAttribute('data-file-open')).toBe('shown')
    expect(row(`${ROOT}/README.md`).getAttribute('data-file-selected')).toBeNull()
  })
})

describe('树不卸载:零重挂', () => {
  it('点「重新读取」:重拉在飞时旧行还在屏上,同一批 DOM 节点,零骨架', async () => {
    const held = new Map<string, () => void>()
    let live = false
    installPort({
      listDirectory: vi.fn((path: string) => {
        const answer = TREE[path]
          ? { success: true as const, entries: TREE[path] }
          : { success: false as const, error: 'Failed to list directory' }
        if (!live) return Promise.resolve(answer)
        return new Promise<typeof answer>((resolve) => {
          held.set(path, () => resolve(answer))
        })
      }),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByText('core')).toBeTruthy())
    const kept = [row(`${ROOT}/packages`), row(`${ROOT}/packages/core`), row(`${ROOT}/README.md`)]

    live = true
    await act(async () => {
      fireEvent.click(screen.getByLabelText('重新读取'))
      await Promise.resolve()
    })

    expect([row(`${ROOT}/packages`), row(`${ROOT}/packages/core`), row(`${ROOT}/README.md`)]).toEqual(
      kept,
    )
    expect(within(screen.getByTestId('files-tree')).queryByRole('status')).toBeNull()

    await act(async () => {
      for (const release of held.values()) release()
      await Promise.resolve()
    })
    expect([row(`${ROOT}/packages`), row(`${ROOT}/packages/core`), row(`${ROOT}/README.md`)]).toEqual(
      kept,
    )
  })

  it('开一个文件不重挂树(打开态是 viewer state,key 不跟着它变)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    const before = row(`${ROOT}/packages`)

    fireEvent.click(screen.getByText('README.md'))
    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeTruthy())
    expect(row(`${ROOT}/packages`)).toBe(before)

    await closeViaMenu(`${ROOT}/README.md`)
    await waitFor(() => expect(screen.queryByTestId('file-viewer')).toBeNull())
    expect(row(`${ROOT}/packages`)).toBe(before)
  })

  it('开 → 换 → 关三连,树上那些行**一个都没有重挂**(分栏的硬约束)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByText('core')).toBeTruthy())
    const kept = [row(`${ROOT}/packages`), row(`${ROOT}/packages/core`), row(`${ROOT}/README.md`)]

    fireEvent.click(screen.getByText('README.md'))
    await waitFor(() =>
      expect(viewerPath()).toBe(`${ROOT}/README.md`),
    )
    expect([row(`${ROOT}/packages`), row(`${ROOT}/packages/core`), row(`${ROOT}/README.md`)]).toEqual(
      kept,
    )

    fireEvent.click(screen.getByText('core'))
    await waitFor(() => expect(screen.getByText('engine.ts')).toBeTruthy())
    fireEvent.click(screen.getByText('engine.ts'))
    await waitFor(() =>
      expect(viewerPath()).toBe(`${ROOT}/packages/core/engine.ts`),
    )
    expect([row(`${ROOT}/packages`), row(`${ROOT}/packages/core`), row(`${ROOT}/README.md`)]).toEqual(
      kept,
    )

    await closeViaMenu(`${ROOT}/packages/core/engine.ts`)
    await waitFor(() => expect(screen.queryByTestId('file-viewer')).toBeNull())
    expect([row(`${ROOT}/packages`), row(`${ROOT}/packages/core`), row(`${ROOT}/README.md`)]).toEqual(
      kept,
    )
  })

  it('展开一层改的是扁平化行数组,**不是**重建一棵组件树', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    const readme = row(`${ROOT}/README.md`)

    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByText('core')).toBeTruthy())
    expect(row(`${ROOT}/README.md`)).toBe(readme)
  })
})

describe('树:懒展开与全部收起', () => {
  it('一开始只有一层;点目录才把下一层拉回来', async () => {
    const port = installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())
    expect(screen.queryByText('core')).toBeNull()
    expect(port.listDirectory).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByText('core')).toBeTruthy())

    fireEvent.click(screen.getByText('core'))
    await waitFor(() => expect(screen.getByText('engine.ts')).toBeTruthy())
    expect(port.listDirectory).toHaveBeenCalledTimes(3)
  })

  it('再点一下收起,但缓存留着 —— 不重新问一遍', async () => {
    const port = installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())
    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByText('core')).toBeTruthy())
    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.queryByText('core')).toBeNull())
    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByText('core')).toBeTruthy())
    expect(port.listDirectory).toHaveBeenCalledTimes(2)
  })

  it('「全部收起」一层不留,**但不清缓存**(再展开不重新问后端)', async () => {
    const port = installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())
    expect(screen.getByLabelText('全部收起')).toHaveProperty('disabled', true)

    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByText('core')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('全部收起'))
    await waitFor(() => expect(screen.queryByText('core')).toBeNull())

    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByText('core')).toBeTruthy())
    expect(port.listDirectory).toHaveBeenCalledTimes(2)
  })
})

describe('三种「还没有内容」各说各的', () => {
  it('空目录一行斜体灰,占一格正常行高', async () => {
    installPort({ listDirectory: vi.fn(async () => ({ success: true, entries: [] })) })
    renderFiles()
    await waitFor(() => expect(screen.getByText('这个目录是空的')).toBeTruthy())
  })

  it('懒展开画的是骨架短横,不是「正在读取…」四个字', async () => {
    let release: (() => void) | undefined
    installPort({
      listDirectory: vi.fn(
        () =>
          new Promise<{ success: true; entries: FilesDirectoryEntry[] }>((resolve) => {
            release = () => resolve({ success: true, entries: [entry('a.ts', 'file')] })
          }),
      ),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy())
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('正在读取…')
    expect(screen.queryByText('正在读取…')).toBeNull()
    await act(async () => {
      release?.()
    })
  })

  it('没权限说没权限,带后端原话,并且**就地给一颗「重试」**(只重拉这一层)', async () => {
    const listDirectory = vi.fn(async () => ({
      success: false as const,
      error: 'EACCES: permission denied, scandir',
    }))
    installPort({ listDirectory })
    await renderSessionFiles()
    await waitFor(() => expect(screen.getByText('没有权限读这个目录')).toBeTruthy())
    expect(screen.getByText('EACCES: permission denied, scandir')).toBeTruthy()

    listDirectory.mockClear()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(listDirectory).toHaveBeenCalledWith(ROOT))
  })

  it('别的失败说读不到 —— 与「空」「没权限」三句不同的话', async () => {
    installPort({ listDirectory: vi.fn(async () => ({ success: false, error: 'boom' })) })
    await renderSessionFiles()
    await waitFor(() => expect(screen.getByText('读不到这个目录')).toBeTruthy())
  })
})

describe('无工作目录:告知条 + 绑定', () => {
  it('宿主没有对话框时「绑定…」退到一行输入,打的是 updateWorkingDirectory', async () => {
    useExposeStore.setState({ envSessionId: SESSION_WITHOUT_DIR })
    const setWorkingDirectory = vi.fn(async () => ({ ok: true as const }))
    useSessionsSource.setState({ setWorkingDirectory })
    installPort({ listDirectory: vi.fn(async () => ({ success: true, entries: [] })) })
    await renderSessionFiles()
    await waitFor(() => expect(screen.getByTestId('files-no-workdir')).toBeTruthy())

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '绑定…' }))
    })
    const input = screen.getByLabelText('输入工作目录的绝对路径')
    fireEvent.change(input, { target: { value: '/work/here' } })
    fireEvent.click(screen.getByRole('button', { name: '确定' }))
    await waitFor(() =>
      expect(setWorkingDirectory).toHaveBeenCalledWith(SESSION_WITHOUT_DIR, '/work/here'),
    )
  })

  it('绑不上就**留在原地说**:输入行不收,后端原话跟在后面', async () => {
    useExposeStore.setState({ envSessionId: SESSION_WITHOUT_DIR })
    useSessionsSource.setState({
      setWorkingDirectory: vi.fn(async () => ({ ok: false as const, error: 'sandbox root' })),
    })
    installPort({ listDirectory: vi.fn(async () => ({ success: true, entries: [] })) })
    await renderSessionFiles()
    await waitFor(() => expect(screen.getByTestId('files-no-workdir')).toBeTruthy())

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '绑定…' }))
    })
    fireEvent.change(screen.getByLabelText('输入工作目录的绝对路径'), {
      target: { value: '/nope' },
    })
    fireEvent.click(screen.getByRole('button', { name: '确定' }))
    await waitFor(() => expect(screen.getByText('没能绑定工作目录')).toBeTruthy())
    expect(screen.getByText('sandbox root')).toBeTruthy()
    expect(screen.getByLabelText('输入工作目录的绝对路径')).toHaveProperty('value', '/nope')
  })

  it('绑定在飞时:确认钮 aria-busy,而且连点不发第二发(律③逐格)', async () => {
    useExposeStore.setState({ envSessionId: SESSION_WITHOUT_DIR })
    let release: ((value: { success: true }) => void) | undefined
    const updateWorkingDirectory = vi.fn(
      () => new Promise<{ success: true }>((resolve) => { release = resolve }),
    )
    configureSessionsPort({
      ready: async () => undefined,
      listMeta: async () => ({ success: true, sessions: [] }),
      getSegments: async () => ({ success: true, segments: [] }),
      getMessagesPage: async () => ({ success: true, messages: [] }),
      getUserMarkers: async () => ({ success: true, markers: [] }),
      create: async () => ({ success: false, error: 'not stubbed' }),
      updateWorkingDirectory,
      updatePin: async () => ({ success: true }),
      rename: async () => ({ success: true }),
      delete: async () => ({ success: true }),
      onSessionEvent: () => () => undefined,
      onSessionLifecycle: () => () => undefined,
    })
    installPort({ listDirectory: vi.fn(async () => ({ success: true, entries: [] })) })
    await renderSessionFiles()
    await waitFor(() => expect(screen.getByTestId('files-no-workdir')).toBeTruthy())

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '绑定…' }))
    })
    fireEvent.change(screen.getByLabelText('输入工作目录的绝对路径'), {
      target: { value: '/work/here' },
    })
    const confirm = screen.getByRole('button', { name: '确定' })
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBe('true'))

    fireEvent.click(confirm)
    expect(updateWorkingDirectory).toHaveBeenCalledTimes(1)

    await act(async () => {
      release?.({ success: true })
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.queryByTestId('files-bind-row')).toBeNull())
  })

  it('忙态是**那一条会话**那一格的账:别处发起也照说,别的会话在飞则不动', async () => {
    useExposeStore.setState({ envSessionId: SESSION_WITHOUT_DIR })
    let release: ((value: { success: true }) => void) | undefined
    configureSessionsPort({
      ready: async () => undefined,
      listMeta: async () => ({ success: true, sessions: [] }),
      getSegments: async () => ({ success: true, segments: [] }),
      getMessagesPage: async () => ({ success: true, messages: [] }),
      getUserMarkers: async () => ({ success: true, markers: [] }),
      create: async () => ({ success: false, error: 'not stubbed' }),
      updateWorkingDirectory: () =>
        new Promise<{ success: true }>((resolve) => { release = resolve }),
      updatePin: async () => ({ success: true }),
      rename: async () => ({ success: true }),
      delete: async () => ({ success: true }),
      onSessionEvent: () => () => undefined,
      onSessionLifecycle: () => () => undefined,
    })
    installPort({ listDirectory: vi.fn(async () => ({ success: true, entries: [] })) })
    await renderSessionFiles()
    await waitFor(() => expect(screen.getByTestId('files-no-workdir')).toBeTruthy())
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '绑定…' }))
    })
    const confirm = screen.getByRole('button', { name: '确定' })
    expect(confirm.getAttribute('aria-busy')).toBeNull()

    await act(async () => {
      void sessionMutation.run({ kind: 'workdir', sessionId: '别人', workingDirectory: '/x' })
      await Promise.resolve()
    })
    expect(confirm.getAttribute('aria-busy')).toBeNull()
    const releaseOther = release
    release = undefined

    await act(async () => {
      void sessionMutation.run({
        kind: 'workdir',
        sessionId: SESSION_WITHOUT_DIR,
        workingDirectory: '/y',
      })
      await Promise.resolve()
    })
    await waitFor(() => expect(confirm.getAttribute('aria-busy')).toBe('true'))

    await act(async () => {
      releaseOther?.({ success: true })
      release?.({ success: true })
      await Promise.resolve()
    })
  })
})

describe('行菜单:行尾 ⋯ 与右键是同一张表', () => {
  async function openMenu(path: string) {
    fireEvent.contextMenu(row(path))
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
  }

  it('右键出菜单,行尾 ⋯ 出的是同一张 —— 两个手势一张表', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())

    await openMenu(`${ROOT}/README.md`)
    const byContext = screen.getAllByRole('menuitem').map((el) => el.textContent)
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    fireEvent.click(screen.getByTestId(`files-more:${ROOT}/README.md`))
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(byContext)
  })

  function openModeOptions() {
    const labels = new Set(FILE_OPEN_MODES.map((m) => t(FILE_OPEN_MODE_LABELS[m])))
    return screen.getAllByRole('menuitemradio').filter((el) => labels.has(el.textContent ?? ''))
  }

  it('「打开方式」六档全在,勾在当下那一档,选了就记住', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openMenu(`${ROOT}/README.md`)
    expect(openModeOptions()).toHaveLength(0)
    await openWithSubmenu()

    const options = openModeOptions()
    expect(options).toHaveLength(6)
    expect(options.map((el) => el.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
      'false',
    ])

    fireEvent.click(screen.getByText('主区域'))
    await waitFor(() => expect(useFileOpenMode.getState().mode).toBe('stage'))
  })

  it('W4:六档全通,禁灰与「下一批」那句注脚一并退役', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openMenu(`${ROOT}/README.md`)

    await openWithSubmenu()
    const options = openModeOptions()
    expect(options).toHaveLength(6)
    expect(options.filter((el) => el.hasAttribute('disabled'))).toHaveLength(0)
    expect(screen.queryAllByText('架子与浮窗的标签下一批')).toHaveLength(0)
    expect(screen.queryAllByText('还没接上')).toHaveLength(0)
  })

  it('选一档非面板落点 = 那块瓦当场被摆过去(选档即生效)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    fireEvent.click(row(`${ROOT}/README.md`))
    await waitFor(() => expect(useViewerSource.getState().instances[`${ROOT}/README.md`]).toBeTruthy())
    await rowMenu(`${ROOT}/README.md`)
    await openWithSubmenu()
    fireEvent.click(screen.getByText('主区域'))
    await waitFor(() => expect(useFileOpenMode.getState().mode).toBe('stage'))
    await waitFor(() =>
      expect(
        refIdsOf(useWorkbenchStore.getState().regions.center).includes(`file:${ROOT}/README.md`),
      ).toBe(true),
    )
    await waitFor(() => expect(screen.queryByTestId('file-viewer')).toBeNull())
  })

  it('目录那一行菜单说「展开 / 收起」,文件说「打开查看」', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())

    await openMenu(`${ROOT}/packages`)
    expect(screen.getByText('展开')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    await openMenu(`${ROOT}/README.md`)
    expect(screen.getByText('打开查看')).toBeTruthy()
  })

  it('复制路径:**菜单不关**,那一条就地变「已复制路径」,零通知', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openMenu(`${ROOT}/README.md`)

    fireEvent.click(screen.getByText('复制路径'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${ROOT}/README.md`))
    await waitFor(() => expect(screen.getByText('已复制路径')).toBeTruthy())
    expect(screen.getByRole('menu')).toBeTruthy()
    expect(useNotifyStore.getState().items).toEqual([])
  })

  it('菜单里的「在文件管理器中显示」把整条路径交下去', async () => {
    const port = installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openMenu(`${ROOT}/README.md`)
    fireEvent.click(screen.getByText('在文件管理器中显示'))
    await waitFor(() => expect(port.reveal).toHaveBeenCalledWith(`${ROOT}/README.md`))
  })
})

describe('底部提示行:分栏开着时让位给正文', () => {
  it('没开查看器时它在(它是这块面唯一说得出「右键有菜单」的地方)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    expect(document.querySelector('[data-panel-hint]')).toBeTruthy()
  })

  it('分栏一开就收起来,关掉查看器又回来', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    fireEvent.click(row(`${ROOT}/README.md`))
    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeTruthy())
    expect(document.querySelector('[data-panel-hint]')).toBeNull()

    await closeViaMenu(`${ROOT}/README.md`)
    await waitFor(() => expect(screen.queryByTestId('file-viewer')).toBeNull())
    expect(document.querySelector('[data-panel-hint]')).toBeTruthy()
  })

  it('查看器摆去别的落点时它照旧在 —— 那时这块面里没有分栏', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    act(() => useFileOpenMode.setState({ mode: 'float' }))
    fireEvent.click(row(`${ROOT}/README.md`))
    await waitFor(() =>
      expect(useViewerSource.getState().instances[`${ROOT}/README.md`]).toBeTruthy(),
    )
    expect(document.querySelector('[data-panel-hint]')).toBeTruthy()
  })
})

describe('详情:附属浮层(不是打断式对话框)', () => {
  async function openDetail(name: string) {
    const target = screen.getByText(name)
    const path = target.closest('[data-file-path]')?.getAttribute('data-file-path') ?? ''
    fireEvent.contextMenu(target)
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
    fireEvent.click(screen.getByText('详情'))
    await waitFor(() => expect(screen.getByTestId('files-detail')).toBeTruthy())
    return path
  }

  it('双击**不再**开详情(09-01 裁定:触控板双指点按与右键打架)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    const target = screen.getByText('README.md')
    fireEvent.click(target)
    fireEvent.doubleClick(target)
    await Promise.resolve()
    expect(screen.queryByTestId('files-detail')).toBeNull()
  })

  it('它是 role=dialog 但**没有 aria-modal**,而且不压遮罩 —— 树还在', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openDetail('README.md')

    const pop = screen.getByRole('dialog')
    expect(pop.getAttribute('aria-modal')).toBeNull()
    expect(row(`${ROOT}/packages`)).toBeTruthy()
  })

  it('⌘I 是它的第二个入口(全局 keymap 里没人占 `i`,所以这一下归当前那一行)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    act(() => row(`${ROOT}/README.md`).focus())
    fireEvent.keyDown(row(`${ROOT}/README.md`), { key: 'i', metaKey: true })
    await waitFor(() => expect(screen.getByTestId('files-detail')).toBeTruthy())
  })

  it('作用域实例注入的 `commands` 名单 = FOCUS_SCOPES.files.answers 的命令集合', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    const node = focusTree.dump().nodes.find((n) => n.scope === 'files')
    expect(node?.keys.slice().sort()).toEqual([
      ...new Set(FOCUS_SCOPES.files.answers?.map((a) => a.command) ?? []),
    ].sort())
  })

  it('W7-c:`activateScope("files")` 把焦点送到**一行**上,不是送到面板根上', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    act(() => {
      focusTree.activateScope('files', { reason: 'open' })
    })
    const active = document.activeElement as HTMLElement | null
    expect(active?.getAttribute('data-file-path'), '落在一行上').toBeTruthy()
    expect(active?.closest('[data-testid="files-panel"]'), '而且那一行在这块面里').toBeTruthy()
  })

  it('W7-c:`dir` 自述 focusInto = files', () => {
    expect(focusIntoScopeOf(dirRef('/x'))).toBe('files')
  })

  it('一行都没拿焦点时 ⌘I **不接** —— 交不出处理器,这一下原样落给全局命令表', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    act(() => screen.getByTestId('files-panel').focus())
    const handled = fireEvent.keyDown(screen.getByTestId('files-panel'), { key: 'i', metaKey: true })
    expect(handled).toBe(true)
    expect(screen.queryByTestId('files-detail')).toBeNull()
  })

  it('三格元信息 + 一条完整路径;数走 stat 那一口', async () => {
    const port = installPort({
      stat: vi.fn(async () => ({
        success: true,
        type: 'file' as const,
        path: `${ROOT}/README.md`,
        size: 4096,
        mtimeMs: Date.UTC(2026, 7, 31, 4, 5),
      })),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openDetail('README.md')

    expect(port.stat).toHaveBeenCalledWith(`${ROOT}/README.md`)
    expect(screen.getByText('类型')).toBeTruthy()
    expect(screen.getByText('文件')).toBeTruthy()
    await waitFor(() =>
      expect(screen.getByTestId('files-detail-size').textContent).toBe('4.0 KB'),
    )
    expect(screen.getByTestId('files-detail-mtime').textContent).toMatch(/2026/)
    expect(within(screen.getByTestId('files-detail')).getByText(`${ROOT}/README.md`)).toBeTruthy()
  })

  it('详情再问一次砸了:上一次那四格留在屏上,错误并陈', async () => {
    let ok = true
    installPort({
      stat: vi.fn(async () =>
        ok
          ? {
              success: true as const,
              type: 'file' as const,
              path: `${ROOT}/README.md`,
              size: 4096,
            }
          : { success: false as const, error: 'EACCES: permission denied, stat' },
      ),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openDetail('README.md')
    await waitFor(() => expect(screen.getByTestId('files-detail-size').textContent).toBe('4.0 KB'))

    ok = false
    fireEvent.keyDown(document, { key: 'Escape' })
    await openDetail('README.md')

    await waitFor(() => expect(screen.getByText('EACCES: permission denied, stat')).toBeTruthy())
    expect(screen.getByTestId('files-detail-size').textContent).toBe('4.0 KB')
  })

  it('目录:一样出详情,类型说「目录」,而且没有「预览打开」那颗钮', async () => {
    installPort({
      stat: vi.fn(async () => ({
        success: true,
        type: 'directory' as const,
        path: `${ROOT}/packages`,
      })),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())
    await openDetail('packages')

    expect(screen.getByText('目录')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '预览打开' })).toBeNull()
    expect(screen.getByTestId('files-detail-size').textContent).toBe('—')
    expect(screen.getByTestId('files-detail-mtime').textContent).toBe('—')
  })

  it('菜单里的「展开」与单击是同一个动作', async () => {
    const port = installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())
    fireEvent.contextMenu(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
    fireEvent.click(screen.getByText('展开'))
    await waitFor(() => expect(port.listDirectory).toHaveBeenCalledWith(`${ROOT}/packages`))
  })

  it('「在文件管理器中显示」把整条路径交下去;做不到弹一条 error', async () => {
    const port = installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openDetail('README.md')
    fireEvent.click(
      within(screen.getByTestId('files-detail')).getByRole('button', { name: '在文件管理器中显示' }),
    )
    await waitFor(() => expect(port.reveal).toHaveBeenCalledWith(`${ROOT}/README.md`))
    expect(useNotifyStore.getState().items).toEqual([])
  })

  it('reveal 在飞:那颗钮 aria-busy 但不禁用,连点不发第二发', async () => {
    let release: ((value: { success: true }) => void) | undefined
    const port = installPort({
      reveal: vi.fn(() => new Promise<{ success: true }>((resolve) => { release = resolve })),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openDetail('README.md')
    const btn = within(screen.getByTestId('files-detail')).getByRole('button', {
      name: '在文件管理器中显示',
    })

    await act(async () => {
      fireEvent.click(btn)
      await Promise.resolve()
    })
    expect(btn.getAttribute('aria-busy')).toBe('true')
    expect(btn.hasAttribute('disabled')).toBe(false)

    fireEvent.click(btn)
    expect(port.reveal).toHaveBeenCalledTimes(1)

    await act(async () => {
      release?.({ success: true })
      await Promise.resolve()
    })
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBeNull())
  })

  it('reveal 做不到就弹一条 error —— 点了没反应是最坏的那一种', async () => {
    installPort({
      reveal: vi.fn(async () => ({
        success: false,
        error: 'Revealing local files is not available in the web server runtime.',
      })),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openDetail('README.md')
    fireEvent.click(
      within(screen.getByTestId('files-detail')).getByRole('button', { name: '在文件管理器中显示' }),
    )
    await waitFor(() =>
      expect(useNotifyStore.getState().items.map((x) => [x.level, x.title])).toEqual([
        ['error', '没能在文件管理器中定位'],
      ]),
    )
  })

  it('复制路径:就地反馈(⧉ 换 ✓ 并转 accent),**不产生一条通知**', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openDetail('README.md')

    fireEvent.click(within(screen.getByTestId('files-detail')).getByRole('button', { name: /复制路径/ }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${ROOT}/README.md`))
    await waitFor(() =>
      expect(within(screen.getByTestId('files-detail')).getByText('已复制')).toBeTruthy(),
    )
    expect(useNotifyStore.getState().items).toEqual([])
  })

  it('stat 失败:说读不到,并留下后端原话(不借预览那句「这个文件」)', async () => {
    installPort({
      stat: vi.fn(async () => ({ success: false, error: 'EACCES: permission denied, stat' })),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())
    await openDetail('packages')
    await waitFor(() => expect(screen.getByText('没有权限读这一项的信息')).toBeTruthy())
    expect(screen.getByText('EACCES: permission denied, stat')).toBeTruthy()
  })

  it('Esc 关掉详情(逃生口)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openDetail('README.md')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('files-detail')).toBeNull())
  })

  it('点浮层外面就散(它是附属,不是打断)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await openDetail('README.md')
    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(screen.queryByTestId('files-detail')).toBeNull())
  })
})

describe('窗口化:大目录只画看得见的那一段', () => {
  const BIG = 600

  it('六百行的目录只渲染窗口内的那几十行,而卷轴仍然是整表那么长', async () => {
    installPort({
      listDirectory: vi.fn(async () => ({
        success: true,
        entries: Array.from({ length: BIG }, (_, i) => entry(`file-${i}.ts`, 'file')),
      })),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('file-0.ts')).toBeTruthy())

    const body = screen.getByTestId('files-tree')
    Object.defineProperty(body, 'clientHeight', { value: 10 * FILES_ROW_H, configurable: true })
    await act(async () => {
      fireEvent.scroll(body, { target: { scrollTop: 0 } })
    })

    const rendered = () => document.querySelectorAll('[data-file-path]').length
    expect(rendered()).toBe(19)
    expect(rendered()).toBeLessThan(BIG)

    await act(async () => {
      fireEvent.scroll(body, { target: { scrollTop: 300 * FILES_ROW_H } })
    })
    expect(rendered()).toBe(27)
    expect(document.querySelector('[data-file-path$="file-0.ts"]')).toBeNull()
    expect(document.querySelector(`[data-file-path="${ROOT}/file-300.ts"]`)).toBeTruthy()
  })
})

describe('面板内分栏:单击文件 = 在此打开', () => {
  it('单击一个文件 = 右列长出来,树还在(不是盖住)', async () => {
    const port = installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    expect(document.querySelector('[data-viewer="open"]')).toBeNull()

    fireEvent.click(screen.getByText('README.md'))
    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeTruthy())
    expect(port.readContent).toHaveBeenCalledWith(`${ROOT}/README.md`, expect.any(Number))
    expect(document.querySelector('[data-viewer="open"]')).toBeTruthy()
    expect(row(`${ROOT}/packages`)).toBeTruthy()
    expect(screen.getByTestId('files-tree')).toBeTruthy()
  })

  it('再单击别的文件 = **就地换内容**(不是开第二块)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('packages')).toBeTruthy())
    fireEvent.click(screen.getByText('README.md'))
    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeTruthy())

    fireEvent.click(screen.getByText('packages'))
    await waitFor(() => expect(screen.getByText('core')).toBeTruthy())
    fireEvent.click(screen.getByText('core'))
    await waitFor(() => expect(screen.getByText('engine.ts')).toBeTruthy())
    fireEvent.click(screen.getByText('engine.ts'))

    await waitFor(() => expect(viewerPath()).toBe(`${ROOT}/packages/core/engine.ts`))
    expect(screen.getAllByTestId('file-viewer')).toHaveLength(1)
    expect(row(`${ROOT}/packages/core/engine.ts`).getAttribute('data-file-open')).toBe('shown')
    expect(row(`${ROOT}/README.md`).getAttribute('data-file-open')).toBeNull()
  })

  it('把一份**藏着的**文件关掉 = 它从隐藏表里也一起走(树行那颗空心点当场灭)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    await rowMenu(`${ROOT}/README.md`)
    await openWithSubmenu()
    fireEvent.click(screen.getByText('主区域'))
    await waitFor(() => expect(useFileOpenMode.getState().mode).toBe('stage'))
    fireEvent.click(row(`${ROOT}/README.md`))
    await waitFor(() =>
      expect(refIdsOf(useWorkbenchStore.getState().regions.center)).toContain(
        `file:${ROOT}/README.md`,
      ),
    )
    await rowMenu(`${ROOT}/README.md`)
    fireEvent.click(screen.getByText('隐藏'))
    await waitFor(() =>
      expect(row(`${ROOT}/README.md`).getAttribute('data-file-open')).toBe('hidden'),
    )
    await rowMenu(`${ROOT}/README.md`)
    fireEvent.click(screen.getByText('关闭'))
    await waitFor(() => expect(useWorkbenchStore.getState().hidden).toEqual([]))
    expect(row(`${ROOT}/README.md`).getAttribute('data-file-open')).toBeNull()
    expect(useViewerSource.getState().instances[`${ROOT}/README.md`]).toBeUndefined()
  })

  it('Esc 收起查看区回全树', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    fireEvent.click(screen.getByText('README.md'))
    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeTruthy())

    act(() => screen.getByTestId('files-panel').focus())
    fireEvent.keyDown(screen.getByTestId('files-panel'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('file-viewer')).toBeNull())
    expect(document.querySelector('[data-viewer="open"]')).toBeNull()
    expect(row(`${ROOT}/README.md`).getAttribute('data-file-open')).toBeNull()
  })

  describe('身份带:面板内那一格也有檐', () => {
    function stripClose(): HTMLElement {
      const el = document.querySelector<HTMLElement>(
        '[data-testid="file-viewer"] [role="tab"] [class*="close"]',
      )
      if (!el) throw new Error('身份带上没有那颗 ✕')
      return el
    }

    async function openReadme(): Promise<void> {
      await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
      fireEvent.click(screen.getByText('README.md'))
      await waitFor(() => expect(viewerPath()).toBe(`${ROOT}/README.md`))
    }

    it('查看器盒子里**恰有一条** tablist,它说得出文件名,✕ 在场', async () => {
      installPort()
      renderFiles()
      await openReadme()

      const box = screen.getByTestId('file-viewer')
      expect(box.querySelectorAll('[role="tablist"]')).toHaveLength(1)
      expect(box.firstElementChild).toBe(screen.getByTestId('viewer-strip'))

      const tab = box.querySelector('[role="tab"]')!
      expect(tab.getAttribute('aria-selected')).toBe('true')
      expect(tab.textContent).toContain('README.md')
      expect(stripClose()).toBeTruthy()
      expect(box.querySelector('[data-testid^="pane-split"]')).toBeNull()
      expect(box.querySelector('[data-testid^="pane-hidden"]')).toBeNull()
    })

    it('单击 ✕ = 关掉这一格;树上那些行**一个都没有重挂**', async () => {
      installPort()
      renderFiles()
      await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
      fireEvent.click(screen.getByText('packages'))
      await waitFor(() => expect(screen.getByText('core')).toBeTruthy())
      const kept = [row(`${ROOT}/packages`), row(`${ROOT}/packages/core`), row(`${ROOT}/README.md`)]

      await openReadme()
      fireEvent.click(stripClose())

      await waitFor(() => expect(screen.queryByTestId('file-viewer')).toBeNull())
      expect(document.querySelector('[data-viewer="open"]')).toBeNull()
      expect([
        row(`${ROOT}/packages`),
        row(`${ROOT}/packages/core`),
        row(`${ROOT}/README.md`),
      ]).toEqual(kept)
      expect(useViewerSource.getState().instances[`${ROOT}/README.md`]).toBeUndefined()
      expect(row(`${ROOT}/README.md`).getAttribute('data-file-open')).toBeNull()
    })

    it('脏文件先问一句:「取消」不关,「不保存」才关', async () => {
      installPort()
      act(() => {
        useWorkbenchStore.getState().openRef(dirRef(ROOT))
      })
      render(
        <>
          <FocusDispatchHarness />
          <FilesHarness />
          <ViewerCloseHost />
        </>,
      )
      await openReadme()

      act(() => {
        useViewerSource.getState().startEditing(`${ROOT}/README.md`)
        useViewerSource.getState().setDraft(`${ROOT}/README.md`, 'changed')
      })

      fireEvent.click(stripClose())
      await waitFor(() => expect(screen.getByText('还有没保存的改动')).toBeTruthy())
      fireEvent.click(screen.getByText('取消'))
      await waitFor(() => expect(screen.queryByText('还有没保存的改动')).toBeNull())
      expect(viewerPath()).toBe(`${ROOT}/README.md`)

      fireEvent.click(stripClose())
      await waitFor(() => expect(screen.getByText('还有没保存的改动')).toBeTruthy())
      fireEvent.click(screen.getByText('不保存'))
      await waitFor(() => expect(screen.queryByTestId('file-viewer')).toBeNull())
    })
  })

  it('查看区没开时 Esc **不接** —— 让它原样往上冒(外壳还有自己的 Esc 分层)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    let bubbled = false
    const panel = screen.getByTestId('files-panel')
    panel.parentElement?.addEventListener('keydown', () => {
      bubbled = true
    })
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(bubbled).toBe(true)
  })

  it('详情面上那颗钮说「打开查看」,按下去开的是查看器', async () => {
    installPort({
      stat: vi.fn(async () => ({
        success: true,
        type: 'file' as const,
        path: `${ROOT}/README.md`,
      })),
    })
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    fireEvent.contextMenu(screen.getByText('README.md'))
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy())
    fireEvent.click(screen.getByText('详情'))
    await waitFor(() => expect(screen.getByTestId('files-detail')).toBeTruthy())
    expect(screen.queryByTestId('file-viewer')).toBeNull()

    fireEvent.click(within(screen.getByTestId('files-detail')).getByRole('button', { name: '打开查看' }))
    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeTruthy())
  })
})


describe('↵ 开文件:焦点进查看器', () => {
  it('同一个文件再按一次 ↵,焦点照样进查看器', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())

    const target = row(`${ROOT}/README.md`)
    act(() => target.focus())
    fireEvent.keyDown(target, { key: 'Enter' })
    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeTruthy())
    await waitFor(() =>
      expect(document.activeElement?.closest('[data-focus-scope="viewer"]')).toBeTruthy(),
    )

    act(() => row(`${ROOT}/README.md`).focus())
    expect(document.activeElement?.closest('[data-focus-scope="files"]')).toBeTruthy()
    fireEvent.keyDown(row(`${ROOT}/README.md`), { key: 'Enter' })
    await waitFor(() =>
      expect(document.activeElement?.closest('[data-focus-scope="viewer"]')).toBeTruthy(),
    )
  })

  it('单击不送:焦点留在树这块面里(拍点 1 的 (a) 档)', async () => {
    installPort()
    renderFiles()
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy())
    const target = row(`${ROOT}/README.md`)
    act(() => target.focus())
    fireEvent.click(target)
    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeTruthy())
    expect(document.activeElement).toBe(target)
  })
})
