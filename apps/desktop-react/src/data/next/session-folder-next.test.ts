import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const status = vi.fn()

vi.mock('./next-connection', () => ({
  nextApi: () => Promise.resolve({ queries: { status } }),
}))

beforeEach(() => {
  vi.resetModules()
  status.mockReset()
})

describe('sessionFolderPath', () => {
  it('按后端答的根目录拼出会话文件夹', async () => {
    const { sessionFolderPath } = await import('./session-folder-next')
    expect(sessionFolderPath('/store/sessions', 'abc')).toBe('/store/sessions/abc')
  })

  it('Windows 的根目录用反斜杠', async () => {
    const { sessionFolderPath } = await import('./session-folder-next')
    expect(sessionFolderPath('C:\\store\\sessions', 'abc')).toBe('C:\\store\\sessions\\abc')
  })
})

describe('useSessionFolder', () => {
  it('后端答了根目录就交出这条会话的文件夹', async () => {
    status.mockResolvedValue({ sessionsRoot: '/store/sessions' })
    const { useSessionFolder } = await import('./session-folder-next')
    const { result } = renderHook(() => useSessionFolder('abc', true))
    await waitFor(() => expect(result.current).toBe('/store/sessions/abc'))
  })

  it('没重建的后端不答根目录时交 null,不抛', async () => {
    status.mockResolvedValue({ storeRoot: '/store' })
    const { useSessionFolder } = await import('./session-folder-next')
    const { result } = renderHook(() => useSessionFolder('abc', true))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(status).toHaveBeenCalledTimes(1)
    expect(result.current).toBeNull()
  })

  it('没打开时不问后端', async () => {
    const { useSessionFolder } = await import('./session-folder-next')
    renderHook(() => useSessionFolder('abc', false))
    expect(status).not.toHaveBeenCalled()
  })
})
