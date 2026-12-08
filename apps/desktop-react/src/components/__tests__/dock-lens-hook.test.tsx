import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useDockLens } from '../useDockLens'
import type { DockLensInput } from '../useDockLens'


const STRIP_BOX = { left: 100, top: 800, right: 400, bottom: 862, width: 300, height: 62 }
const ORIGIN = STRIP_BOX.left + 1
const TILE = 44
const GAP = 9
const PAD = 10
const localCenter = (i: number, sepAfter = -1) =>
  PAD + i * (TILE + GAP) + (sepAfter >= 0 && i > sepAfter ? 1 + GAP : 0) + TILE / 2
const clientCenter = (i: number, sepAfter = -1) => ORIGIN + localCenter(i, sepAfter)

const INPUT: DockLensInput = { edge: 'bottom', align: 'center', enabled: true }

function harness(input: DockLensInput = INPUT) {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})

  const strip = document.createElement('div')
  strip.getBoundingClientRect = () =>
    ({ ...STRIP_BOX, x: STRIP_BOX.left, y: STRIP_BOX.top, toJSON: () => '' }) as DOMRect
  Object.defineProperty(strip, 'clientLeft', { value: 1, configurable: true })
  Object.defineProperty(strip, 'clientTop', { value: 1, configurable: true })

  const realComputed = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
    if (el !== strip) return realComputed(el)
    return {
      getPropertyValue: (name: string) =>
        name === '--dock-lens-max' ? '1.35' : name === '--dock-lens-reach' ? '2' : '',
    } as unknown as CSSStyleDeclaration
  })

  const layout = (count: number, sepAfter = -1) => {
    strip.replaceChildren()
    for (let i = 0; i < count; i += 1) {
      const wrap = document.createElement('div')
      wrap.setAttribute('data-dock-tile', '')
      Object.defineProperty(wrap, 'offsetLeft', {
        value: localCenter(i, sepAfter) - TILE / 2,
        configurable: true,
      })
      Object.defineProperty(wrap, 'offsetWidth', { value: TILE, configurable: true })
      Object.defineProperty(wrap, 'offsetTop', { value: 0, configurable: true })
      Object.defineProperty(wrap, 'offsetHeight', { value: TILE, configurable: true })
      strip.append(wrap)
    }
    if (sepAfter >= 0) strip.append(document.createElement('span'))
  }
  layout(5)

  const view = renderHook((props: DockLensInput) => useDockLens(props), { initialProps: input })
  act(() => {
    view.result.current.stripRef.current = strip
  })

  const run = () => {
    const pending = frames.splice(0, frames.length)
    act(() => pending.forEach((cb) => cb(0)))
    return pending.length
  }
  const move = (main: number, cross = 830, target: Element = strip) =>
    act(() =>
      view.result.current.onMouseMove({
        clientX: main,
        clientY: cross,
        target,
      } as unknown as React.MouseEvent<HTMLDivElement>),
    )
  const leave = () => act(() => view.result.current.onMouseLeave())
  const tiles = () => [...strip.querySelectorAll<HTMLElement>('[data-dock-tile]')]
  const scales = () => tiles().map((t) => Number(t.style.getPropertyValue('--tile-scale')))
  const dxs = () => tiles().map((t) => Number(t.style.getPropertyValue('--tile-dx-x')))
  const on = () => strip.getAttribute('data-lens')

  return { view, run, move, leave, layout, tiles, scales, dxs, on, strip, frames }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useDockLens:指针在不在条上', () => {
  it('主轴压着一块瓦、交叉轴也在条里 —— 那块顶格,镜头开着', () => {
    const h = harness()
    h.move(clientCenter(0))
    h.run()
    expect(h.on()).toBe('on')
    expect(Math.max(...h.scales())).toBeCloseTo(1.35, 6)
    expect(h.scales().indexOf(Math.max(...h.scales()))).toBe(0)
  })

  it('交叉轴出了条、**脚下也不是瓦** = 不在坞上,镜头收着', () => {
    const h = harness()
    h.move(clientCenter(0), 790)
    h.run()
    expect(h.on()).toBe(null)
  })

  it('交叉轴出了条、但事件目标在某块瓦里 —— 那是探出的那一截,镜头仍开着', () => {
    const h = harness()
    h.move(clientCenter(0), 790, h.tiles()[0])
    h.run()
    expect(h.on()).toBe('on')
    expect(Math.max(...h.scales())).toBeCloseTo(1.35, 6)
  })

  it('事件目标是瓦里更深的那颗按钮也算(closest 往上找,不是 ===)', () => {
    const h = harness()
    const button = document.createElement('button')
    h.tiles()[0].append(button)
    h.move(clientCenter(0), 790, button)
    h.run()
    expect(h.on()).toBe('on')
  })

  it('手离开:只摘开关,**几何留着最后一帧** —— 于是它原地缩回去,不会先跳一下', () => {
    const h = harness()
    h.move(clientCenter(2))
    h.run()
    const held = h.scales()
    h.leave()
    h.run()
    expect(h.on()).toBe(null)
    expect(h.scales()).toEqual(held)
  })
})

