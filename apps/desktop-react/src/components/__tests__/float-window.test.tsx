import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { AppShell } from '../AppShell'
import { useStageStore } from '../../stage/store'
import { useWorkbenchStore } from '../../workbench/store'
import { refId } from '../../workbench/kinds'
import { initialStageState } from '../../stage/transitions'
import { focusTree } from '../../focus/registry'
import { nextFloatId } from '../../stage/placement'
import { floatRegion } from '../../workbench/regions'
import { leavesOf } from '../../workbench/tree'

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
})

function openFloat(id: string) {
  act(() => useStageStore.getState().openAs(id, { kind: 'float' }))
}

function openLeafMenu(win: HTMLElement) {
  const chrome = win.querySelector('[data-pane-chrome]') as HTMLElement
  act(() => {
    fireEvent.contextMenu(chrome, { clientX: 10, clientY: 10 })
  })
  return screen.getByRole('menu', { name: '标签动作' })
}

describe('浮窗层', () => {
  it('placements 里是 float 就画出一扇窗,标题是那块瓦的名字', () => {
    render(<AppShell />)
    openFloat('files')
    expect(screen.getByRole('dialog', { name: '目录' })).toBeTruthy()
  })

  it('叠序按 floatOrder 递增:后开的在上面', () => {
    render(<AppShell />)
    openFloat('files')
    openFloat('diff')
    const first = screen.getByRole('dialog', { name: '目录' }) as HTMLElement
    const second = screen.getByRole('dialog', { name: '改动' }) as HTMLElement
    expect(first.style.zIndex).toBe('calc(var(--z-float) + 0)')
    expect(second.style.zIndex).toBe('calc(var(--z-float) + 1)')
  })

  it('叶菜单里的「上舞台」把这一扇换成舞台(W7-c:它从檐上的钮搬进了这张表)', () => {
    render(<AppShell />)
    openFloat('files')
    const win = screen.getByRole('dialog', { name: '目录' })
    const menu = openLeafMenu(win)
    act(() => {
      fireEvent.click(within(menu).getByText('上舞台'))
    })
    expect(useStageStore.getState().placements.files).toEqual({ kind: 'stage' })
  })

  it('头上那颗 ✕ 关的是这扇窗:里面的标签转为隐藏,矩形留着当记忆', () => {
    render(<AppShell />)
    openFloat('files')
    const win = screen.getByRole('dialog', { name: '目录' })
    fireEvent.click(within(win).getByLabelText('关闭这扇窗'))
    const st = useStageStore.getState()
    expect('files' in st.placements).toBe(false)
    expect(st.floatOrder).toEqual([])
    expect(st.floats.files).toBeTruthy()
    const hidden = useWorkbenchStore.getState().hidden
    expect(hidden.map((entry) => refId(entry.ref))).toEqual(['panel:files'])
    expect(hidden[0].returnTo.region).toBe('float:files')
  })

  it('隐藏之后请得回来:同一份实例回到它原来那扇窗', () => {
    render(<AppShell />)
    openFloat('files')
    fireEvent.click(within(screen.getByRole('dialog', { name: '目录' })).getByLabelText('关闭这扇窗'))
    expect(useStageStore.getState().floatOrder).toEqual([])
    expect(screen.getByRole('dialog', { name: '目录' }).className).toContain('leaving')
    act(() => useWorkbenchStore.getState().restoreHidden('panel:files'))
    expect(useStageStore.getState().floatOrder).toEqual(['files'])
    expect(screen.getByRole('dialog', { name: '目录' }).className).not.toContain('leaving')
    expect(useWorkbenchStore.getState().hidden).toEqual([])
  })
})

