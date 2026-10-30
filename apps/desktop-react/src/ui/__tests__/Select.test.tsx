import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Select } from '../Select'

/**
 * Select 是「触发器 + 既有的 Menu」拼出来的,所以这里不重测菜单的定位与 Esc
 * (那是 Menu 的事),只测拼接处的三件:开合、选中回调、以及**再点触发器要能收起**。
 *
 * 第三件是有来历的:Menu 的「点外关」听 window 上的 pointerdown,而触发器就在菜单外面。
 * 不在触发器上拦住那一下,第二次点会先关再开 —— 屏幕上看起来是「点了没反应」。
 * 这条用例就是钉那个坑的。
 */
const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
]

describe('Select:开合与选中', () => {
  it('默认收起,触发器显示当前项的 label', () => {
    render(<Select options={OPTIONS} value="b" onChange={() => {}} label="m" />)
    const trigger = screen.getByRole('combobox', { name: 'm' })
    expect(trigger.textContent).toContain('Beta')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('listbox')).toBe(null)
  })

  it('点触发器展开,菜单里每个选项一行,当前项打勾', () => {
    render(<Select options={OPTIONS} value="b" onChange={() => {}} label="m" />)
    fireEvent.click(screen.getByRole('combobox', { name: 'm' }))

    expect(screen.getByRole('listbox')).toBeTruthy()
    const items = screen.getAllByRole('option')
    expect(items.map((el) => el.getAttribute('aria-selected'))).toEqual(['false', 'true'])
  })

  it('APG listbox 语义:触发器 combobox + aria-controls 指着展开的那块面板', () => {
    render(<Select options={OPTIONS} value="b" onChange={() => {}} label="m" />)
    const trigger = screen.getByRole('combobox', { name: 'm' })
    // 收起时不指:指一个还没渲染出来的 id 是一条断掉的引用。
    expect(trigger.getAttribute('aria-controls')).toBe(null)

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(trigger.getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id)
  })

  it('触发器上按 ↓ 也展开(APG combobox 那一下)', () => {
    render(<Select options={OPTIONS} value="b" onChange={() => {}} label="m" />)
    const trigger = screen.getByRole('combobox', { name: 'm' })
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    expect(screen.getByRole('listbox')).toBeTruthy()
  })

  it('面板里方向键走选项,整组只占一个 Tab 位', () => {
    render(<Select options={OPTIONS} value="b" onChange={() => {}} label="m" />)
    fireEvent.click(screen.getByRole('combobox', { name: 'm' }))
    const list = screen.getByRole('listbox')
    const items = screen.getAllByRole('option')
    // 初始:Tab 位落在当前选中的那一项(Beta)上。
    expect(items.map((el) => el.tabIndex)).toEqual([-1, 0])

    items[1].focus()
    fireEvent.keyDown(list, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(items[0])
    expect(items.map((el) => el.tabIndex)).toEqual([0, -1])
  })

  it('选一项 = 交出 value 并收起', () => {
    const onChange = vi.fn()
    render(<Select options={OPTIONS} value="b" onChange={onChange} label="m" />)
    fireEvent.click(screen.getByRole('combobox', { name: 'm' }))
    fireEvent.click(screen.getByRole('option', { name: 'Alpha' }))

    expect(onChange).toHaveBeenCalledWith('a')
    expect(screen.queryByRole('listbox')).toBe(null)
  })

  it('再点一次触发器收起(pointerdown 被拦住,不会先关再开)', () => {
    render(<Select options={OPTIONS} value="b" onChange={() => {}} label="m" />)
    const trigger = screen.getByRole('combobox', { name: 'm' })

    fireEvent.click(trigger)
    expect(screen.getByRole('listbox')).toBeTruthy()

    // 真实点击是 pointerdown 在前、click 在后;两下都发,才复现得出那个坑
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    expect(screen.queryByRole('listbox')).toBe(null)
  })

  it('禁用时展不开', () => {
    render(<Select options={OPTIONS} value="b" onChange={() => {}} disabled label="m" />)
    const trigger = screen.getByRole('combobox', { name: 'm' }) as HTMLButtonElement
    expect(trigger.disabled).toBe(true)
    fireEvent.click(trigger)
    expect(screen.queryByRole('listbox')).toBe(null)
  })
})

describe('Select:选项可以用自己的字体画出来', () => {
  const FONTS = [
    { value: 'a', label: 'Alpha', previewFont: 'serif' },
    { value: 'b', label: 'Beta' },
  ]

  it('触发器上的当前项用它自己的字体', () => {
    render(<Select options={FONTS} value="a" onChange={() => {}} label="m" />)
    const value = screen.getByText('Alpha')
    expect(value.style.fontFamily).toBe('serif')
  })

  it('面板里带字体的那一项用它的字体,不带的保持菜单的字体', () => {
    render(<Select options={FONTS} value="b" onChange={() => {}} label="m" />)
    fireEvent.click(screen.getByRole('combobox', { name: 'm' }))
    const [alpha, beta] = screen.getAllByRole('option')
    expect(alpha.querySelector<HTMLElement>('[style]')?.style.fontFamily).toBe('serif')
    expect(beta.querySelector('[style]')).toBe(null)
  })
})

