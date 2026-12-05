import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  configureObsidianEmbedPort,
  peekObsidianEmbed,
  resetObsidianEmbedCacheForTest,
  useObsidianEmbed,
  type ObsidianEmbedPort,
} from './obsidian-embed'

/**
 * Obsidian 嵌入的按名解析(2026-11-26)。守的是一条顺序:**库自己的本地配置优先** ——
 * `<库>/.obsidian/app.json` 的 `attachmentFolderPath` 算出来的目录,排在文档同目录
 * 与库根之前;配置缺了才退回后面两条。
 *
 * 文件后端在这里换成一张假盘:真的读写是后端的事,这里证的是「问谁、按什么顺序」。
 */

/** 一张假盘:`files` 是路径 → 内容,目录由路径自动推出来。 */
function fakePort(files: Record<string, string>, extraDirs: string[] = []): ObsidianEmbedPort & { stats: string[] } {
  const dirs = new Set<string>(['/', ...extraDirs])
  for (const path of Object.keys(files)) {
    let dir = path
    while (dir !== '/' && dir.includes('/')) {
      dir = dir.slice(0, dir.lastIndexOf('/')) || '/'
      dirs.add(dir)
    }
  }
  const stats: string[] = []
  return {
    stats,
    async stat(path) {
      stats.push(path)
      if (path in files) return { path, type: 'file' as const }
      if (dirs.has(path)) return { path, type: 'directory' as const }
      throw new Error(`ENOENT: ${path}`)
    },
    async readText(path) {
      if (!(path in files)) return { ok: false as const, error: 'ENOENT' }
      const content = files[path]
      return { ok: true as const, content, size: content.length, isBinary: undefined, mtimeMs: undefined }
    },
  }
}

const vault = (attachmentFolderPath?: string, extra: Record<string, string> = {}) => ({
  '/vault/.obsidian/app.json': attachmentFolderPath === undefined ? '{}' : JSON.stringify({ attachmentFolderPath }),
  ...extra,
})

beforeEach(() => {
  resetObsidianEmbedCacheForTest()
})

afterEach(() => {
  configureObsidianEmbedPort(undefined)
})

describe('库配置优先', () => {
  it('固定目录(`attachments`):先按库配置找,不必等文档同目录', async () => {
    const port = fakePort(vault('attachments', { '/vault/attachments/shot.png': 'x' }))
    configureObsidianEmbedPort(port)
    const hook = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    expect(hook.result.current.status).toBe('loading')
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'ready', path: '/vault/attachments/shot.png' }))
  })

  it('`./` = 文档同目录', async () => {
    configureObsidianEmbedPort(fakePort(vault('./', { '/vault/notes/shot.png': 'x' })))
    const hook = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'ready', path: '/vault/notes/shot.png' }))
  })

  it('`./sub` = 文档同级的子目录', async () => {
    configureObsidianEmbedPort(fakePort(vault('./sub', { '/vault/notes/sub/shot.png': 'x' })))
    const hook = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'ready', path: '/vault/notes/sub/shot.png' }))
  })

  it('配置里没有这一格:退到文档同目录,再退到库根', async () => {
    configureObsidianEmbedPort(fakePort(vault(undefined, { '/vault/notes/shot.png': 'x' })))
    const same = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    await waitFor(() => expect(same.result.current).toEqual({ status: 'ready', path: '/vault/notes/shot.png' }))

    resetObsidianEmbedCacheForTest()
    configureObsidianEmbedPort(fakePort(vault(undefined, { '/vault/shot.png': 'x' })))
    const root = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    await waitFor(() => expect(root.result.current).toEqual({ status: 'ready', path: '/vault/shot.png' }))
  })

  it('配置指向的目录里没有,但文档同目录里有 → 用文档同目录', async () => {
    configureObsidianEmbedPort(fakePort(vault('attachments', { '/vault/notes/shot.png': 'x' })))
    const hook = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'ready', path: '/vault/notes/shot.png' }))
  })
})

describe('带目录的名字 / 不在库里', () => {
  it('带目录的名字是**库相对**的(先库根,再文档目录)', async () => {
    configureObsidianEmbedPort(fakePort(vault('attachments', { '/vault/media/shot.png': 'x' })))
    const hook = renderHook(() => useObsidianEmbed('/vault/notes', 'media/shot.png'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'ready', path: '/vault/media/shot.png' }))
  })

  it('文档不在任何库里:只按文档目录拼(不猜库)', async () => {
    configureObsidianEmbedPort(fakePort({ '/work/notes/shot.png': 'x' }))
    const hook = renderHook(() => useObsidianEmbed('/work/notes', 'shot.png'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'ready', path: '/work/notes/shot.png' }))
  })

  it('三处都没有 → missing(不整库扫盘)', async () => {
    configureObsidianEmbedPort(fakePort(vault('attachments')))
    const hook = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'missing' }))
  })

  it('名字里的 `%20` 先解一次', async () => {
    configureObsidianEmbedPort(fakePort(vault('attachments', { '/vault/attachments/clip 1.png': 'x' })))
    const hook = renderHook(() => useObsidianEmbed('/vault/notes', 'clip%201.png'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'ready', path: '/vault/attachments/clip 1.png' }))
  })

  it('没有文档位置 → 同步 unavailable,一个请求都不发', () => {
    const port = fakePort(vault('attachments'))
    configureObsidianEmbedPort(port)
    const hook = renderHook(() => useObsidianEmbed(undefined, 'shot.png'))
    expect(hook.result.current).toEqual({ status: 'unavailable' })
    expect(port.stats).toHaveLength(0)
  })
})

describe('缓存', () => {
  it('同一条嵌入两处只解一次;解过的能同步取到(放大取件口)', async () => {
    const port = fakePort(vault('attachments', { '/vault/attachments/shot.png': 'x' }))
    configureObsidianEmbedPort(port)
    const first = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    const second = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    await waitFor(() => expect(first.result.current.status).toBe('ready'))
    await waitFor(() => expect(second.result.current.status).toBe('ready'))
    expect(peekObsidianEmbed('/vault/notes', 'shot.png')).toBe('/vault/attachments/shot.png')
    // 库根与配置各问一次,之后同一条嵌入不再往上问。
    const before = port.stats.length
    const third = renderHook(() => useObsidianEmbed('/vault/notes', 'shot.png'))
    expect(third.result.current).toEqual({ status: 'ready', path: '/vault/attachments/shot.png' })
    expect(port.stats.length).toBe(before)
  })

  it('没解到的不发请求,也不重复问', async () => {
    const port = fakePort(vault('attachments'))
    configureObsidianEmbedPort(port)
    const hook = renderHook(() => useObsidianEmbed('/vault/notes', 'nope.png'))
    await waitFor(() => expect(hook.result.current).toEqual({ status: 'missing' }))
    expect(peekObsidianEmbed('/vault/notes', 'nope.png')).toBeUndefined()
    const before = port.stats.length
    renderHook(() => useObsidianEmbed('/vault/notes', 'nope.png'))
    expect(port.stats.length).toBe(before)
  })
})