describe('useDockLens:写的次序与合帧', () => {
  it('几何先落地、开关后挂 —— 反过来第一帧会拿旧几何满格画一下', () => {
    const h = harness()
    const order: string[] = []
    const tile = h.tiles()[0]
    const realTileSet = tile.style.setProperty.bind(tile.style)
    vi.spyOn(tile.style, 'setProperty').mockImplementation((name: string, value: string | null) => {
      order.push(`geometry:${name}`)
      realTileSet(name, value)
    })
    vi.spyOn(h.strip, 'setAttribute').mockImplementation((name: string) => {
      order.push(`switch:${name}`)
    })
    h.move(clientCenter(1))
    h.run()
    expect(order.filter((s) => s.startsWith('geometry')).length).toBeGreaterThan(0)
    expect(order[order.length - 1]).toBe('switch:data-lens')
  })

  it('一帧之内来几发 pointermove 只算最后那一发(合帧,不是插值)', () => {
    const h = harness()
    h.move(clientCenter(0))
    h.move(clientCenter(1))
    h.move(clientCenter(2))
    expect(h.frames.length).toBe(1)
    h.run()
    expect(h.scales().indexOf(Math.max(...h.scales()))).toBe(2)
    expect(Math.max(...h.scales())).toBeCloseTo(1.35, 6)
  })

  it('手停着就不该再有一帧 —— 算完那一发之后没有人再排 rAF', () => {
    const h = harness()
    h.move(clientCenter(2))
    h.run()
    expect(h.frames.length).toBe(0)
    const settled = h.scales()
    h.run()
    expect(h.scales()).toEqual(settled)
  })
})