describe('Select:选项可以带一枚色块', () => {
  const COLORS = [
    { value: 'a', label: 'Alpha', swatch: 'red' },
    { value: 'b', label: 'Beta' },
  ]

  it('触发器与面板里带色块的那一项前面画一枚点,读屏不念它', () => {
    render(<Select options={COLORS} value="a" onChange={() => {}} label="m" />)
    const dot = screen.getByRole('combobox', { name: 'm' }).querySelector<HTMLElement>('[aria-hidden="true"][style]')
    expect(dot?.style.background).toBe('red')
    fireEvent.click(screen.getByRole('combobox', { name: 'm' }))
    const [alpha, beta] = screen.getAllByRole('option')
    expect(alpha.querySelector<HTMLElement>('[aria-hidden="true"][style]')?.style.background).toBe('red')
    expect(beta.querySelector('[aria-hidden="true"][style]')).toBe(null)
  })
})

const readCss = (file: string) =>
  `\n${readFileSync(path.join(__dirname, file), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const selectCss = readCss('../Select.module.css')
const menuCss = readCss('../Menu.module.css')
const cssBlock = (css: string, selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]

describe('Select:照 vega 的分组、禁用项、占位字、无效态', () => {
  const groups = [
    { label: 'Fruits', options: [{ value: 'apple', label: 'Apple' }, { value: 'banana', label: 'Banana', disabled: true }] },
    { label: 'Vegetables', options: [{ value: 'carrot', label: 'Carrot' }] },
  ]

  it('分组:每组一个 role group,由组标签起名;组与组之间一条分隔线', () => {
    render(<Select options={groups} value="" onChange={() => {}} label="Food" />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Food' }))
    const found = screen.getAllByRole('group')
    expect(found.map((group) => group.getAttribute('aria-labelledby') && document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent)).toEqual(['Fruits', 'Vegetables'])
    expect(found[1].previousElementSibling?.getAttribute('aria-hidden')).toBe('true')
  })

  it('禁用项画得出、点不动', () => {
    const onChange = vi.fn()
    render(<Select options={groups} value="" onChange={onChange} label="Food" />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Food' }))
    const banana = screen.getByRole('option', { name: 'Banana' })
    expect(banana).toHaveProperty('disabled', true)
    fireEvent.click(banana)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('没有当前项时画占位字;无效时报 aria-invalid;Field 摊来的 id 落在触发器上', () => {
    render(<Select options={groups} value="" onChange={() => {}} placeholder="Select a fruit" invalid id="fruit" />)
    const trigger = screen.getByRole('combobox')
    expect(trigger.textContent).toBe('Select a fruit')
    expect(trigger.hasAttribute('data-placeholder')).toBe(true)
    expect(trigger.getAttribute('aria-invalid')).toBe('true')
    expect(trigger.id).toBe('fruit')
  })

  it('触发器左 10 右 8、间距 6、箭头 16;面板不留外边距,每组四周 4,组标签 12 号浅色', () => {
    const trigger = cssBlock(selectCss, '.trigger[data-size] {')
    expect(trigger).toMatch(/padding:\s*var\(--sp-2\) var\(--sp-2\) var\(--sp-2\) var\(--sp-2-5\)/)
    expect(trigger).toMatch(/gap:\s*var\(--sp-1-5\)/)
    expect(cssBlock(selectCss, '.chevron {')).toMatch(/width:\s*var\(--icon-md\)/)
    expect(cssBlock(selectCss, '.trigger[data-placeholder] .value {')).toMatch(/color:\s*var\(--text-3\)/)
    expect(cssBlock(selectCss, '.content {')).toMatch(/--menu-pad:\s*0/)
    expect(cssBlock(selectCss, '.group {')).toMatch(/padding:\s*var\(--sp-1\)/)
    expect(cssBlock(selectCss, '.label {')).toMatch(/font-size:\s*var\(--fs-micro\)/)
    expect(cssBlock(selectCss, '.separator {')).toMatch(/margin:\s*var\(--sp-1\) 0/)
  })

  it('勾在右边:选项右让 32,勾 16 钉在右 8,上下 6', () => {
    expect(cssBlock(menuCss, ".list[role='listbox'] .item {")).toMatch(/padding-right:\s*var\(--sp-6\)/)
    expect(cssBlock(menuCss, ".list[role='listbox'] .item {")).toMatch(/padding-block:\s*var\(--sp-1-5\)/)
    expect(cssBlock(menuCss, ".list[role='listbox'] .check {")).toMatch(/position:\s*absolute/)
    expect(cssBlock(menuCss, ".list[role='listbox'] .check {")).toMatch(/right:\s*var\(--sp-2\)/)
    expect(cssBlock(menuCss, ".list[role='listbox'] .check {")).toMatch(/width:\s*var\(--icon-md\)/)
  })
})
