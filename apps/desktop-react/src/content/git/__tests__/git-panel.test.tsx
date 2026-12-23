import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { configureGitBackendForTest, gitRefsQuery, resetGitSource } from '../../../data/git-source'
import { t } from '../../../i18n'
import { FocusDispatchHarness } from '../../../test/focus-harness'
import { leavesOf } from '../../../workbench/tree'
import { useWorkbenchStore } from '../../../workbench/store'
import { gitChangesPlaceOf, gitChangesRef } from '../../kinds/git-changes-ref'
import { switchableBranches } from '../BranchSwitcher'
import { GitChangesView } from '../GitChangesView'
import { GitPanel } from '../GitPanel'
import { useGitViews } from '../git-view-store'
import { fakeGit, oidOf, refsOf, REPO } from './git-fixture'
import '../../kinds'

function mount(over: Parameters<typeof fakeGit>[0] = {}) {
  const git = fakeGit(over)
  configureGitBackendForTest(git.backend)
  render(
    <>
      <FocusDispatchHarness />
      <GitPanel workdir={REPO} />
    </>,
  )
  return git
}

const commits = () => screen.findByTestId('git-commits')
const row = (n: number) => document.querySelector<HTMLElement>(`[data-git-commit="${oidOf(n)}"]`) as HTMLElement
const refRow = (name: string) => document.querySelector<HTMLElement>(`[data-git-ref="refs/heads/${name}"]`) as HTMLElement
const openTabs = () => Object.values(useWorkbenchStore.getState().regions).flatMap((tree) => leavesOf(tree)).flatMap((leaf) => leaf.tabs)

beforeEach(() => {
  resetGitSource()
  useGitViews.setState({ byWorkdir: {}, flat: false })
})

afterEach(() => {
  configureGitBackendForTest(undefined)
})

