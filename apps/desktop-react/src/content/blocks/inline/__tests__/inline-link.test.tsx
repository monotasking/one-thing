import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { InlineRun } from '../InlineRun'
import { MarkdownCanvas } from '../../../viewer/kinds/markdown'
import { ReferenceHost } from '../../../../references/host-context'
import type { InlineNode } from '../../../model/inline'

/**
 * **行内 markdown 链接的两条开法**(2026-11-24)。
 *
 * 这一层量的是「叫对了谁、递对了什么」;开浏览器 / 交给系统那两件各有自己的
 * 用例(`content/browser-launcher` 与 `platform/open-external`)。守四件事:
 *  ① 点一下 = http(s) 先进内置浏览器,开不出来才交给系统;
 *  ② 右键 = 两种开法都摆出来,选哪一行就只走哪一条;
 *  ③ `mailto:` 没有内置浏览器那一行;
 *  ④ 别的 scheme(尤其 `javascript:`)照旧点不动 —— 地址来自模型正文。
 */

const openExternal = vi.hoisted(() => vi.fn((url: string) => { void url }))
const openBrowser = vi.hoisted(() => vi.fn(async (url?: string) => { void url; return true }))
const copyText = vi.hoisted(() => vi.fn(async (text: string) => { void text; return true }))
const openFileAt = vi.hoisted(() => vi.fn((path: string) => { void path }))
const revealPath = vi.hoisted(() => vi.fn(async (path: string) => { void path; return null }))
const openLocalPath = vi.hoisted(() => vi.fn(async (path: string) => { void path; return { ok: true as const } }))
const resolveHomePath = vi.hoisted(() => vi.fn(async (path: string) => path.replace(/^~/, '/Users/me')))

vi.mock('../../../../platform/open-external', () => ({
  openExternal: (url: string) => openExternal(url),
  hasDesktopHost: () => true,
}))
vi.mock('../../../browser-launcher', () => ({ openBrowser: (url?: string) => openBrowser(url) }))
vi.mock('../../../../services/clipboard', () => ({ copyText: (text: string) => copyText(text) }))
vi.mock('../../../viewer/open-target', () => ({ openFileAt: (path: string) => openFileAt(path) }))
vi.mock('../../../../data/reveal-path', () => ({ revealPath: (path: string) => revealPath(path) }))
vi.mock('../../../../data/files-source', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../data/files-source')>()
  return { ...actual, resolveHomePath: (path: string) => resolveHomePath(path) }
})
vi.mock('../../../../platform/host', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../platform/host')>()
  return {
    ...actual,
    canRunClientActions: () => true,
    openLocalPath: (path: string) => openLocalPath(path),
  }
})

const link = (href: string): InlineNode[] => [
  { type: 'link', href, children: [{ type: 'text', text: '文' }] },
]

beforeEach(() => {
  openExternal.mockClear()
  openBrowser.mockClear()
  copyText.mockClear()
  openFileAt.mockClear()
  revealPath.mockClear()
  openLocalPath.mockClear()
  resolveHomePath.mockClear()
  openBrowser.mockResolvedValue(true)
})

