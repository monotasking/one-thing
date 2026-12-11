import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { useRef } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useViewerScroll } from '../useViewerScroll'
import { anchorAtPointer, anchorBelow, useFileFloats } from '../../file-floats'
import type { FileFloats } from '../../file-floats'
import { DETAIL_POPOVER_GAP } from '../../FileDetailPopover'
import { useViewerSource } from '../../../data/viewer-source'




const scrollTops = new WeakMap<Element, number>()
let originalScrollTop: PropertyDescriptor | undefined

function ScrollHarness({
  currentLine,
  path,
}: {
  currentLine: number | undefined
  path: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { onScroll } = useViewerScroll(ref, { currentLine, path })
  return (
    <div data-testid="body" ref={ref} onScroll={onScroll}>
      <span data-line="3">third</span>
    </div>
  )
}

describe('useViewerScroll —— 抄进去 / 贴回来 / 跳过去', () => {
  beforeEach(() => {
    originalScrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get(this: Element) {
        return scrollTops.get(this) ?? 0
      },
      set(this: Element, v: number) {
        scrollTops.set(this, v)
      },
    })
    useViewerSource.getState().reset()
  })
  afterEach(() => {
    if (originalScrollTop) Object.defineProperty(Element.prototype, 'scrollTop', originalScrollTop)
  })

  it('③ 每一帧滚动抄进 store —— 没有它,②就没有数可贴', () => {
    render(<ScrollHarness currentLine={0} path="/repo/a.ts" />)
    const body = screen.getByTestId('body')
    body.scrollTop = 260
    fireEvent.scroll(body)
    expect(useViewerSource.getState().scrolls['/repo/a.ts']).toBe(260)
  })

  it('② 换宿主(这棵树真重挂)挂上来第一帧就把滚动位贴回去,不弹回顶上', () => {
    useViewerSource.setState({ scrolls: { '/repo/a.ts': 120 } })
    const { unmount } = render(<ScrollHarness currentLine={0} path="/repo/a.ts" />)
    expect(screen.getByTestId('body').scrollTop).toBe(120)
    unmount()
    useViewerSource.setState({ scrolls: { '/repo/a.ts': 340 } })
    render(<ScrollHarness currentLine={0} path="/repo/a.ts" />)
    expect(screen.getByTestId('body').scrollTop).toBe(340)
  })

  it('②b 两份实例各贴各的数(多实例不串)', () => {
    useViewerSource.setState({ scrolls: { '/repo/a.ts': 120, '/repo/b.ts': 340 } })
    render(<ScrollHarness currentLine={0} path="/repo/a.ts" />)
    expect(screen.getByTestId('body').scrollTop).toBe(120)

  })

  it('② 换文件也重贴一次:同一个宿主里 .body 不重挂,内容却全换了', () => {
    useViewerSource.setState({ scrolls: { '/repo/a.ts': 12, '/repo/b.ts': 88 } })
    const { rerender } = render(<ScrollHarness currentLine={0} path="/repo/a.ts" />)
    rerender(<ScrollHarness currentLine={0} path="/repo/b.ts" />)
    expect(screen.getByTestId('body').scrollTop).toBe(88)
  })

  it('① 律④ 跳行:落点之后把那一行滚到视野中间,不重挂 body', () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView')
    const { rerender } = render(<ScrollHarness currentLine={0} path="/repo/a.ts" />)
    const before = screen.getByTestId('body')
    expect(spy).not.toHaveBeenCalled()

    rerender(<ScrollHarness currentLine={3} path="/repo/a.ts" />)
    expect(spy).toHaveBeenCalledWith({ block: 'center' })
    expect(screen.getByTestId('body')).toBe(before)
    spy.mockRestore()
  })
})


describe('file-floats —— 两档锚各是一条算式', () => {
  it('点锚:光标那一点就是落点,不加缝(右键菜单)', () => {
    expect(anchorAtPointer({ clientX: 40, clientY: 90 })).toEqual({ x: 40, y: 90 })
  })


  it('从一层浮层长出下一层:同样隔一条缝(查看器今天的行为,逐像素保住)', () => {
    expect(anchorBelow({ x: 7, y: 33 })).toEqual({ x: 7, y: 33 + DETAIL_POPOVER_GAP })
  })

  it('取不到矩时如实落在 (0, GAP) —— 与迁移前两面逐字相同,不编一个屏幕中央', () => {
    expect(anchorBelow(null)).toEqual({ x: 0, y: DETAIL_POPOVER_GAP })
  })

  it('两格各开各的、各关各的:菜单收了详情不跟着收(详情是从菜单里长出来的)', () => {
    let api!: FileFloats
    function Harness() {
      api = useFileFloats()
      return null
    }
    render(<Harness />)
    expect(api.menuAt).toBeNull()
    expect(api.detailAt).toBeNull()

    act(() => api.openMenuAt({ clientX: 5, clientY: 6 }))
    expect(api.menuAt).toEqual({ x: 5, y: 6 })

    act(() => api.openDetailAt(api.menuAt))
    expect(api.detailAt).toEqual({ x: 5, y: 6 + DETAIL_POPOVER_GAP })

    act(() => api.closeMenu())
    expect(api.menuAt).toBeNull()
    expect(api.detailAt).toEqual({ x: 5, y: 6 + DETAIL_POPOVER_GAP })
  })
})


describe('ViewerChrome / HOST_OWNS_CHROME —— 整件退役', () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const viewerDir = path.join(here, '..')

  it('那两件源文件真的不在了', () => {
    expect(existsSync(path.join(viewerDir, 'ViewerChrome.tsx'))).toBe(false)
    expect(existsSync(path.join(viewerDir, 'ViewerPanel.tsx'))).toBe(false)
  })

  it('查看器身上不再有 placement / chromeless / HOST_OWNS_CHROME 这三格', () => {
    const src = readFileSync(path.join(viewerDir, 'FileViewer.tsx'), 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
    expect(src).not.toMatch(/HOST_OWNS_CHROME/)
    expect(src).not.toMatch(/chromeless/)
    expect(src).not.toMatch(/placement/)
  })

  it('本地那条 .dirtyDot 仍然是退役的 —— 留一条死配方等于留一个第二产地', () => {
    const css = readFileSync(path.join(viewerDir, 'FileViewer.module.css'), 'utf-8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    expect(css).not.toMatch(/\.dirtyDot\s*\{/)
  })
})
