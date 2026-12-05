import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  configureLocalImagePort,
  peekLocalImage,
  resetLocalImageCacheForTest,
  useLocalImage,
} from './local-image'

/**
 * 本机图的读取缓存 —— 与 `media-image.test.ts` 逐条同形:
 * 同一条路径只读一次、最后一个读者离开且那一发已落定才释放、晚到的结果不串到新路径上。
 *
 * 另守一条它独有的:**后端没有「读图」这一格时同步答 unavailable**(旧后端那一档),
 * 组件因此不多画一帧占位 —— 与从前逐字相同。
 */

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const read = vi.fn<(path: string) => Promise<string | null>>()

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

beforeEach(() => {
  resetLocalImageCacheForTest()
  read.mockReset().mockResolvedValue(PNG)
  configureLocalImagePort(read)
})

afterEach(() => {
  configureLocalImagePort(undefined)
})

describe('本机图读取', () => {
  it('同一条路径两处只发一次请求;两处都拿到同一只 data URL', async () => {
    const first = renderHook(() => useLocalImage('/notes/a.png'))
    const second = renderHook(() => useLocalImage('/notes/a.png'))
    await waitFor(() => expect(first.result.current).toEqual({ status: 'ready', src: PNG }))
    await waitFor(() => expect(second.result.current.status).toBe('ready'))
    expect(read).toHaveBeenCalledTimes(1)
    expect(peekLocalImage('/notes/a.png')).toBe(PNG)
    first.unmount()
    expect(peekLocalImage('/notes/a.png')).toBe(PNG)
    second.unmount()
    // 最后一个读者走了:这一格撤掉,下次再开重新读(data URL 几 MB,不常驻)。
    expect(peekLocalImage('/notes/a.png')).toBeUndefined()
  })

  it('null / 抛错都落 unavailable(不认这种图 / 文件不在了 / 连不上 —— 退回 file:// 那一档)', async () => {
    read.mockResolvedValueOnce(null)
    const unknown = renderHook(() => useLocalImage('/notes/x.bmp'))
    await waitFor(() => expect(unknown.result.current).toEqual({ status: 'unavailable' }))
    read.mockRejectedValueOnce(new Error('offline'))
    const broken = renderHook(() => useLocalImage('/notes/y.png'))
    await waitFor(() => expect(broken.result.current).toEqual({ status: 'unavailable' }))
    expect(peekLocalImage('/notes/x.bmp')).toBeUndefined()
    unknown.unmount()
    broken.unmount()
  })

  it('**没有这一格时同步 unavailable、一个请求都不发**(旧后端:屏幕与从前逐字相同)', () => {
    configureLocalImagePort(null)
    const hook = renderHook(() => useLocalImage('/notes/a.png'))
    expect(hook.result.current).toEqual({ status: 'unavailable' })
    expect(read).not.toHaveBeenCalled()
  })

  it('换路径立即撤旧 src,旧路径晚到的结果不串过来', async () => {
    const slow = deferred<string | null>()
    read.mockImplementation((path) => (path === '/a.png' ? slow.promise : Promise.resolve('data:image/png;base64,Qg==')))
    const hook = renderHook(({ path }) => useLocalImage(path), { initialProps: { path: '/a.png' } })
    hook.rerender({ path: '/b.png' })
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'ready', src: 'data:image/png;base64,Qg==' }))
    slow.resolve(PNG)
    expect(hook.result.current).toEqual({ status: 'ready', src: 'data:image/png;base64,Qg==' })
    hook.unmount()
  })
})
