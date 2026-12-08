import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { AppShell } from '../AppShell'
import { useStageStore } from '../../stage/store'
import { initialStageState, SHELF_DEFAULT_THICKNESS } from '../../stage/transitions'
import { useWorkbenchStore } from '../../workbench/store'
import type { ShelfSide } from '../../stage/types'
import { focusTree } from '../../focus/registry'

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  useWorkbenchStore.getState().reset()
})

afterEach(() => {
  focusTree.reset()
})

function openOnEdge(id: string, side: ShelfSide) {
  act(() => useStageStore.getState().openAs(id, { kind: 'edge', side }))
}

const pointerAt = (type: string, x = 0, y = 0) =>
  new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })

const NAME: Record<ShelfSide, string> = {
  left: '左侧栏',
  right: '右侧栏',
  bottom: '底栏',
}

function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true })
}

describe('四边架子', () => {
  afterEach(() => setViewport(1024, 768))

  it('三条边各挂一个:哪条边上有 tab 就画哪一条(顶架子已退役)', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'left')
    openOnEdge('diff', 'right')
    openOnEdge('browser', 'bottom')
    for (const side of ['left', 'right', 'bottom'] as ShelfSide[]) {
      expect(screen.getByRole('complementary', { name: NAME[side] })).toBeTruthy()
    }
  })

  it('后退 / 前进排在 sidebar 开关钮的左边(展开在檐上、收起在顶栏)', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'left')
    openOnEdge('diff', 'right')
    const left = screen.getByRole('complementary', { name: NAME.left })
    const nav = within(left).getByTestId('nav-arrows')
    const collapse = within(left).getByLabelText('收起左侧栏')
    expect(nav.compareDocumentPosition(collapse) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const right = screen.getByRole('complementary', { name: NAME.right })
    expect(within(right).queryByTestId('nav-arrows')).toBeNull()

    fireEvent.click(collapse)
    const lead = screen.getByTestId('topbar-shelf-toggles-lead')
    const moved = within(lead).getByTestId('nav-arrows')
    const expand = within(lead).getByLabelText('展开左侧栏')
    expect(moved.compareDocumentPosition(expand) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('对边摆不下时拒绝并保持原样:窄窗里钉了左边就钉不上右边', () => {
    setViewport(1024, 768)
    render(<AppShell />)
    openOnEdge('files', 'left')
    openOnEdge('diff', 'right')
    expect(screen.getByRole('complementary', { name: NAME.left })).toBeTruthy()
    expect(screen.queryByRole('complementary', { name: NAME.right })).toBeNull()
    expect(useStageStore.getState().shelves.right.tabs).toEqual([])
  })

  it('空架子不渲染 —— 也就不占一丝布局', () => {
    render(<AppShell />)
    expect(screen.queryByRole('complementary')).toBeNull()
    openOnEdge('files', 'bottom')
    expect(screen.getAllByRole('complementary')).toHaveLength(1)
    expect(screen.getByRole('complementary', { name: NAME.bottom })).toBeTruthy()
  })

  it('收起 = 细梁在、形态口在;树身仍挂着但 inert', () => {
    render(<AppShell />)
    openOnEdge('files', 'bottom')
    const shelf = screen.getByRole('complementary', { name: NAME.bottom })
    fireEvent.click(within(screen.getByTestId('topbar')).getByLabelText('收起底栏'))
    expect(useStageStore.getState().shelves.bottom.collapsed).toBe(true)
    expect(shelf.hasAttribute('data-shelf-collapsed')).toBe(true)
    expect(within(shelf).getByLabelText('展开底栏')).toBeTruthy()
    expect(within(screen.getByTestId('topbar')).getByLabelText('展开底栏')).toBeTruthy()
    const body = shelf.querySelector('[data-shelf-body="bottom"]') as HTMLElement
    expect(body).toBeTruthy()
    expect(body.hasAttribute('inert')).toBe(true)
    expect(within(body).queryAllByRole('tab', { hidden: true }).length).toBeGreaterThan(0)
  })

  it('点细梁展开回去,tab 次序与活动 tab 一个都没动', () => {
    render(<AppShell />)
    openOnEdge('files', 'left')
    openOnEdge('diff', 'left')
    fireEvent.click(screen.getByLabelText('收起左侧栏'))
    fireEvent.click(within(screen.getByRole('complementary', { name: NAME.left })).getByLabelText('展开左侧栏'))
    const shelf = useStageStore.getState().shelves.left
    expect(shelf.collapsed).toBe(false)
    expect(shelf.tabs).toEqual(['files', 'diff'])
    expect(shelf.activeId).toBe('diff')
  })
})

