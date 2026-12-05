import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openFileAt } from '../open-target'

/**
 * **`~` 在「打开一个文件」的入口展开**(2026-11-27)。
 *
 * 真机报障:正文里一条 / 一枚 `~/Desktop/x.html` 点开,查看器说
 * `PATH_NOT_ABSOLUTE: … 不是绝对路径;~ 与相对路径由客户端自己解析后再发` ——
 * 新后端的契约把展开放在**客户端**,而渲染层没有 homedir 这个事实,唯一那一只
 * 是 `data/files-source.resolveHomePath`。
 *
 * 这一层只量次序:先展开,再摆落点 / 读;展不开就说一句带原话的话,拿 `~/…`
 * 去占位是把同一个病重演一遍。
 */

const resolveHomePath = vi.hoisted(() =>
  vi.fn(async (path: string) => path.replace(/^~/, '/Users/me')),
)
const openFile = vi.hoisted(() => vi.fn(async (path: string) => { void path }))
const setView = vi.hoisted(() => vi.fn())
const notified = vi.hoisted(() => vi.fn())
const openInPanel = vi.hoisted(() => vi.fn())
const closePanel = vi.hoisted(() => vi.fn())
const revealRegion = vi.hoisted(() => vi.fn())

vi.mock('../../../data/files-source', () => ({
  isHomeRelativePath: (path: string) => path === '~' || path.startsWith('~/'),
  resolveHomePath: (path: string) => resolveHomePath(path),
  homePathFailureText: (error: unknown) => (error instanceof Error ? error.message : undefined),
}))
vi.mock('../../../services/notify', () => ({ notify: notified }))
vi.mock('../../../data/viewer-source', () => ({
  hasViewerInstance: () => true,
  useViewerSource: { getState: () => ({ openFile: (path: string) => openFile(path), setView }) },
}))
vi.mock('../../../data/file-open-mode', () => ({
  NEW_FLOAT_REGION: 'float:new',
  regionOfFileOpenMode: () => 'center',
  useFileOpenMode: { getState: () => ({ mode: 'center' }) },
}))
vi.mock('../../../workbench/store', () => ({
  regionOfRefIn: () => null,
  useWorkbenchStore: {
    getState: () => ({ openInPanel, closePanel, activateTab: vi.fn(), openRef: vi.fn() }),
  },
}))
vi.mock('../../../workbench/tree', () => ({
  leafHoldingKindIn: () => null,
  leavesOf: () => [],
  seatOfRefIn: () => null,
}))
vi.mock('../../../workbench/regions', () => ({ floatRegion: (id: string) => id }))
vi.mock('../../../stage/store', () => ({
  useStageStore: { getState: () => ({ revealRegion, ensureFloatRect: vi.fn() }) },
}))
vi.mock('../../../stage/placement', () => ({ nextFloatId: () => 'float:1' }))

beforeEach(() => {
  resolveHomePath.mockClear()
  resolveHomePath.mockImplementation(async (path: string) => path.replace(/^~/, '/Users/me'))
  openFile.mockClear()
  setView.mockClear()
  notified.mockClear()
  openInPanel.mockClear()
  closePanel.mockClear()
  revealRegion.mockClear()
})

describe('openFileAt 的 `~`', () => {
  it('先展成绝对路径,再摆落点、再读', async () => {
    openFileAt('~/Desktop/a.html')
    // 还没问到家目录之前什么都不摆 —— 拿 `~` 当 key 就是那个病的重演。
    expect(openInPanel).not.toHaveBeenCalled()
    expect(openFile).not.toHaveBeenCalled()

    await vi.waitFor(() => expect(openFile).toHaveBeenCalledWith('/Users/me/Desktop/a.html'))
    expect(openInPanel).not.toHaveBeenCalled() // 落点归 `openRefByFileMode` 那一档(这里没树)
  })

  it('展不开:一条带原话的通知,一个落点都不摆', async () => {
    resolveHomePath.mockRejectedValueOnce(new Error('workspace.home 拿不到'))
    openFileAt('~/Desktop/a.html')
    await vi.waitFor(() =>
      expect(notified).toHaveBeenCalledWith(
        expect.objectContaining({ level: 'warn', detail: 'workspace.home 拿不到' }),
      ),
    )
    expect(openFile).not.toHaveBeenCalled()
  })

  it('绝对路径不绕那一跳', () => {
    openFileAt('/Users/me/a.md')
    expect(resolveHomePath).not.toHaveBeenCalled()
    expect(openFile).toHaveBeenCalledWith('/Users/me/a.md')
  })
})
