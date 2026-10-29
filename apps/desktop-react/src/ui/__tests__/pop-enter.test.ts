import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { floatSideAttrs } from '../float'

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const read = (rel: string) => strip(readFileSync(path.join(__dirname, rel), 'utf-8'))
const block = (css: string, selector: string) => css.slice(css.indexOf(selector)).split('}')[0]
const tokens = read('../../styles/tokens.css')
const motion = read('../../styles/motion.css')
const menu = read('../Menu.module.css')
const pop = read('../Popover.module.css')
const dialog = read('../Dialog.module.css')
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim()
const rect = (place: 'below-start' | 'below-end' | 'right-start') =>
  ({ kind: 'rect', get: () => null, place }) as const

describe('浮层从哪一侧进来', () => {
  it('挂在触发器下面的从上往下进,右对齐的从右上角放大', () => {
    expect(floatSideAttrs(rect('below-start'), false)).toEqual({ 'data-side': 'bottom', 'data-align': 'start' })
    expect(floatSideAttrs(rect('below-end'), false)).toEqual({ 'data-side': 'bottom', 'data-align': 'end' })
  })

  it('子菜单从行的那一侧进来,翻到左边就从右往左进', () => {
    expect(floatSideAttrs(rect('right-start'), false)['data-side']).toBe('right')
    expect(floatSideAttrs(rect('right-start'), true)['data-side']).toBe('left')
  })

  it('开在光标处的菜单已经在光标上了,不从任何一侧滑进来,只放大', () => {
    expect(floatSideAttrs({ kind: 'point', x: 10, y: 10 }, false)).toEqual({ 'data-align': 'start' })
  })
})

describe('入场的配方', () => {
  it('菜单、弹层、对话框同吃 popIn 与 --dur-pop', () => {
    for (const [css, selector] of [
      [menu, '.menu {'],
      [pop, '.pop {'],
      [dialog, '.panel {'],
    ] as const) {
      expect(block(css, selector), selector).toMatch(/animation:\s*var\(--kf-pop-in\) var\(--dur-pop\) var\(--ease-out\)/)
    }
    expect(motion).toMatch(/--kf-pop-in:\s*popIn;/)
    expect(block(motion, '@keyframes popIn')).toMatch(
      /transform:\s*translate\(var\(--pop-from-x, 0\), var\(--pop-from-y, 0\)\) scale\(var\(--pop-enter-scale\)\)/,
    )
  })

  it('vega 的三个数:100ms、8px、从 95% 放大', () => {
    expect(token('dur-pop')).toBe('100ms')
    expect(token('pop-enter-shift')).toBe('8px')
    expect(token('pop-enter-scale')).toBe('0.95')
  })

  it('每条方向规则两根轴都写:自定义属性会继承,子菜单只写一根就会带上父菜单的另一根', () => {
    for (const [css, cls] of [
      [menu, 'menu'],
      [pop, 'pop'],
    ] as const) {
      for (const side of ['bottom', 'right', 'left']) {
        const rule = block(css, `.${cls}[data-side='${side}'] {`)
        expect(rule, `${cls} ${side}`).toMatch(/--pop-from-x:/)
        expect(rule, `${cls} ${side}`).toMatch(/--pop-from-y:/)
      }
    }
  })

  it('子菜单开着时父菜单的入场立刻收尾:父菜单带着 transform,子菜单的 position: fixed 就以父菜单为坐标系', () => {
    expect(block(menu, ".menu:has([aria-haspopup='menu'][aria-expanded='true']) {")).toMatch(
      /animation-iteration-count:\s*0;/,
    )
  })
})