describe('GitPanel', () => {
  it('每一行有说明、作者和时间;缺省选中最新一笔,右边是它的改动与说明', async () => {
    mount()
    await commits()
    expect(row(3).textContent).toContain('第 3 笔')
    expect(row(3).textContent).toContain('林一')
    expect(row(2).textContent).toContain('周二')
    expect(row(3).getAttribute('aria-selected')).toBe('true')
    expect((await screen.findByTestId('git-files')).textContent).toContain('a.ts')
    await waitFor(() => expect(screen.getByTestId('git-commit-words').textContent).toContain('说明正文'))
  })

  it('有没提交的改动时,最上面多一行', async () => {
    const { backend } = fakeGit()
    mount({ changes: async (workdir, target) => ({ ...(await backend.changes(workdir, 'x')), target }) })
    await commits()
    const first = document.querySelector('[data-testid="git-commits"] [data-virtual-index="0"]') as HTMLElement
    expect(first.textContent).toBe(t('git.uncommitted'))
    expect(first.getAttribute('aria-selected')).toBe('true')
  })

  it('点一条分支只看它的提交,点全部分支回来', async () => {
    const { backend } = mount()
    await commits()
    fireEvent.click(refRow('elsewhere'))
    await waitFor(() => expect(backend.log.mock.calls.at(-1)?.[1]).toMatchObject({ ref: 'refs/heads/elsewhere' }))
    expect(refRow('elsewhere').getAttribute('aria-selected')).toBe('true')
    fireEvent.click(within(screen.getByTestId('git-branches')).getByText(t('git.allBranches')))
    expect(refRow('elsewhere').getAttribute('aria-selected')).toBe('false')
  })

  it('点一个文件,在主区开出看改动的标签,并记着要看哪个文件', async () => {
    mount()
    await screen.findByTestId('git-files')
    fireEvent.click(await waitFor(() => document.querySelector('[data-git-file="src/a.ts"]') as HTMLElement))
    const places = openTabs().map(gitChangesPlaceOf).filter((place) => place !== null)
    expect(places).toContainEqual({ workdir: REPO, target: oidOf(3), from: null, name: '第 3 笔' })
  })

  it('上下键走行', async () => {
    mount()
    const list = await commits()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(row(2).getAttribute('aria-selected')).toBe('true')
    expect(list.getAttribute('aria-activedescendant')).toBe(row(2).id)
  })

  it('右键分支 → 从这里新建 → 名字不合法时不让点,建好就关', async () => {
    const { backend } = mount()
    await commits()
    fireEvent.contextMenu(refRow('elsewhere'))
    fireEvent.click(await screen.findByText(t('git.newBranchHere')))
    const name = await screen.findByTestId('git-new-branch-name')
    const create = screen.getByRole('button', { name: t('git.createAndSwitch') }) as HTMLButtonElement
    fireEvent.change(name, { target: { value: '有 空格' } })
    expect(screen.getByText(t('git.nameInvalid'))).toBeTruthy()
    expect(create.disabled || create.getAttribute('aria-disabled') === 'true').toBe(true)
    fireEvent.change(name, { target: { value: 'fresh' } })
    fireEvent.click(create)
    await waitFor(() => expect(backend.createBranch).toHaveBeenCalledWith(REPO, { name: 'fresh', from: 'refs/heads/elsewhere' }))
    await waitFor(() => expect(screen.queryByTestId('git-new-branch')).toBeNull())
    expect(gitRefsQuery(REPO).get().data?.head.branch).toBe('refs/heads/main')
  })

  it('后端说不行时,原因写在名字下面,框不关', async () => {
    mount({
      createBranch: async () => {
        throw new Error('被拒绝了')
      },
    })
    await commits()
    fireEvent.click(screen.getByTestId('git-new-branch-button'))
    fireEvent.change(await screen.findByTestId('git-new-branch-name'), { target: { value: 'fresh' } })
    fireEvent.click(screen.getByRole('button', { name: t('git.createAndSwitch') }))
    expect(await screen.findByText('被拒绝了')).toBeTruthy()
    expect(screen.getByTestId('git-new-branch')).toBeTruthy()
  })

  it('不是仓库就说不是仓库', async () => {
    mount({ refs: async () => null })
    expect((await screen.findByTestId('git-not-repo')).textContent).toBe(t('diff.notRepo'))
  })

  it('两千笔只画看得见的那一段', async () => {
    mount({ log: async () => ({ commits: Array.from({ length: 2000 }, (_, index) => ({ ...rowAt(2000 - index) })), next: null }) })
    const list = await commits()
    expect(list.querySelectorAll('[role="option"]').length).toBeLessThan(120)
  })
})

function rowAt(n: number) {
  return { oid: oidOf(n), parents: n > 1 ? [oidOf(n - 1)] : [], subject: `${n}`, author: '林一', authoredAt: n, committedAt: n }
}

describe('GitChangesView', () => {
  it('整个提交的改动连着列出来', async () => {
    const git = fakeGit()
    configureGitBackendForTest(git.backend)
    const place = { workdir: REPO, target: oidOf(3), from: null, name: '第 3 笔' }
    await act(async () => void render(<GitChangesView place={place} owner="tab" />))
    await waitFor(() => expect(screen.getAllByText('new line')).toHaveLength(2))
    expect(document.querySelectorAll('[data-git-section]')).toHaveLength(2)
    expect(gitChangesPlaceOf(gitChangesRef(place))).toEqual(place)
    expect(gitChangesPlaceOf({ kind: 'git-changes', key: 'broken' })).toBeNull()
  })
})

describe('switchableBranches', () => {
  it('当前分支在最前,远端只列本地没有的', () => {
    const refs = refsOf()
    const remote = (name: string) => ({ ...refs.refs[1], ref: `refs/remotes/origin/${name}`, name: `origin/${name}`, kind: 'remote' as const })
    const listed = switchableBranches({ ...refs, refs: [...refs.refs, remote('main'), remote('new-idea')] }, '')
    expect(listed.map((one) => one.name)).toEqual(['main', 'feature/graph', 'elsewhere', 'origin/new-idea'])
    expect(switchableBranches(refs, 'GRAPH').map((one) => one.name)).toEqual(['feature/graph'])
  })
})