describe('架子收起后,收 / 展钮搬到顶栏', () => {
  const topbar = () => screen.getByTestId('topbar')

  it('左架子:收起后顶栏出现那颗钮,按它展开', () => {
    render(<AppShell />)
    openOnEdge('files', 'left')
    fireEvent.click(screen.getByLabelText('收起左侧栏'))
    expect(useStageStore.getState().shelves.left.collapsed).toBe(true)

    const expand = within(topbar()).getByLabelText('展开左侧栏')
    expect(expand).toBeTruthy()
    fireEvent.click(expand)
    expect(useStageStore.getState().shelves.left.collapsed).toBe(false)
    expect(within(topbar()).queryByLabelText('展开左侧栏')).toBeNull()
  })

  it('右架子:收起后顶栏尾格出现那颗钮,按它展开', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    fireEvent.click(within(topbar()).getByLabelText('收起右侧栏'))
    expect(useStageStore.getState().shelves.right.collapsed).toBe(true)

    const expand = within(topbar()).getByLabelText('展开右侧栏')
    expect(expand).toBeTruthy()
    fireEvent.click(expand)
    expect(useStageStore.getState().shelves.right.collapsed).toBe(false)
    expect(within(topbar()).queryByLabelText('展开右侧栏')).toBeNull()
  })

  it('底架:顶栏右端那颗向下的钮常驻,图标与 aria-pressed 分得清开 / 合', () => {
    render(<AppShell />)
    openOnEdge('files', 'bottom')
    const collapse = within(topbar()).getByLabelText('收起底栏')
    expect(collapse.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(collapse)
    expect(useStageStore.getState().shelves.bottom.collapsed).toBe(true)

    const expand = within(topbar()).getByLabelText('展开底栏')
    expect(expand.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(expand)
    expect(useStageStore.getState().shelves.bottom.collapsed).toBe(false)
    expect(within(topbar()).getByLabelText('收起底栏').getAttribute('aria-pressed')).toBe('true')
  })

  it('右架子:顶栏尾格那颗钮也常驻,并且排在「下侧」那颗的右边', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    openOnEdge('diff', 'bottom')
    const trailing = screen.getByTestId('topbar-shelf-toggles-trailing')
    const toggles = within(trailing).getAllByRole('button')
    expect(toggles.map((b) => b.getAttribute('data-shelf-toggle'))).toEqual(['bottom', 'right'])
    expect(within(trailing).getByLabelText('收起右侧栏').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(trailing).getByLabelText('收起右侧栏'))
    expect(within(trailing).getByLabelText('展开右侧栏').getAttribute('aria-pressed')).toBe('false')
  })
})

describe('架子檐:只剩「收起」,弹出与关整栏进叶菜单', () => {
  function leafMenu(side: ShelfSide) {
    const shelf = document.querySelector(`[data-shelf="${side}"]`) as HTMLElement
    const chrome = shelf.querySelector('[data-pane-chrome]') as HTMLElement
    act(() => {
      fireEvent.contextMenu(chrome, { clientX: 10, clientY: 10 })
    })
    return screen.getByRole('menu', { name: '标签动作' })
  }

  it('右架子的檐右端只有一颗「关闭」钮,不再画 sidebar 图标', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    const shelf = screen.getByRole('complementary', { name: NAME.right })
    const close = within(shelf).getByLabelText(`关闭${NAME.right}`)
    expect(close.parentElement?.querySelectorAll(':scope > button')).toHaveLength(1)
    expect(close.closest('[data-pane-chrome]')).toBeTruthy()
    expect(within(shelf).queryByLabelText(`收起${NAME.right}`)).toBeNull()
    expect(screen.queryByLabelText(`弹出 ${NAME.right} 为浮窗`)).toBeNull()
    expect(screen.queryByLabelText(`关闭整栏 ${NAME.right}`)).toBeNull()
  })

  it('檐上那颗 ✕ = 真的关掉这一栏(清空内容,不是收成细梁)', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    const shelf = screen.getByRole('complementary', { name: NAME.right })
    act(() => {
      fireEvent.click(within(shelf).getByLabelText(`关闭${NAME.right}`))
    })
    expect(useWorkbenchStore.getState().regions['edge:right']).toBeUndefined()
    expect(useStageStore.getState().shelves.right.collapsed).toBe(false)
    expect(screen.queryByRole('complementary', { name: NAME.right })).toBeNull()
  })

  it('叶菜单里的「弹出为浮窗」:瓦的架子弹出去,与从前那颗钮走 edgeToFloat 同一个结果', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    const menu = leafMenu('right')
    act(() => {
      fireEvent.click(within(menu).getByText(`弹出 ${NAME.right} 为浮窗`))
    })
    expect(useStageStore.getState().placements.files).toEqual({ kind: 'float' })
  })

  it('只装着文件的架子:「弹出为浮窗」不灰,点了整条架子进一扇新窗', () => {
    render(<AppShell />)
    act(() => {
      useStageStore.getState().placeRef({ kind: 'file', key: '/tmp/a.md' }, 'edge:right')
    })
    const menu = leafMenu('right')
    const row = within(menu).getByText(`弹出 ${NAME.right} 为浮窗`).closest('button')
    expect(row).toHaveProperty('disabled', false)
    act(() => {
      fireEvent.click(row as HTMLElement)
    })
    expect(useWorkbenchStore.getState().regions['edge:right']).toBeUndefined()
    const win = useStageStore.getState().floatOrder[0]
    expect(win?.startsWith('win-')).toBe(true)
    expect(useWorkbenchStore.getState().regions[`float:${win}`]).toBeTruthy()
  })

  it('叶菜单里的「关闭整栏」= 从前那颗钮走的 closeShelf', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    const menu = leafMenu('right')
    act(() => {
      fireEvent.click(within(menu).getByText(`关闭整栏 ${NAME.right}`))
    })
    expect(useWorkbenchStore.getState().regions['edge:right']).toBeUndefined()
    expect(useStageStore.getState().placements.files).toBeUndefined()
  })
})

