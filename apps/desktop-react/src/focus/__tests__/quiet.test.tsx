import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { useFocusDispatch } from '../dispatch'
import { FOCUS_QUIET_ATTR, POINTER_ARRIVAL_MS, textCarrierOf } from '../quiet'
import { focusTree } from '../registry'
import { focusElement } from '../target'
import { useKeymapStore } from '../../keymap/store'
import { initialKeymapState } from '../../keymap/transitions'
import { pinMacUserAgent } from '../../test/mac-ua'

/**
 * **文本载体的环只给键盘**(2026-10-09,用户:「窗口聚焦不要样式」→「点击输入框」也不要;
 * 判词在 `focus/quiet.ts`)。
 *
 * 一格文本载体(`data-focus-ring="text"`)上的 `data-focus-quiet`:
 *   · 树送焦点(`focusElement`)落到它里面那个能打字的东西上 → 标上;
 *   · 指针落进载体(紧跟着的 focusin 是鼠标到达;控件已聚焦的当场标)→ 标上;
 *   · 页面失焦(`window` 的 `blur`)时焦点就在里面 → 标上;
 *   · 键盘从别处走进来(focusin 带 relatedTarget、不是树送的、不紧跟指针)→ 摘掉;
 *   · 打字不摘;页面重新拿到焦点时补发的 `focusin`(`relatedTarget` 为 null)不动。
 *
 * 反证:删 `target.ts` 的 `quietFocus(element)` → 第一组红;删注册表 pointerdown 那两句 →
 * 「鼠标」两条红;不挂 `blur` → 「切走」那条红;focusin 不判到达 → 「键盘走进来」红;
 * `global.css` 少 `:not([data-focus-quiet])` → 最后一组红。
 */

function Harness() {
  useFocusDispatch({ runCommand: vi.fn() })
  return null
}

const quiet = (el: Element) => el.hasAttribute(FOCUS_QUIET_ATTR)
const pointerDown = (el: Element) => el.dispatchEvent(new Event('pointerdown', { bubbles: true }))

/** 一块面:根 + 一个按钮 + 一格文本载体(里面是 textarea)。 */
function mount() {
  const shell = document.createElement('div')
  const button = document.createElement('button')
  const carrier = document.createElement('div')
  carrier.setAttribute('data-focus-ring', 'text')
  const input = document.createElement('textarea')
  carrier.append(input)
  shell.append(button, carrier)
  document.body.append(shell)
  const root = focusTree.register('root', null)
  root.setRoot(shell)
  return { shell, button, carrier, input, root }
}

/** 键盘走进载体:从按钮 Tab 到 textarea 的形 —— focusin 带 relatedTarget,离上一次指针按下很远。 */
function keyboardInto(button: HTMLElement, input: HTMLElement) {
  button.focus()
  input.focus()
}

let now: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  pinMacUserAgent()
  useKeymapStore.setState({ ...initialKeymapState })
  now = vi.spyOn(performance, 'now').mockReturnValue(10_000)
})

afterEach(() => {
  now.mockRestore()
  focusTree.reset()
  focusTree.policy.moveFocus = true
  document.body.innerHTML = ''
})

describe('textCarrierOf', () => {
  it('只认文本载体里那个能打字的东西', () => {
    const { button, carrier, input } = mount()
    expect(textCarrierOf(input)).toBe(carrier)
    expect(textCarrierOf(button)).toBeNull()
    expect(textCarrierOf(carrier)).toBeNull()
    expect(textCarrierOf(null)).toBeNull()
    const loose = document.createElement('input')
    document.body.append(loose)
    expect(textCarrierOf(loose)).toBeNull()
  })
})

describe('树送来的焦点标 quiet', () => {
  it('focusElement 落到文本载体里 → 标上;落到按钮上 → 什么都不标', () => {
    const { button, carrier, input } = mount()
    focusElement(input)
    expect(document.activeElement).toBe(input)
    expect(quiet(carrier)).toBe(true)
    focusElement(button)
    expect(quiet(carrier)).toBe(true) // 离开不摘:下一次进来由进法决定
    expect(button.hasAttribute(FOCUS_QUIET_ATTR)).toBe(false)
  })

  it('响应链的落点 / 收回走的也是同一口:activate 到一个落点是文本控件的作用域 → 标上', () => {
    const { carrier, input, root } = mount()
    const viewer = focusTree.register('viewer', root.instanceId, { restingTarget: () => input })
    viewer.setRoot(carrier)
    viewer.activate('open')
    expect(document.activeElement).toBe(input)
    expect(quiet(carrier)).toBe(true)
  })
})

