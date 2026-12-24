import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { configureGitBackendForTest, resetGitSource } from '../../../data/git-source'
import { t } from '../../../i18n'
import type { GitBackend } from '../../../data/git-backend'
import { FocusDispatchHarness } from '../../../test/focus-harness'
import { gitChangesPlaceOf, gitChangesRef, worktreePlace } from '../../kinds/git-changes-ref'
import { REPO, changesOf, fakeGit, oidOf } from '../../git/__tests__/git-fixture'
import { useCompareOptions } from '../compare-options'
import { compareTabOf, showInTab } from '../compare-tabs'
import { CompareView } from '../CompareView'

const place = { workdir: REPO, target: oidOf(3), from: null, name: '第 3 笔' }
const OWNER = 'tab'

const long = (changed: readonly number[]) => Array.from({ length: 400 }, (_, index) => (changed.includes(index) ? `changed ${index}` : `line ${index}`)).join('\n')
const text = (value: string) => ({ text: value, binary: false, truncated: false, bytes: value.length })

async function open(over: Partial<GitBackend> = {}) {
  const git = fakeGit(over)
  configureGitBackendForTest(git.backend)
  await act(
    async () =>
      void render(
        <>
          <FocusDispatchHarness />
          <CompareView place={place} owner={OWNER} />
        </>,
      ),
  )
  return git.backend
}

const view = () => screen.getByTestId('compare-view')
const settled = (content: string) => waitFor(() => expect(view().dataset.compareContent).toBe(content))
const tones = (side: string) => Array.from(view().querySelectorAll<HTMLElement>(`[data-row-line][data-side="${side}"][data-tone]`), (row) => `${row.dataset.tone}:${row.textContent}`)
const press = (key: string, more: object = {}) => {
  act(() => screen.getByTestId('compare-scroll').focus())
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...more })
}
const current = () => view().querySelector('[data-row-line][data-on]')?.textContent

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(660)
  resetGitSource()
  useCompareOptions.setState({ view: 'split', spaces: 'exact', marks: 'words', foldSame: false })
  showInTab(OWNER, 'src/a.ts')
})

afterEach(() => {
  configureGitBackendForTest(undefined)
  vi.restoreAllMocks()
})