describe('同组 tab 是 keep-alive 的', () => {
  const layer = (id: string) => document.querySelector(`[data-pane-tab="panel:${id}"]`)
  const layerInShelf = (side: ShelfSide, id: string) =>
    document.querySelector(`[data-shelf-body="${side}"] [data-pane-tab="panel:${id}"]`)

  it('切走的那一块不卸载:两层都在,非活动那层 inert', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    openOnEdge('terminal', 'right')
    expect(useStageStore.getState().shelves.right.activeId).toBe('terminal')
    expect(layer('files')).toBeTruthy()
    expect(layer('terminal')).toBeTruthy()
    expect(layer('files')!.hasAttribute('inert')).toBe(true)
    expect(layer('terminal')!.hasAttribute('inert')).toBe(false)
  })

  it('每一层都是树上的一格 shelf-layer,而且 inert 与 DOM 那一遍**同一个判据**', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    openOnEdge('terminal', 'right')

    for (const id of ['files', 'terminal']) {
      expect(layer(id)!.getAttribute('data-focus-scope')).toBe('leaf')
    }
    const shelves = focusTree.dump().nodes.filter((n) => n.scope === 'shelf-layer')
    expect(shelves.length).toBe(1)
    expect(shelves[0].owner).toBe('terminal')
    const tabs = focusTree.dump().nodes.filter((n) => n.scope === 'leaf' && n.owner?.startsWith('panel:'))
    expect(tabs.length).toBe(2)
    expect(tabs.filter((n) => n.inert).length).toBe(1)
    expect(tabs.filter((n) => !n.inert).length).toBe(1)
  })

  it('切回来是**同一个 DOM 节点** —— 这就是「内部状态与滚动位置不丢」的机械含义', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    const before = layer('files')
    openOnEdge('terminal', 'right')
    act(() => useStageStore.getState().activateShelfTab('right', 'files'))
    expect(layer('files')).toBe(before)
    expect(layer('files')!.hasAttribute('inert')).toBe(false)
  })

  it('边界只画到这一组:离开这条架子的那一块当场卸载', () => {
    render(<AppShell />)
    openOnEdge('files', 'right')
    openOnEdge('terminal', 'right')
    act(() => useStageStore.getState().closeToDock('terminal'))
    expect(layer('terminal')).toBeNull()
    expect(layer('files')).toBeTruthy()
    act(() => useStageStore.getState().edgeToFloat('files'))
    expect(layerInShelf('right', 'files')).toBeNull()
    expect(document.querySelector('[data-shelf="right"]')).toBeNull()
    expect(layer('files')).toBeTruthy()
  })
})

