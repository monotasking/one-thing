import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ResourceReadView } from '@shared/ipc/resources'
import { ChangesPanel } from '../changes/ChangesPanel'
import { configureGitPort } from '../../data/git-port'
import type { GitPort } from '../../data/git-port'
import { resetChangesSource, statusQuery } from '../../data/changes-source'
import type { GitChangedFile } from '../../data/changes-source'
import { useFileOpenMode } from '../../data/file-open-mode'
import { openStateOf, useWorkbenchStore } from '../../workbench/store'
import { refId } from '../../workbench/kinds'
import { leavesOf } from '../../workbench/tree'
import { focusTree } from '../../focus/registry'
import { compareTabOf } from '../compare/compare-tabs'
import { gitChangesRef, worktreePlace } from '../kinds/git-changes-ref'
import { fileRef } from '../viewer/open-target'
import { t } from '../../i18n'
import { FocusDispatchHarness } from '../../test/focus-harness'
import '../kinds'


const ROOT = '/repo/a'
const A_PATH = 'src/a.ts'
const CHANGES_TAB = gitChangesRef(worktreePlace(ROOT))

const ok = (value: unknown): ResourceReadView => ({ kind: 'ok', value }) as ResourceReadView

const file = (path: string, over: Partial<GitChangedFile> = {}): GitChangedFile => ({
  path,
  status: 'modified',
  staged: false,
  unstaged: true,
  add: 3,
  del: 1,
  ...over,
})

const HEAD_TEXT = 'const a = 1\nconst b = 2\nconst c = 3\nconst d = 4\nconst e = 5\nconst f = 6\n'
const WORK_TEXT = 'const a = 1\nconst b = 3\nconst c = 3\nconst d = 4\nconst e = 5\nconst f = 7\n'

const version = (text: string, over: Record<string, unknown> = {}) => ({
  text,
  binary: false,
  truncated: false,
  bytes: text.length,
  ...over,
})

let status: () => ResourceReadView
let fileText: () => ResourceReadView
let calls: Record<string, number>
let holdStatus: (() => void) | null

function installPort(): void {
  calls = { status: 0, file: 0 }
  const port: GitPort = {
    ready: async () => undefined,
    read: vi.fn(async (_ref, name) => {
      calls[name] = (calls[name] ?? 0) + 1
      if (name === 'file') return fileText()
      if (holdStatus) await new Promise<void>((resolve) => (holdStatus = resolve))
      return status()
    }),
  }
  configureGitPort(port)
}

const openedState = (ref: { kind: string; key: string }) => {
  const st = useWorkbenchStore.getState()
  return openStateOf({ regions: st.regions, hidden: st.hidden, panelPath: st.panelPath }, ref)
}

const tabsOf = (ref: { kind: string; key: string }): number => {
  const id = refId(ref)
  return Object.values(useWorkbenchStore.getState().regions)
    .flatMap((tree) => leavesOf(tree))
    .reduce((n, leaf) => n + leaf.tabs.filter((tab) => refId(tab) === id).length, 0)
}

const rowsOnScreen = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-change-path]'))

function mount(root = ROOT) {
  return render(
    <>
      <FocusDispatchHarness />
      <ChangesPanel root={root} />
    </>,
  )
}

beforeEach(() => {
  resetChangesSource()
  installPort()
  status = () =>
    ok({
      repo: true,
      root: ROOT,
      branch: 'main',
      head: 'abc1234',
      files: [file(A_PATH), file('docs/b.md', { status: 'added', add: 9, del: 0 })],
      stat: { add: 12, del: 1, files: 2 },
    })
  fileText = () => ok({ path: A_PATH, head: version(HEAD_TEXT), work: version(WORK_TEXT) })
  holdStatus = null
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.getState().seed()
  useFileOpenMode.setState({ mode: 'stage' })
})

afterEach(() => {
  configureGitPort(undefined)
  resetChangesSource()
})