describe('键盘走进来才画', () => {
  it('从按钮 Tab 进载体(focusin 带 relatedTarget,不是树送的,不紧跟指针)→ 摘掉', () => {
    const { button, carrier, input } = mount()
    focusElement(input)
    expect(quiet(carrier)).toBe(true)
    keyboardInto(button, input)
    expect(quiet(carrier)).toBe(false)
  })

  it('打字不摘:焦点在载体里按字母 → 仍 quiet(插入符就是指示)', () => {
    render(<Harness />)
    const { carrier, input } = mount()
    focusElement(input)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    })
    expect(quiet(carrier)).toBe(true)
  })
})

describe('鼠标点进去不画', () => {
  it('指针按在载体上、随后焦点搬进来(mousedown 缺省动作的形)→ 标上', () => {
    const { button, carrier, input } = mount()
    keyboardInto(button, input)
    expect(quiet(carrier)).toBe(false)
    button.focus()
    pointerDown(carrier)
    now.mockReturnValue(10_000 + POINTER_ARRIVAL_MS - 1)
    input.focus() // 浏览器在 mousedown 的缺省动作里搬的那一下:relatedTarget = button
    expect(quiet(carrier)).toBe(true)
  })

  it('控件已经聚焦且亮着,再点一下 → 当场标上', () => {
    const { button, carrier, input } = mount()
    keyboardInto(button, input)
    expect(quiet(carrier)).toBe(false)
    pointerDown(input)
    expect(quiet(carrier)).toBe(true)
  })

  it('指针落在载体外 → 不动它', () => {
    const { button, carrier, input } = mount()
    keyboardInto(button, input)
    pointerDown(button)
    expect(quiet(carrier)).toBe(false)
  })

  it('指针按下很久之后键盘再走进来 → 照旧摘掉(时间窗关上了)', () => {
    const { button, carrier, input } = mount()
    focusElement(input)
    pointerDown(button)
    now.mockReturnValue(10_000 + POINTER_ARRIVAL_MS)
    keyboardInto(button, input)
    expect(quiet(carrier)).toBe(false)
  })
})

describe('窗口聚焦本身不产生样式', () => {
  it('键盘走进来之后切走(页面 blur)→ 标回 quiet;回来时补发的 focusin(relatedTarget null)→ 仍 quiet', () => {
    const { button, carrier, input } = mount()
    keyboardInto(button, input)
    expect(quiet(carrier)).toBe(false)
    // 切到别的应用:activeElement 不变,window 收一次 blur。
    window.dispatchEvent(new Event('blur'))
    expect(document.activeElement).toBe(input)
    expect(quiet(carrier)).toBe(true)
    // 回来:Chromium 给仍然聚焦的元素补发 focus / focusin,relatedTarget 为 null。
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: null }))
    expect(quiet(carrier)).toBe(true)
  })

  it('页面 blur 时焦点不在文本载体里 → 什么都不标', () => {
    const { button, carrier } = mount()
    focusElement(button)
    window.dispatchEvent(new Event('blur'))
    expect(quiet(carrier)).toBe(false)
    expect(button.hasAttribute(FOCUS_QUIET_ATTR)).toBe(false)
  })
})

describe('global.css 那条文本载体规则认这格属性', () => {
  const strip = (raw: string) => raw.replace(/\/\*[\s\S]*?\*\//g, '')
  const css = strip(readFileSync(resolve(process.cwd(), 'src/styles/global.css'), 'utf8'))

  it('画环的那条带 :not([data-focus-quiet]);摘环的那条(控件自己 outline: none)不带 —— quiet 时也不能露出浏览器默认环', () => {
    expect(css).toMatch(/\[data-focus-ring='text'\]:not\(\[data-focus-quiet\]\):has\(/)
    expect(css).toMatch(/\[data-focus-ring='text'\] :is\(input, textarea, \[contenteditable\]\):focus \{\s*outline: none;/)
    expect(css.match(/data-focus-quiet/g)).toHaveLength(1)
  })
})
