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
  left: '左架子',
  right: '右架子',
  bottom: '下架子',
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

  it('对边摆不下时拒绝并保持原样:窄窗里钉了左边就钉不上右边', () => {
    setViewport(1024, 768)
    render(<AppShell />)
    openOnEdge('files', 'left')
    act(() => useStageStore.getState().setShelfThickness('left', 400))
    openOnEdge('diff', 'right')
    expect(screen.getByRole('complementary', { name: NAME.left })).toBeTruthy()
    expect(screen.queryByRole('complementary', { name: NAME.right })).toBeNull()
    expect(useStageStore.getState().shelves.right.tabs).toEqual([])
  })

  it('空架子不渲染 —— 也就不占一丝布局', () => {
    render(<AppShell />)
    expect(document.querySelectorAll('[data-shelf]')).toHaveLength(1)
    openOnEdge('files', 'bottom')
    expect(document.querySelectorAll('[data-shelf]')).toHaveLength(2)
    expect(screen.getByRole('complementary', { name: NAME.bottom })).toBeTruthy()
  })
})

describe('架子的标签条', () => {
  const shelfOf = (side: ShelfSide) => screen.getByRole('complementary', { name: NAME[side] })
  const chromeOf = (side: ShelfSide) => shelfOf(side).querySelector('[data-shelf-strip]') as HTMLElement
  const hide = (side: ShelfSide) => fireEvent.click(within(shelfOf(side)).getByTestId('panel-hide'))

  it.each(['right', 'bottom'] as const)('%s:一格也是标签,右边是更多与收起', (side) => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', side)
    expect(within(chromeOf(side)).getAllByRole('tab').map((tab) => tab.getAttribute('aria-label') ?? tab.textContent)).toEqual(['目录'])
    expect(within(chromeOf(side)).getByTestId('panel-more')).toBeTruthy()
    expect(within(chromeOf(side)).getByTestId('panel-hide')).toBeTruthy()
  })

  it('左架子:会话列表与后开的并排,点标签切换;收起钮就在条的右端', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'left')
    const tabs = within(chromeOf('left')).getAllByRole('tab')
    expect(tabs).toHaveLength(2)
    expect(tabs[1].getAttribute('aria-selected')).toBe('true')
    fireEvent.click(tabs[0])
    expect(useStageStore.getState().shelves.left.activeId).toBe('sessions')
    expect(within(shelfOf('left')).queryByTestId('panel-hide')).toBeNull()
    fireEvent.click(within(chromeOf('left')).getByRole('button', { name: '收起左架子' }))
    expect(useStageStore.getState().shelves.left.collapsed).toBe(true)
  })

  it('左架子的标签坐在红绿灯那一行:只画图标、名字念得出来;分到下面的那一条回到矮条带字', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'left')
    const strip = chromeOf('left')
    expect(strip.getAttribute('data-title-row')).toBe('lead')
    expect(within(strip).getByTestId('nav-arrows')).toBeTruthy()
    expect(within(strip).getByRole('tablist').getAttribute('data-face')).toBe('icon')
    expect(within(strip).getAllByRole('tab').map((tab) => tab.getAttribute('aria-label'))).toEqual(['会话', '目录'])
    const tree = useWorkbenchStore.getState().regions['edge:left']
    if (tree?.kind !== 'leaf') throw new Error('左架子应当只有一片叶')
    act(() => useWorkbenchStore.getState().splitLeaf(tree.id, 'col'))
    const strips = [...shelfOf('left').querySelectorAll('[data-pane-chrome]')]
    expect(strips.map((el) => el.getAttribute('data-title-row'))).toEqual(['lead', null])
    expect(strips[1].querySelector('[role="tablist"]')?.hasAttribute('data-face')).toBe(false)
  })

  it('左架子左右分屏:左上那条给红绿灯让位,前进后退与收起钮归右上那条', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'left')
    const tree = useWorkbenchStore.getState().regions['edge:left']
    if (tree?.kind !== 'leaf') throw new Error('左架子应当只有一片叶')
    act(() => useWorkbenchStore.getState().splitLeaf(tree.id, 'row'))
    const strips = [...shelfOf('left').querySelectorAll<HTMLElement>('[data-pane-chrome]')]
    expect(strips.map((el) => el.getAttribute('data-title-row'))).toEqual(['lead', 'beside'])
    expect(strips.map((el) => within(el).queryAllByTestId('nav-arrows').length)).toEqual([0, 1])
    expect(strips.map((el) => el.querySelectorAll('[data-shelf-toggle="left"]').length)).toEqual([0, 1])
  })

  it('收起:整条让出来不占宽,内容还挂着但 inert;再展开是同一个节点', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'right')
    const shelf = shelfOf('right')
    const layer = document.querySelector('[data-pane-tab="panel:files"]')
    hide('right')
    expect(useStageStore.getState().shelves.right.collapsed).toBe(true)
    expect(shelf.style.width).toBe('0px')
    expect(shelf.querySelector('[data-shelf-body="right"]')?.hasAttribute('inert')).toBe(true)
    act(() => useStageStore.getState().toggleShelfCollapsed('right'))
    expect(document.querySelector('[data-pane-tab="panel:files"]')).toBe(layer)
  })

  it('「更多」里选一个打开位置,立刻搬过去', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'bottom')
    fireEvent.click(within(shelfOf('bottom')).getByTestId('panel-more'))
    const menu = screen.getByRole('menu')
    expect(within(menu).getAllByRole('menuitemradio').map((row) => row.textContent)).toEqual(['左架子', '右架子', '下架子', '中间', '浮窗', '弹窗', '全屏'])
    expect(within(menu).getByTestId('place-edge:bottom').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(within(menu).getByTestId('place-edge:right'))
    expect(useStageStore.getState().placements.files).toEqual({ kind: 'edge', side: 'right' })
    expect(useStageStore.getState().memory.files).toMatchObject({ kind: 'edge', side: 'right' })
  })

  it('「更多」里关掉整栏', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'right')
    openOnEdge('diff', 'right')
    fireEvent.click(within(shelfOf('right')).getByTestId('panel-more'))
    fireEvent.click(screen.getByTestId('shelf-close-all'))
    expect(useWorkbenchStore.getState().regions['edge:right']).toBeUndefined()
  })

  it('「更多」里把整栏弹成浮窗:几格一起走,露脸的还是那一格', () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'right')
    openOnEdge('diff', 'right')
    fireEvent.click(within(shelfOf('right')).getByTestId('panel-more'))
    fireEvent.click(screen.getByTestId('shelf-pop-out'))
    const { regions } = useWorkbenchStore.getState()
    expect(regions['edge:right']).toBeUndefined()
    const float = Object.entries(regions).find(([region]) => region.startsWith('float:'))?.[1]
    expect(float?.kind === 'leaf' && float.tabs.map((tab) => tab.key)).toEqual(['files', 'diff'])
    expect(float?.kind === 'leaf' && float.active).toBe(1)
  })

  it('「更多」里的关闭真的收掉这一项', async () => {
    setViewport(1600, 1100)
    render(<AppShell />)
    openOnEdge('files', 'right')
    fireEvent.click(within(shelfOf('right')).getByTestId('panel-more'))
    await act(async () => { fireEvent.click(screen.getByTestId('place-close')) })
    expect(useWorkbenchStore.getState().regions['edge:right']).toBeUndefined()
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
    const shelves = focusTree.dump().nodes.filter((n) => n.scope === 'shelf-layer' && n.owner !== 'sessions')
    expect(shelves.length).toBe(1)
    expect(shelves[0].owner).toBe('terminal')
    const tabs = focusTree.dump().nodes.filter((n) => n.scope === 'leaf' && n.owner?.startsWith('panel:') && n.owner !== 'panel:sessions')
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
    act(() => useStageStore.getState().closeItem('terminal'))
    expect(layer('terminal')).toBeNull()
    expect(layer('files')).toBeTruthy()
    act(() => useStageStore.getState().openAs('files', { kind: 'float' }))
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
    const handle = screen.getByRole('separator', { name: '调整左架子厚度' })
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
      expect(paintedNow()).toBe(`${SHELF_DEFAULT_THICKNESS.left}px`)
      expect(thicknessNow()).toBe(SHELF_DEFAULT_THICKNESS.left)
      act(() => { handle.dispatchEvent(pointerAt('pointerup', 300)) })
      expect(paintedNow()).toBe(`${SHELF_DEFAULT_THICKNESS.left}px`)
      expect(thicknessNow()).toBe(SHELF_DEFAULT_THICKNESS.left)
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
