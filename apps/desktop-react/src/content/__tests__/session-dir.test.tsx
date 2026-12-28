import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionDir } from '../files/bind-workdir'
import { chooseNewSessionDir, resetPendingNewSessionDraft, useExposeStore } from '../../expose/store'
import { useSessionsSource } from '../../data/sessions-source'
import type { SessionSummary } from '../../expose/types'
import '../kinds'

const setWorkingDirectory = vi.fn(async () => ({ ok: true as const }))
const session = (id: string, projectId: string | null) => ({ id, title: id, projectId }) as unknown as SessionSummary

beforeEach(() => {
  resetPendingNewSessionDraft()
  setWorkingDirectory.mockClear()
  useSessionsSource.setState({ sessions: [session('s1', '/w/one')], setWorkingDirectory })
  useExposeStore.setState({ envSessionId: 's1' })
})
afterEach(cleanup)

describe('输入框下方的分支读哪个目录', () => {
  const Probe = ({ sessionId }: { sessionId: string }) => <output>{useSessionDir(sessionId).cwd ?? '无'}</output>

  it('每个会话读自己的目录;新会话页读刚选的目录', () => {
    const view = render(<Probe sessionId="s1" />)
    expect(screen.getByRole('status').textContent).toBe('/w/one')
    chooseNewSessionDir('/w/two')
    expect(screen.getByRole('status').textContent).toBe('/w/one')
    view.rerender(<Probe sessionId="" />)
    expect(screen.getByRole('status').textContent).toBe('/w/two')
  })
})