describe('看改动', () => {
  it('左边是改之前,右边是改之后,中间连着;改动的词单独标出来', async () => {
    await open()
    await settled('lines')
    expect(tones('before')).toEqual(['mod:old line'])
    expect(tones('after')).toEqual(['mod:new line', 'mod:second line'])
    expect(view().querySelectorAll('path[data-change]')).toHaveLength(1)
    expect(view().querySelector('mark')?.textContent).toBe('old')
    expect(screen.getByText(t('compare.count', { count: 1 }))).toBeTruthy()
    expect(screen.getByTestId('compare-heads').textContent).toContain(oidOf(3).slice(0, 7))
  })

  it('合并着看:改之前的灰,改之后的绿,连线不在了', async () => {
    await open()
    await settled('lines')
    act(() => screen.getByRole('radio', { name: t('compare.merged') }).click())
    expect(tones('before')).toEqual(['del:old line'])
    expect(tones('after')).toEqual(['add:new line', 'add:second line'])
    expect(view().querySelector('path[data-change]')).toBeNull()
  })

  it('F7 一处一处走;到头先说一声,再按一次才去下一个文件', async () => {
    const files: Record<string, string> = { 'src/deep/b.ts': long([10, 300]), 'src/a.ts': long([5]) }
    showInTab(OWNER, 'src/deep/b.ts')
    await open({ fileAt: async (_workdir, version, path) => text(version === oidOf(1) ? long([]) : files[path]) })
    await settled('lines')
    expect(current()).toBe('line 10')
    press('F7')
    await waitFor(() => expect(current()).toBe('line 300'))
    press('F7')
    expect(screen.getByRole('status').textContent).toBe(t('compare.againNext', { file: 'a.ts' }))
    expect(view().dataset.compareFile).toBe('src/deep/b.ts')
    press('F7')
    await waitFor(() => expect(view().dataset.compareFile).toBe('src/a.ts'))
    await waitFor(() => expect(current()).toBe('line 5'))
    press('F7', { shiftKey: true })
    press('F7', { shiftKey: true })
    await waitFor(() => expect(view().dataset.compareFile).toBe('src/deep/b.ts'))
    await waitFor(() => expect(current()).toBe('line 300'))
  })

  it('⌥→ 换到下一个文件,标签记得看到哪个文件', async () => {
    showInTab(OWNER, 'src/deep/b.ts')
    await open()
    await settled('lines')
    press('ArrowRight', { altKey: true })
    await waitFor(() => expect(view().dataset.compareFile).toBe('src/a.ts'))
    expect(compareTabOf(OWNER).path).toBe('src/a.ts')
    expect(screen.getByTestId('compare-next-file')).toHaveProperty('disabled', true)
  })

  it('收起没改动的行,点一下展开', async () => {
    useCompareOptions.setState({ foldSame: true })
    await open({ fileAt: async (_workdir, version) => text(version === oidOf(1) ? long([]) : long([200])) })
    await settled('lines')
    const folds = view().querySelectorAll<HTMLElement>('[data-compare-unfold="0"]')
    expect(folds).toHaveLength(2)
    expect(folds[0].textContent).toContain(t('compare.unfold', { count: 197 }))
    act(() => folds[0].click())
    expect(view().querySelector('[data-compare-unfold="0"]')).toBeNull()
  })

  it('一万行只画看得见的那一段', async () => {
    const many = Array.from({ length: 10_000 }, (_, index) => `row ${index}`)
    await open({ fileAt: async (_workdir, version) => text((version === oidOf(1) ? many : [...many, 'end']).join('\n')) })
    await settled('lines')
    expect(view().querySelectorAll('[data-row-line]').length).toBeLessThan(200)
  })

  it('新加的文件只有一栏,不标底色', async () => {
    const changes = changesOf(oidOf(3), ['src/a.ts'])
    await open({ changes: async () => ({ ...changes, files: [{ ...changes.files[0], change: 'added' }] }) })
    await settled('lines')
    expect(tones('after')).toEqual([])
    expect(view().querySelectorAll('[data-compare-pane]')).toHaveLength(1)
    expect(screen.getByTestId('compare-heads').textContent).toContain(t('compare.added', { version: oidOf(3).slice(0, 7) }))
  })

  it('图片前后并排看', async () => {
    showInTab(OWNER, 'logo.png')
    await open({ changes: async () => changesOf(oidOf(3), ['logo.png']), pictureAt: async (_workdir, version) => `data:image/png;base64,${version === oidOf(1) ? 'AAAA' : 'BBBB'}` })
    await settled('pictures')
    await waitFor(() => expect(Array.from(view().querySelectorAll('img'), (one) => one.src.slice(-4))).toEqual(['AAAA', 'BBBB']))
  })

  it('读不到就说原因,重试能好', async () => {
    let broken = true
    await open({
      changes: async () => {
        if (broken) throw new Error('仓库忙')
        return changesOf(oidOf(3), ['src/a.ts'])
      },
    })
    await settled('failed')
    expect(screen.getByRole('alert').textContent).toBe('仓库忙')
    broken = false
    await act(async () => screen.getByRole('button', { name: t('diff.retry') }).click())
    await settled('lines')
  })

  it('只差空白时,忽略空白就说两边一样', async () => {
    useCompareOptions.setState({ spaces: 'all' })
    await open({ fileAt: async (_workdir, version) => text(version === oidOf(1) ? 'a  b' : 'a b') })
    await settled('lines')
    expect(screen.getByText(t('compare.sameButSpaces'))).toBeTruthy()
  })
})

describe('看改动的标签', () => {
  it('没提交的改动总是同一格,固定的文件另开一格,坏的键读不出来', () => {
    expect(gitChangesPlaceOf(gitChangesRef(place))).toEqual(place)
    expect(gitChangesRef({ ...worktreePlace(REPO), name: '随便' })).toEqual(gitChangesRef(worktreePlace(REPO)))
    expect(gitChangesPlaceOf(gitChangesRef({ ...place, pin: 'src/a.ts' }))?.pin).toBe('src/a.ts')
    expect(gitChangesPlaceOf({ kind: 'git-changes', key: 'broken' })).toBeNull()
  })
})