describe('六态', () => {
  it('initial:首载在飞时画骨架', async () => {
    holdStatus = () => {}
    mount()
    expect(await screen.findByTestId('changes-skeleton')).toBeTruthy()
    expect(screen.queryByTestId('changes-list')).toBeNull()
  })

  it('not-a-repo:`{repo:false}` 画一句话 + 路径,**零按钮**', async () => {
    status = () => ok({ repo: false })
    mount()
    const box = await screen.findByTestId('changes-not-repo')
    expect(box.textContent).toContain(t('diff.notRepo'))
    expect(box.textContent).toContain(ROOT)
    expect(box.querySelectorAll('button')).toHaveLength(0)
  })

  it('clean:一句话 + 分支名', async () => {
    status = () => ok({ repo: true, root: ROOT, branch: 'main', files: [], stat: { add: 0, del: 0, files: 0 } })
    mount()
    const box = await screen.findByTestId('changes-clean')
    expect(box.textContent).toContain(t('diff.clean'))
    expect(box.textContent).toContain('main')
  })

  it('ready:两行 + **首次把键盘位落到第一行**(而且什么都不打开)', async () => {
    mount()
    await screen.findByTestId('changes-list')
    const rows = rowsOnScreen()
    expect(rows.map((r) => r.getAttribute('data-change-path'))).toEqual([A_PATH, 'docs/b.md'])
    expect(rows[0].getAttribute('data-change-selected')).toBe('true')
    expect(tabsOf(CHANGES_TAB)).toBe(0)
    expect(calls.file).toBe(0)
  })

  it('error:通知行 + **后端原话** + 重试钮,而且旧屏不清', async () => {
    mount()
    await screen.findByTestId('changes-list')
    status = () => ({ kind: 'denied', reason: 'outside the sandbox' }) as ResourceReadView
    await act(async () => {
      await statusQuery.get(ROOT).refetch()
    })
    const row = await screen.findByTestId('changes-error')
    expect(row.textContent).toContain('outside the sandbox')
    expect(row.querySelector('button')).toBeTruthy()
    expect(rowsOnScreen()).toHaveLength(2)
  })

  it('refetching:旧屏一格不动,骨架**不回来**', async () => {
    mount()
    await screen.findByTestId('changes-list')
    const before = rowsOnScreen()[0]

    holdStatus = () => {}
    act(() => void statusQuery.get(ROOT).refetch())
    await waitFor(() => expect(statusQuery.get(ROOT).get().inflight).toBe(true))

    expect(screen.queryByTestId('changes-skeleton')).toBeNull()
    expect(rowsOnScreen()[0]).toBe(before)
  })
})