describe('useDockLens:基准每次现读,没有作废机制', () => {
  it('瓦数变了当场算数 —— 没有「锚点」可以过期', () => {
    const h = harness()
    h.move(clientCenter(0))
    h.run()
    expect(h.scales()).toHaveLength(5)
    act(() => {
      h.layout(8)
      h.view.rerender(INPUT)
    })
    h.move(clientCenter(6))
    h.run()
    expect(h.scales()).toHaveLength(8)
    expect(h.scales().indexOf(Math.max(...h.scales()))).toBe(6)
    expect(Math.max(...h.scales())).toBeCloseTo(1.35, 6)
  })

  it('分隔线插进来:它右边的每一块都被推开,而分隔线自己不占格', () => {
    const h = harness()
    act(() => {
      h.layout(5, 1)
      h.view.rerender(INPUT)
    })
    expect(h.tiles()).toHaveLength(5)
    h.move(clientCenter(2, 1))
    h.run()
    expect(h.scales().indexOf(Math.max(...h.scales()))).toBe(2)
    expect(Math.max(...h.scales())).toBeCloseTo(1.35, 6)
    h.move(clientCenter(2))
    h.run()
    expect(Math.max(...h.scales())).toBeLessThan(1.35)
  })

  it('半径按**瓦距的整数倍**算,不是一个绝对像素数', () => {
    const h = harness()
    h.move(clientCenter(2) - 100)
    h.run()
    expect(h.scales()[2]).toBeGreaterThan(1)
    h.move(clientCenter(2) - 106)
    h.run()
    expect(h.scales()[2]).toBe(1)
  })

  it('分隔线不进那张表:一个自定义属性都不许写在它身上', () => {
    const h = harness()
    act(() => {
      h.layout(5, 1)
      h.view.rerender(INPUT)
    })
    h.move(clientCenter(2, 1))
    h.run()
    const sep = h.strip.querySelector('span')
    expect(sep?.getAttribute('style')).toBe(null)
  })

  it('对齐档换了,位移整体平移一个常数(退让是 CSS 定位的后果,不是这里的选择)', () => {
    const h = harness()
    h.move(clientCenter(2))
    h.run()
    const centered = h.dxs()
    act(() => h.view.rerender({ ...INPUT, align: 'start' }))
    h.move(clientCenter(2))
    h.run()
    const started = h.dxs()
    const delta = started.map((v, i) => v - centered[i])
    expect(Math.max(...delta) - Math.min(...delta)).toBeLessThan(1e-6)
    expect(delta[0]).toBeGreaterThan(0)
    expect(Math.min(...started)).toBeGreaterThanOrEqual(-1e-9)
  })

  it('条空着(还没画出瓦)时不炸,也不开镜头', () => {
    const h = harness()
    act(() => {
      h.layout(0)
      h.view.rerender(INPUT)
    })
    h.move(clientCenter(0))
    h.run()
    expect(h.on()).toBe(null)
  })
})

describe('useDockLens:配置态', () => {
  it('设置里关掉放大 = 这条链不跑:一格几何都不写,开关也不挂', () => {
    const h = harness({ ...INPUT, enabled: false })
    h.move(clientCenter(2))
    h.run()
    expect(h.on()).toBe(null)
    expect(h.tiles()[2].style.getPropertyValue('--tile-scale')).toBe('')
    expect(h.tiles()[2].style.getPropertyValue('--tile-dx-x')).toBe('')
  })

  it('手压在条上时当场关掉:开关当帧摘掉,几何留在最后一帧原地缩回', () => {
    const h = harness()
    h.move(clientCenter(2))
    h.run()
    expect(h.on()).toBe('on')
    const held = h.scales()
    act(() => h.view.rerender({ ...INPUT, enabled: false }))
    h.run()
    expect(h.on()).toBe(null)
    expect(h.scales()).toEqual(held)
  })

  it('再打开:下一发 pointermove 就照算', () => {
    const h = harness({ ...INPUT, enabled: false })
    h.move(clientCenter(2))
    h.run()
    act(() => h.view.rerender(INPUT))
    h.move(clientCenter(2))
    h.run()
    expect(h.on()).toBe('on')
    expect(Math.max(...h.scales())).toBeCloseTo(1.35, 6)
  })
})

describe('useDockLens:轴向', () => {
  it('停竖边时量另一条轴 —— 交叉轴判据也跟着转身', () => {
    const h = harness({ edge: 'left', align: 'center', enabled: true })
    h.move(500, 830)
    h.run()
    expect(h.on()).toBe(null)
    h.move(250, 830)
    h.run()
    expect(h.on()).toBe('on')
    expect(h.tiles()[0].style.getPropertyValue('--tile-dx-y')).not.toBe('')
    expect(h.tiles()[0].style.getPropertyValue('--tile-dx-x')).toBe('')
  })

  it('从横排切到竖排:旧轴那一格被摘掉,不是留在瓦身上跟着 translate 走', () => {
    const h = harness()
    h.move(clientCenter(2))
    h.run()
    expect(h.dxs().some((v) => Math.abs(v) > 0.5)).toBe(true)

    act(() => h.view.rerender({ edge: 'right', align: 'center', enabled: true }))
    h.move(250, 830)
    h.run()
    expect(h.on()).toBe('on')
    for (const t of h.tiles()) {
      expect(t.style.getPropertyValue('--tile-dx-x')).toBe('')
      expect(t.style.getPropertyValue('--tile-dx-y')).not.toBe('')
    }
  })
})
