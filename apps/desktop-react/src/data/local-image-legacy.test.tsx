import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureLocalImagePort, resetLocalImageCacheForTest, useLocalImage } from './local-image'

/**
 * **旧后端那条读图的路**(2026-11-27):`files` 域只读文本,`markdown.resolveAsset`
 * 是旧后端唯一能把一张本机图变成 data URL 的口子。这里证的是「真后端、没配测试
 * 端口」时它被叫到,以及它说不行时落 unavailable(组件退回 `file://`)。
 */

const resolveAsset = vi.hoisted(() =>
  vi.fn(async (input: { documentPath: string; rawTarget: string }) => {
    void input
    return { success: true, asset: { kind: 'image', rawTarget: input.rawTarget, dataUrl: 'data:image/png;base64,AAAA' } }
  }),
)

vi.mock('../platform/connection', () => ({
  onethingClient: async () => ({ api: () => ({ resolveAsset }) }),
}))

beforeEach(() => {
  resetLocalImageCacheForTest()
  resolveAsset.mockClear()
  // `undefined` = 用真后端(测试里是旧后端:`filesBackend().pictureSource` 缺席)。
  configureLocalImagePort(undefined)
})

afterEach(() => {
  configureLocalImagePort(undefined)
})

describe('旧后端:经 markdown.resolveAsset 读字节', () => {
  it('把绝对路径原样递过去,拿到 data URL', async () => {
    const hook = renderHook(() => useLocalImage('/vault/attachments/a.png'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'ready', src: 'data:image/png;base64,AAAA' }))
    expect(resolveAsset).toHaveBeenCalledWith({
      documentPath: '/vault/attachments/a.png',
      rawTarget: '/vault/attachments/a.png',
    })
  })

  it('后端说不行 → unavailable(调用方退回 file://)', async () => {
    resolveAsset.mockResolvedValueOnce({ success: false } as never)
    const hook = renderHook(() => useLocalImage('/vault/a.bmp'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'unavailable' }))
  })

  it('拿不到客户端(没连上)→ unavailable,不抛', async () => {
    const connection = await import('../platform/connection')
    const original = connection.onethingClient
    const spy = vi.spyOn(connection, 'onethingClient').mockRejectedValueOnce(new Error('offline'))
    try {
      const hook = renderHook(() => useLocalImage('/vault/offline.png'))
      await waitFor(() => expect(hook.result.current).toEqual({ status: 'unavailable' }))
    } finally {
      spy.mockRestore()
      expect(connection.onethingClient).toBe(original)
    }
  })
})