describe('批⑤:列与正文拆开', () => {
  it('缺省**只有列** —— 一块正文都不画,分隔杆也不在', async () => {
    mount()
    await screen.findByTestId('changes-list')
    expect(screen.queryByTestId('compare-scroll')).toBeNull()
    expect(screen.queryByTestId('compare-view')).toBeNull()
    expect(screen.queryByTestId('changes-splitter')).toBeNull()
  })

  it('单击一行 → 开「看改动」那一格,换一行还是同一格,落点按当下这一档(出厂 = 中央区)', async () => {
    mount()
    await screen.findByTestId('changes-list')
    act(() => rowsOnScreen()[0].click())
    const ref = CHANGES_TAB
    expect(openedState(ref)).toBe('shown')
    expect(useWorkbenchStore.getState().regions.center).toBeDefined()
    expect(compareTabOf(refId(ref)).path).toBe(A_PATH)
    act(() => rowsOnScreen()[1].click())
    expect(tabsOf(ref)).toBe(1)
    expect(compareTabOf(refId(ref)).path).toBe('docs/b.md')
  })

  it('单击开的是**改动**那一格,不是那个文件', async () => {
    mount()
    await screen.findByTestId('changes-list')
    act(() => rowsOnScreen()[0].click())
    expect(openedState(CHANGES_TAB)).toBe('shown')
    expect(openedState(fileRef(`${ROOT}/${A_PATH}`))).toBeNull()
  })

  it('↵ 走**同一条路**,只多一件:点名把焦点送进开出来的那一格', async () => {
    const spy = vi.spyOn(focusTree, 'activateScope')
    mount()
    await screen.findByTestId('changes-list')
    const ref = CHANGES_TAB

    act(() => rowsOnScreen()[0].click())
    expect(spy.mock.calls.some(([, opts]) => opts?.owner === refId(ref))).toBe(false)

    await act(async () => {
      fireEvent.keyDown(rowsOnScreen()[0], { key: 'Enter' })
      await Promise.resolve()
    })
    expect(
      spy.mock.calls.some(([scope, opts]) => scope === 'compare' && opts?.owner === refId(ref)),
    ).toBe(true)
    spy.mockRestore()
  })

  it('`panel` 那一档:面板里长出分栏 + 内联正文,**中央区一格不多**', async () => {
    useFileOpenMode.setState({ mode: 'panel' })
    mount()
    await screen.findByTestId('changes-list')
    act(() => rowsOnScreen()[0].click())

    expect(await screen.findByTestId('changes-splitter')).toBeTruthy()
    const view = await screen.findByTestId('compare-view')
    await waitFor(() => expect(view.dataset.compareFile).toBe(A_PATH))
    expect(tabsOf(CHANGES_TAB)).toBe(0)
  })

  it('行尾那颗开态点:开着才画,而且画的是**这一行**那一格', async () => {
    mount()
    await screen.findByTestId('changes-list')
    expect(rowsOnScreen()[0].getAttribute('data-change-open')).toBeNull()
    act(() => rowsOnScreen()[0].click())
    await waitFor(() => expect(rowsOnScreen()[0].getAttribute('data-change-open')).toBe('shown'))
    expect(rowsOnScreen()[1].getAttribute('data-change-open')).toBeNull()
  })

  it('**双击零处理器**(壳禁令:双击不作动作触发)', async () => {
    mount()
    await screen.findByTestId('changes-list')
    act(() => {
      rowsOnScreen()[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(tabsOf(CHANGES_TAB)).toBe(0)
    expect(screen.queryByTestId('compare-scroll')).toBeNull()
  })

  it('右键一行能做的事', async () => {
    mount()
    await screen.findByTestId('changes-list')
    act(() => {
      fireEvent.contextMenu(rowsOnScreen()[0], { clientX: 40, clientY: 60 })
    })
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((el) => el.textContent)).toEqual([
      t('diff.menuOpenChange'),
      t('compare.openInNewTab'),
      t('diff.menuOpenFile'),
      t('files.openWith'),
      t('git.quote'),
      t('git.copyPath'),
      t('files.reveal'),
    ])
  })

  it('菜单里的「打开改动」与单击同一条路', async () => {
    mount()
    await screen.findByTestId('changes-list')
    act(() => {
      fireEvent.contextMenu(rowsOnScreen()[0], { clientX: 40, clientY: 60 })
    })
    const open = await screen.findByText(t('diff.menuOpenChange'))
    act(() => open.click())
    expect(openedState(CHANGES_TAB)).toBe('shown')
  })

  it('已删除的那一行:「在查看器里打开文件」与「在文件管理器里显示」**按不动**', async () => {
    status = () =>
      ok({
        repo: true,
        root: ROOT,
        files: [file('gone.ts', { status: 'deleted', add: 0, del: 4 })],
        stat: { add: 0, del: 4, files: 1 },
      })
    mount()
    await screen.findByTestId('changes-list')
    act(() => {
      fireEvent.contextMenu(rowsOnScreen()[0], { clientX: 40, clientY: 60 })
    })
    const items = await screen.findAllByRole('menuitem')
    const disabled = items.filter((el) => (el as HTMLButtonElement).disabled).map((el) => el.textContent)
    expect(disabled).toEqual([t('diff.menuOpenFile'), t('git.quote'), t('files.reveal')])
    expect(openedState(CHANGES_TAB)).toBeNull()
  })
})

describe('超量:2 000 行', () => {
  it('画得出来,而且**刷新一次之后旧行是同一个 DOM 节点**(零重挂)', async () => {
    const many = Array.from({ length: 2000 }, (_, i) => file(`src/mod-${i}/a.ts`))
    status = () => ok({ repo: true, root: ROOT, files: many, stat: { add: 6000, del: 2000, files: 2000 } })
    mount()
    await screen.findByTestId('changes-list')
    const before = rowsOnScreen()
    expect(before.length).toBeGreaterThan(0)
    const firstNode = before[0]

    await act(async () => {
      await statusQuery.get(ROOT).refetch()
    })

    const after = rowsOnScreen()
    expect(after[0]).toBe(firstNode)
    expect(after.length).toBe(before.length)
  })
})
