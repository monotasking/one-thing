import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand'
import { SessionDirTab } from '../SessionDirTab'
import { useShownSessionDir } from '../shown-session-dir'
import { NEW_AUTOMATION_REF, sessionRefOf } from '../session-ref'
import { chooseNewSessionDir, newSessionDirNow, resetPendingNewSessionDraft, useExposeStore } from '../../expose/store'
import { useSessionsSource } from '../../data/sessions-source'
import { useWorkbenchStore } from '../../workbench/store'
import { CENTER_REGION } from '../../workbench/regions'
import type { SessionSummary } from '../../expose/types'
import '../kinds'

const picked = vi.hoisted(() => ({ path: '/picked/other' }))
vi.mock('../../data/dialog-port', async (original) => ({
  ...(await original<object>()),
  pickDirectoryNative: async () => ({ kind: 'picked', path: picked.path }),
}))
vi.mock('../../data/sessions-sidebar', async (original) => {
  const backend = {
    store: createStore(() => ({
      dirs: { spaceId: 'default', items: [{ path: '/w/one', activeAt: 2 }, { path: '/w/two', activeAt: 1 }] },
      cards: new Map(),
    })),
  }
  return { ...(await original<object>()), sessionSidebar: () => backend }
})

const setWorkingDirectory = vi.fn(async () => ({ ok: true as const }))
const session = (id: string, projectId: string | null) => ({ id, title: id, projectId }) as unknown as SessionSummary

beforeEach(() => {
  resetPendingNewSessionDraft()
  setWorkingDirectory.mockClear()
  useSessionsSource.setState({ sessions: [session('s1', '/w/one')], setWorkingDirectory })
  useExposeStore.setState({ envSessionId: 's1' })
})
afterEach(cleanup)

const dirButton = () => screen.getByTestId('session-dir')

describe('会话前面那一格目录', () => {
  it('写目录名;点开列出用过的目录,当前的打勾;选另一个就换', () => {
    render(<SessionDirTab contentRef={sessionRefOf('s1')} />)
    expect(dirButton().textContent).toBe('one')
    fireEvent.click(dirButton())
    const rows = screen.getAllByRole('menuitemradio')
    expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    fireEvent.click(rows[1])
    expect(setWorkingDirectory).toHaveBeenCalledWith('s1', '/w/two')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('选当前那个目录不发请求', () => {
    render(<SessionDirTab contentRef={sessionRefOf('s1')} />)
    fireEvent.click(dirButton())
    fireEvent.click(screen.getAllByRole('menuitemradio')[0])
    expect(setWorkingDirectory).not.toHaveBeenCalled()
  })

  it('「选择其他文件夹…」走系统的选文件夹', async () => {
    render(<SessionDirTab contentRef={sessionRefOf('s1')} />)
    fireEvent.click(dirButton())
    fireEvent.click(screen.getByTestId('session-dir-other'))
    await vi.waitFor(() => expect(setWorkingDirectory).toHaveBeenCalledWith('s1', '/picked/other'))
  })

  it('新会话页:没有目录时写「选择工作目录」,选了只记下、不建会话', () => {
    useExposeStore.setState({ envSessionId: '' })
    render(<SessionDirTab contentRef={sessionRefOf('')} />)
    expect(dirButton().textContent).toMatch(/选择工作目录|Choose working directory/)
    fireEvent.click(dirButton())
    fireEvent.click(screen.getAllByRole('menuitemradio')[1])
    expect(newSessionDirNow()).toBe('/w/two')
    expect(dirButton().textContent).toBe('two')
    expect(setWorkingDirectory).not.toHaveBeenCalled()
  })

  it('新建自动化那一页没有这一格', () => {
    render(<SessionDirTab contentRef={NEW_AUTOMATION_REF} />)
    expect(screen.queryByTestId('session-dir')).toBeNull()
  })
})

describe('右上角的分支读哪个目录', () => {
  const Probe = () => <output>{useShownSessionDir() ?? '无'}</output>
  const show = (id: string) =>
    useWorkbenchStore.setState({
      regions: { [CENTER_REGION]: { kind: 'leaf', id: 'l', tabs: [sessionRefOf(id)], active: 0 } } as never,
    })

  it('看着会话读会话的目录;看着新会话页读刚选的目录', () => {
    show('s1')
    const view = render(<Probe />)
    expect(screen.getByRole('status').textContent).toBe('/w/one')
    show('')
    chooseNewSessionDir('/w/two')
    view.rerender(<Probe />)
    expect(screen.getByRole('status').textContent).toBe('/w/two')
  })
})