describe('厚度把手的三条结束路径', () => {
  afterEach(() => setViewport(1024, 768))

  function grabHandle() {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'left')
    const handle = screen.getByRole('separator', { name: '调整左侧栏厚度' })
    act(() => {
      fireEvent(handle, pointerAt('pointerdown'))
      handle.dispatchEvent(pointerAt('pointermove', 300))
    })
    return handle
  }

  const thicknessNow = () => useStageStore.getState().shelves.left.thickness
  const paintedNow = () => screen.getByRole('complementary', { name: NAME.left }).style.width

  it('松手 = 落定:store 里那格厚度换成了指针给的那个数', () => {
    const handle = grabHandle()
    act(() => { handle.dispatchEvent(pointerAt('pointerup', 300)) })
    expect(thicknessNow()).toBe(300)
    expect(paintedNow()).toBe('300px')
  })

  const cancels: Array<[string, (handle: HTMLElement) => void]> = [
    ['窗口失焦', () => window.dispatchEvent(new Event('blur'))],
    ['pointercancel', (handle) => handle.dispatchEvent(pointerAt('pointercancel', 300))],
    [
      'Esc(经 focus 树的瞬态口)',
      () => {
        const all = focusTree.transientEscapeHandlers()
        all[all.length - 1]?.()
      },
    ],
  ]
  for (const [name, fire] of cancels) {
    it(`拖到一半${name}:屏幕与 store 一起回到拖之前那个数`, () => {
      const handle = grabHandle()
      expect(paintedNow()).toBe('300px')
      act(() => { fire(handle) })
      expect(paintedNow()).toBe(`${SHELF_DEFAULT_THICKNESS}px`)
      expect(thicknessNow()).toBe(SHELF_DEFAULT_THICKNESS)
      act(() => { handle.dispatchEvent(pointerAt('pointerup', 300)) })
      expect(paintedNow()).toBe(`${SHELF_DEFAULT_THICKNESS}px`)
      expect(thicknessNow()).toBe(SHELF_DEFAULT_THICKNESS)
    })
  }
})

describe('收展:宽度与下界一起过渡,内容淡出而不是当场抹掉', () => {
  const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '')
  const read = (rel: string) => strip(readFileSync(resolve(__dirname, rel), 'utf-8'))

  it('竖边:width 与 min-width 同一个时长、同一条缓动', () => {
    const css = read('../EdgeShelf.module.css')
    const edge = css.slice(css.indexOf('.sideLeft,'), css.indexOf('.sideLeft {'))
    expect(edge).toMatch(/width var\(--dur-enter\) var\(--ease-out\)/)
    expect(edge).toMatch(/min-width var\(--dur-enter\) var\(--ease-out\)/)
  })

  it('横边:height 与 min-height 同一个时长、同一条缓动', () => {
    const css = read('../EdgeShelf.module.css')
    const edge = css.slice(css.indexOf('.sideBottom {'), css.indexOf('.sideBottom {') + 400)
    expect(edge).toMatch(/height var\(--dur-enter\) var\(--ease-out\)/)
    expect(edge).toMatch(/min-height var\(--dur-enter\) var\(--ease-out\)/)
  })

  it('收起态:visibility 延后翻,不再用当场生效的 content-visibility', () => {
    const css = read('../EdgeShelf.module.css')
    const hidden = css.slice(css.indexOf('.bodyHidden {')).split('}')[0]
    expect(hidden).toMatch(/visibility:\s*hidden/)
    expect(hidden).not.toMatch(/content-visibility/)
  })
})

describe('左架子的檐 = 窗口顶上那一行(10-09)', () => {
  const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '')
  const read = (rel: string) =>
    strip(readFileSync(resolve(__dirname, rel), 'utf-8'))
  const block = (src: string, selector: string) =>
    src.slice(src.indexOf(selector)).split('}')[0]

  it('左架子的檐让出红绿灯那一截,自己是拖窗把手', () => {
    const shelf = read('../EdgeShelf.module.css')
    const chrome = block(shelf, '.sideLeft [data-pane-chrome] {')
    expect(chrome).toMatch(/padding-inline-start:\s*var\(--topbar-lead\)/)
    expect(chrome).toMatch(/-webkit-app-region:\s*drag/)
    expect(shelf).toMatch(/\.sideLeft \[data-pane-chrome\] button \{\s*-webkit-app-region:\s*no-drag/)
    expect(shelf).not.toMatch(/\[data-pane-chrome\] \[role='tab'\]/)
  })

  it('右架子的檐也是拖窗把手;下架子不贴窗顶,所以不是', () => {
    const shelf = read('../EdgeShelf.module.css')
    const chrome = block(shelf, '.sideRight [data-pane-chrome] {')
    expect(chrome).toMatch(/-webkit-app-region:\s*drag/)
    expect(chrome).not.toMatch(/padding-inline-start/)
    expect(shelf).toMatch(/\.sideRight \[data-pane-chrome\] button \{\s*-webkit-app-region:\s*no-drag/)
    expect(shelf).not.toMatch(/\[data-pane-chrome\] \[role='tab'\]/)
    expect(shelf).not.toMatch(/\.sideBottom \[data-pane-chrome\]/)
  })

  it('--strip-lead 整格退役(檐上的标签不再对那条竖线)', () => {
    expect(read('../EdgeShelf.module.css')).not.toMatch(/--strip-lead/)
    expect(read('../../workbench/LeafStrip.module.css')).not.toMatch(/--strip-lead/)
  })
})
