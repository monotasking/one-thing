import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMutation } from '../../data/kernel'
import type { PermissionMode, PermissionModeBackend, PermissionModeWrite } from '../../data/permission-mode'
import { t } from '../../i18n'


const fake = vi.hoisted(() => ({
  backend: {} as PermissionModeBackend,
  mode: undefined as PermissionMode | undefined,
  writes: [] as PermissionModeWrite[],
}))

vi.mock('../../data/permission-mode', () => ({
  permissionModeBackend: () => fake.backend,
}))

const { PermissionPill } = await import('./PermissionPill')

function withSwitch(mode: PermissionMode | undefined): void {
  fake.mode = mode
  fake.writes = []
  fake.backend = {
    mode: {
      useMode: () => fake.mode,
      set: createMutation<PermissionModeWrite, void>('test.permissionMode', {
        key: (input) => input.sessionId,
        run: async (input) => {
          fake.writes.push(input)
        },
      }),
    },
  }
}

afterEach(() => {
  cleanup()
  fake.backend = {}
})

describe('PermissionPill', () => {
  it('这台后端没有这只开关(旧后端):什么都不画', () => {
    fake.backend = {}
    render(<PermissionPill sessionId="s1" />)
    expect(screen.queryByTestId('permission-pill')).toBeNull()
  })

  it('还不知道是哪一档:不画(不拿猜的值顶)', () => {
    withSwitch(undefined)
    render(<PermissionPill sessionId="s1" />)
    expect(screen.queryByTestId('permission-pill')).toBeNull()
  })

  it('先问我:写「先问我」、名字说得出是哪一档;点一下切到直接动手', async () => {
    withSwitch({ direct: false, followsProject: false })
    render(<PermissionPill sessionId="s1" />)
    const pill = screen.getByTestId('permission-pill')
    expect(pill.textContent).toBe(t('composer.permissionAsk'))
    expect(pill.getAttribute('data-permission-mode')).toBe('ask')
    expect(pill.getAttribute('aria-label')).toBe(t('composer.permission', { state: t('composer.permissionAsk') }))
    expect(pill.getAttribute('aria-disabled')).toBeNull()
    vi.useFakeTimers()
    try {
      act(() => {
        fireEvent.mouseEnter(pill)
        vi.advanceTimersByTime(2_000)
      })
      expect(screen.getByRole('tooltip').textContent).toBe(t('composer.permissionName'))
      act(() => {
        fireEvent.mouseLeave(pill)
      })
    } finally {
      vi.useRealTimers()
    }
    await act(async () => {
      fireEvent.click(pill)
    })
    expect(fake.writes).toEqual([{ sessionId: 's1', direct: true }])
  })

  it('直接动手:写「直接动手」、图标那一格换档;点一下切回先问我', async () => {
    withSwitch({ direct: true, followsProject: false })
    render(<PermissionPill sessionId="" />)
    const pill = screen.getByTestId('permission-pill')
    expect(pill.textContent).toBe(t('composer.permissionDirect'))
    expect(pill.getAttribute('data-permission-mode')).toBe('direct')
    await act(async () => {
      fireEvent.click(pill)
    })
    expect(fake.writes).toEqual([{ sessionId: '', direct: false }])
  })

  it('线程跟着项目:写项目那一档、aria-disabled、点不动;悬停说去项目的主聊天里切', async () => {
    withSwitch({ direct: true, followsProject: true })
    render(<PermissionPill sessionId="t1" />)
    const pill = screen.getByTestId('permission-pill')
    expect(pill.textContent).toBe(t('composer.permissionDirect'))
    expect(pill.getAttribute('aria-disabled')).toBe('true')
    expect(pill.getAttribute('data-follows-project')).toBe('true')
    await act(async () => {
      fireEvent.click(pill)
    })
    expect(fake.writes).toEqual([])
    vi.useFakeTimers()
    try {
      act(() => {
        fireEvent.mouseEnter(pill)
        vi.advanceTimersByTime(2_000)
      })
      expect(screen.getByRole('tooltip').textContent).toBe(t('composer.permissionFollowsProject'))
    } finally {
      vi.useRealTimers()
    }
  })
})