describe('行内链接', () => {
  it('点一下:http(s) 先进内置浏览器', async () => {
    render(<InlineRun nodes={link('https://e.com/a')} />)
    fireEvent.click(screen.getByRole('button'))
    await vi.waitFor(() => expect(openBrowser).toHaveBeenCalledWith('https://e.com/a'))
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('内置浏览器开不出来才交给系统', async () => {
    openBrowser.mockResolvedValueOnce(false)
    render(<InlineRun nodes={link('https://e.com/a')} />)
    fireEvent.click(screen.getByRole('button'))
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledWith('https://e.com/a'))
  })

  it('右键:三种动作,选「默认浏览器」那一下不碰内置浏览器', async () => {
    render(<InlineRun nodes={link('https://e.com/a')} />)
    fireEvent.contextMenu(screen.getByRole('button'))
    expect(screen.getAllByRole('menuitem')).toHaveLength(3)
    fireEvent.click(screen.getByTestId('link-action-default'))
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledWith('https://e.com/a'))
    expect(openBrowser).not.toHaveBeenCalled()
  })

  it('复制那一行:写剪贴板,菜单不关(就地反馈)', async () => {
    render(<InlineRun nodes={link('https://e.com/a')} />)
    fireEvent.contextMenu(screen.getByRole('button'))
    fireEvent.click(screen.getByTestId('link-action-copy'))
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledWith('https://e.com/a'))
    expect(screen.getAllByRole('menuitem')).toHaveLength(3)
  })

  it('mailto 摆得出系统与复制两行', () => {
    render(<InlineRun nodes={link('mailto:a@b.test')} />)
    fireEvent.contextMenu(screen.getByRole('button'))
    expect(screen.queryByTestId('link-action-embedded')).toBeNull()
    expect(screen.getByTestId('link-action-default')).toBeTruthy()
    expect(screen.getByTestId('link-action-copy')).toBeTruthy()
  })

  it('本机路径:点开进查看器,不走浏览器', () => {
    render(<InlineRun nodes={link('/Users/me/report.md')} />)
    fireEvent.click(screen.getByRole('button'))
    expect(openFileAt).toHaveBeenCalledWith('/Users/me/report.md')
    expect(openBrowser).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('file:// 解成路径再打开(含百分号编码)', () => {
    render(<InlineRun nodes={link('file:///Users/me/a%20b.md')} />)
    fireEvent.click(screen.getByRole('button'))
    expect(openFileAt).toHaveBeenCalledWith('/Users/me/a b.md')
  })

  it('绝对路径里的 %20 也还原成空格', () => {
    render(<InlineRun nodes={link('/Users/me/a%20b.md')} />)
    fireEvent.click(screen.getByRole('button'))
    expect(openFileAt).toHaveBeenCalledWith('/Users/me/a b.md')
  })

  it('本机文件右键 = 打开 / 定位 / 复制路径', async () => {
    render(<InlineRun nodes={link('~/notes/today.md')} />)
    fireEvent.contextMenu(screen.getByRole('button'))
    expect(screen.getAllByRole('menuitem')).toHaveLength(3)

    fireEvent.click(screen.getByTestId('file-link-action-open'))
    expect(openFileAt).toHaveBeenCalledWith('~/notes/today.md')

    /*
     * 定位那一行落盘前先把 `~` 展成绝对路径(11-27):新后端要求客户端自己解析,
     * 编出来的 `~/…` 发给它只会得到 PATH_NOT_ABSOLUTE。展开在 `openFileAt` /
     * `local-file-actions` 那一层,这一层只看见结果。
     */
    fireEvent.contextMenu(screen.getByRole('button'))
    fireEvent.click(screen.getByTestId('file-link-action-reveal'))
    await vi.waitFor(() => expect(revealPath).toHaveBeenCalledWith('/Users/me/notes/today.md'))

    fireEvent.contextMenu(screen.getByRole('button'))
    fireEvent.click(screen.getByTestId('file-link-action-copy'))
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledWith('~/notes/today.md'))
  })

  it('html 文件:右键多一行「在浏览器中打开」,交给系统默认程序(11-27)', async () => {
    render(<InlineRun nodes={link('/Users/me/proj/table-code-sample.html')} />)
    fireEvent.contextMenu(screen.getByRole('button'))
    expect(screen.getAllByRole('menuitem')).toHaveLength(4)
    fireEvent.click(screen.getByTestId('file-link-action-browser'))
    await vi.waitFor(() =>
      expect(openLocalPath).toHaveBeenCalledWith('/Users/me/proj/table-code-sample.html'),
    )
    // 它是文件,不是网页:内置浏览器 / 系统外部打开那两条都不该被叫到。
    expect(openBrowser).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('html 的相对家目录写法:`~/…` 展成绝对路径再交给默认程序', async () => {
    render(<InlineRun nodes={link('~/Desktop/a.html')} />)
    fireEvent.contextMenu(screen.getByRole('button'))
    fireEvent.click(screen.getByTestId('file-link-action-browser'))
    await vi.waitFor(() =>
      expect(openLocalPath).toHaveBeenCalledWith('/Users/me/Desktop/a.html'),
    )
  })

  it('不是 html 的文件没有「在浏览器中打开」那一行', () => {
    render(<InlineRun nodes={link('/Users/me/notes/today.md')} />)
    fireEvent.contextMenu(screen.getByRole('button'))
    expect(screen.queryByTestId('file-link-action-browser')).toBeNull()
  })

  it('javascript: 开不了,但菜单照出 —— 表里只剩复制(11-26)', async () => {
    const { container } = render(<InlineRun nodes={link('javascript:alert(1)')} />)
    // 字照旧留在屏上;它是按钮只是因为它现在接菜单,不是因为那个 scheme 能开。
    expect(container.textContent).toContain('文')
    fireEvent.click(screen.getByRole('button'))
    expect(screen.queryByTestId('link-action-embedded')).toBeNull()
    expect(screen.queryByTestId('link-action-default')).toBeNull()
    fireEvent.click(screen.getByTestId('link-action-copy'))
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledWith('javascript:alert(1)'))
    expect(openExternal).not.toHaveBeenCalled()
    expect(openBrowser).not.toHaveBeenCalled()
  })

  it('打不开的 scheme 右键同样出菜单', () => {
    render(<InlineRun nodes={link('javascript:alert(1)')} />)
    fireEvent.contextMenu(screen.getByRole('button'))
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    expect(screen.getByTestId('link-action-copy')).toBeTruthy()
  })
})

/**
 * 相对地址(11-25):用户报的「这种格式无法打开链接」。基准是会话工作目录,由
 * `ReferenceHost` 递进来 —— 没有它时相对地址与从前一样点不动。
 */
describe('相对地址', () => {
  it('有会话工作目录:相对地址拼成绝对路径,点开进查看器', () => {
    render(
      <ReferenceHost sessionId="s1" cwd="/Users/me/proj">
        <InlineRun nodes={link('scratchpad/table-code-sample.html')} />
      </ReferenceHost>,
    )
    fireEvent.click(screen.getByRole('button'))
    expect(openFileAt).toHaveBeenCalledWith('/Users/me/proj/scratchpad/table-code-sample.html')
    expect(openBrowser).not.toHaveBeenCalled()
  })

  it('markdown 文档里:按**这份文档所在的目录**解(11-26,查看器)', () => {
    render(<MarkdownCanvas path="/vault/notes/a.md" source="[另一篇](sub/b.md)" />)
    fireEvent.click(screen.getByRole('button'))
    expect(openFileAt).toHaveBeenCalledWith('/vault/notes/sub/b.md')
  })

  it('没有会话工作目录:不猜基准 —— 但菜单还在,能复制地址(11-26)', async () => {
    const { container } = render(<InlineRun nodes={link('scratchpad/a.html')} />)
    expect(container.textContent).toContain('文')
    fireEvent.click(screen.getByRole('button'))
    expect(screen.queryByTestId('link-action-default')).toBeNull()
    fireEvent.click(screen.getByTestId('link-action-copy'))
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledWith('scratchpad/a.html'))
  })
})