describe('浮窗檐:只剩 ✕,钉边与上舞台进叶菜单', () => {
  it('本地那格贴身包裹的皮肤已经删干净了', () => {
    const css = readFileSync(path.resolve(__dirname, '../FloatWindow.module.css'), 'utf-8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    expect(css).not.toContain('.actionSlot')
  })

  it('檐右端只有一颗钮,而且是 ✕', () => {
    render(<AppShell />)
    openFloat('files')
    const win = screen.getByRole('dialog', { name: '目录' })
    const close = within(win).getByLabelText('关闭这扇窗')
    expect(close.parentElement?.querySelectorAll(':scope > button')).toHaveLength(1)
    expect(close.closest('[data-pane-chrome]')).toBeTruthy()
    expect(within(win).queryByLabelText('钉到边')).toBeNull()
    expect(within(win).queryByLabelText('上舞台')).toBeNull()
  })

  it('叶菜单里的「钉到边 ▸」展开四条边,点一条真的钉过去', () => {
    render(<AppShell />)
    openFloat('files')
    const win = screen.getByRole('dialog', { name: '目录' })
    const menu = openLeafMenu(win)
    act(() => {
      fireEvent.click(within(menu).getByText('钉到边'))
    })
    const sub = screen.getByRole('menu', { name: '钉到边' })
    act(() => {
      fireEvent.click(within(sub).getByText('右边'))
    })
    expect(useStageStore.getState().placements.files).toEqual({ kind: 'edge', side: 'right' })
  })
})

describe('拖窗的三条结束路径', () => {
  function setViewport(w: number, h: number) {
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: h, configurable: true })
  }
  afterEach(() => setViewport(1024, 768))

  const pointerAt = (type: string, x = 0, y = 0) =>
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })

  function grabChrome() {
    setViewport(1600, 1100)
    render(<AppShell />)
    openFloat('files')
    const win = screen.getByRole('dialog', { name: '目录' })
    const chrome = win.querySelector('[data-pane-chrome]') as HTMLElement
    act(() => {
      fireEvent(chrome, pointerAt('pointerdown', 500, 300))
      chrome.dispatchEvent(pointerAt('pointermove', 560, 340))
    })
    return chrome
  }

  const rectNow = () => useStageStore.getState().floats.files
  const paintedNow = () => {
    const win = screen.getByRole('dialog', { name: '目录' })
    return { left: win.style.left, top: win.style.top, width: win.style.width, height: win.style.height }
  }
  const paintedOf = (r: { x: number; y: number; w: number; h: number }) => ({
    left: `${r.x}px`,
    top: `${r.y}px`,
    width: `${r.w}px`,
    height: `${r.h}px`,
  })

  it('松手 = 落定:store 里那扇窗真的挪到了指针走过的那一段', () => {
    const chrome = grabChrome()
    const before = rectNow()
    act(() => { chrome.dispatchEvent(pointerAt('pointerup', 560, 340)) })
    const after = rectNow()
    expect(after.x).not.toBe(before.x)
    expect(after.y).not.toBe(before.y)
  })

  const cancels: Array<[string, (chrome: HTMLElement) => void]> = [
    ['窗口失焦', () => window.dispatchEvent(new Event('blur'))],
    ['pointercancel', (chrome) => chrome.dispatchEvent(pointerAt('pointercancel', 560, 340))],
    [
      'Esc(经 focus 树的瞬态口)',
      () => {
        const all = focusTree.transientEscapeHandlers()
        all[all.length - 1]?.()
      },
    ],
  ]
  for (const [name, fire] of cancels) {
    it(`拖到一半${name}:屏幕上那扇窗滑回拖之前那一份,一个字都不落 store`, () => {
      const chrome = grabChrome()
      const before = rectNow()
      expect(paintedNow()).not.toEqual(paintedOf(before))
      act(() => { fire(chrome) })
      expect(paintedNow()).toEqual(paintedOf(before))
      expect(rectNow()).toEqual(before)
      act(() => { chrome.dispatchEvent(pointerAt('pointerup', 560, 340)) })
      expect(paintedNow()).toEqual(paintedOf(before))
      expect(rectNow()).toEqual(before)
    })
  }
})

describe('非瓦的窗(窗号 ≠ 瓦 id)钉到边', () => {
  function setViewport(w: number, h: number) {
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: h, configurable: true })
  }
  afterEach(() => setViewport(1024, 768))

  const pointerAt = (type: string, x = 0, y = 0) =>
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })

  const tabIdsOf = (region: string): string[] => {
    const tree = useWorkbenchStore.getState().regions[region]
    return tree ? leavesOf(tree).flatMap((leaf) => leaf.tabs.map(refId)) : []
  }

  function openFileFloat() {
    const win = nextFloatId()
    act(() => {
      useStageStore.getState().placeRef({ kind: 'file', key: '/tmp/a.md' }, floatRegion(win), {
        rect: { x: 400, y: 200, w: 600, h: 400 },
      })
    })
    const body = document.querySelector(`[data-pane-region="${floatRegion(win)}"]`) as HTMLElement
    const dialog = body.closest('[role="dialog"]') as HTMLElement
    return { win, dialog }
  }

  it('拖到右边带里松手:文件进了右架子,这扇窗没了', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    const { win, dialog } = openFileFloat()
    expect(tabIdsOf(floatRegion(win))).toEqual(['file:/tmp/a.md'])
    const chrome = dialog.querySelector('[data-pane-chrome]') as HTMLElement
    act(() => {
      fireEvent(chrome, pointerAt('pointerdown', 500, 300))
      chrome.dispatchEvent(pointerAt('pointermove', 1590, 300))
    })
    act(() => { chrome.dispatchEvent(pointerAt('pointerup', 1590, 300)) })
    expect(tabIdsOf('edge:right')).toEqual(['file:/tmp/a.md'])
    expect(useWorkbenchStore.getState().regions[floatRegion(win)]).toBeUndefined()
    expect(useStageStore.getState().shelves.right.collapsed).toBe(false)
  })

  it('标题栏菜单「钉到边 ▸」对文件的窗不灰,点一条真的钉过去', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    const { win, dialog } = openFileFloat()
    const menu = openLeafMenu(dialog)
    const entry = within(menu).getByText('钉到边')
    expect(entry.closest('[aria-disabled="true"]')).toBeNull()
    act(() => { fireEvent.click(entry) })
    const sub = screen.getByRole('menu', { name: '钉到边' })
    act(() => { fireEvent.click(within(sub).getByText('左边')) })
    expect(tabIdsOf('edge:left')).toEqual(['file:/tmp/a.md'])
    expect(useWorkbenchStore.getState().regions[floatRegion(win)]).toBeUndefined()
  })
})
