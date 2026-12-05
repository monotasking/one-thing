import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localFileActions } from '../local-file-actions'

/**
 * **一份本机文件的动作表**(2026-11-27)。
 *
 * 两个宿主(markdown 行内链接的右键菜单、正文里的路径 chip)读同一份表,这一层
 * 量的是「这张表长什么样、每一行叫对谁」。宿主怎么画各有自己的用例
 * (`inline-link.test.tsx` / `ref-tag-kinds.test.tsx`)。
 */

const resolveHomePath = vi.hoisted(() =>
  vi.fn(async (path: string) => path.replace(/^~/, '/Users/me')),
)
const openLocalPath = vi.hoisted(() => vi.fn(async (path: string) => { void path; return { ok: true as const } }))
const revealPath = vi.hoisted(() => vi.fn(async (path: string) => { void path; return null }))
const copyText = vi.hoisted(() => vi.fn(async (text: string) => { void text; return true }))
const openFileAt = vi.hoisted(() => vi.fn((path: string, loc?: unknown) => { void path; void loc }))
const notified = vi.hoisted(() => vi.fn())

vi.mock('../../data/files-source', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/files-source')>()
  return {
    ...actual,
    resolveHomePath: (path: string) => resolveHomePath(path),
    homePathFailureText: (error: unknown) => (error instanceof Error ? error.message : undefined),
  }
})
vi.mock('../../platform/host', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../platform/host')>()
  return { ...actual, openLocalPath: (path: string) => openLocalPath(path) }
})
vi.mock('../../data/reveal-path', () => ({ revealPath: (path: string) => revealPath(path) }))
vi.mock('../../services/clipboard', () => ({ copyText: (text: string) => copyText(text) }))
vi.mock('../../services/notify', () => ({ notify: notified }))
vi.mock('../viewer/open-target', () => ({ openFileAt: (path: string, loc?: unknown) => openFileAt(path, loc) }))

beforeEach(() => {
  resolveHomePath.mockClear()
  resolveHomePath.mockImplementation(async (path: string) => path.replace(/^~/, '/Users/me'))
  openLocalPath.mockClear()
  openLocalPath.mockResolvedValue({ ok: true })
  revealPath.mockClear()
  revealPath.mockResolvedValue(null)
  copyText.mockClear()
  openFileAt.mockClear()
  notified.mockClear()
})

const ids = (path: string) => localFileActions(path).map((action) => action.id)
const actionOf = (path: string, id: string) => localFileActions(path).find((action) => action.id === id)!

describe('有哪几行', () => {
  it('html:打开 / 在浏览器中打开 / 定位 / 复制路径', () => {
    expect(ids('/Users/me/a.html')).toEqual(['open', 'browser', 'reveal', 'copy'])
  })

  it('别的文件没有浏览器那一行(交给默认程序只是重复查看器做过的事)', () => {
    expect(ids('/Users/me/notes/today.md')).toEqual(['open', 'reveal', 'copy'])
    expect(ids('/Users/me/a.htmlx')).toEqual(['open', 'reveal', 'copy'])
  })

  it('交给本机的那两行标着 desktopOnly,宿主据此在浏览器壳里禁用 / 不摆', () => {
    const actions = localFileActions('/Users/me/a.html')
    expect(actions.filter((action) => action.desktopOnly === true).map((action) => action.id)).toEqual([
      'browser',
      'reveal',
    ])
  })
})

describe('~ 在动作里展开(新后端要求客户端自己解析)', () => {
  it('在浏览器中打开:`~/…` 先展成绝对路径再交给默认程序', async () => {
    await actionOf('~/Desktop/a.html', 'browser').run()
    expect(resolveHomePath).toHaveBeenCalledWith('~/Desktop/a.html')
    expect(openLocalPath).toHaveBeenCalledWith('/Users/me/Desktop/a.html')
  })

  it('定位:同一条路', async () => {
    await actionOf('~/Desktop/a.html', 'reveal').run()
    expect(revealPath).toHaveBeenCalledWith('/Users/me/Desktop/a.html')
  })

  it('绝对路径不绕那一跳', async () => {
    await actionOf('/Users/me/Desktop/a.html', 'browser').run()
    expect(resolveHomePath).not.toHaveBeenCalled()
    expect(openLocalPath).toHaveBeenCalledWith('/Users/me/Desktop/a.html')
  })

  it('展不开:说一句带原话的话,不再往下开', async () => {
    resolveHomePath.mockRejectedValueOnce(new Error('home 拿不到'))
    await actionOf('~/Desktop/a.html', 'browser').run()
    expect(openLocalPath).not.toHaveBeenCalled()
    expect(notified).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'warn', title: expect.any(String), detail: 'home 拿不到' }),
    )
  })

  it('复制那一行复制**原文**:`~/…` 是用户读到的那一条', async () => {
    await actionOf('~/Desktop/a.html', 'copy').run()
    expect(copyText).toHaveBeenCalledWith('~/Desktop/a.html')
  })
})
