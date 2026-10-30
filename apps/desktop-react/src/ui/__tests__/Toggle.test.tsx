import { readFileSync } from 'node:fs'
import path from 'node:path'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Toggle } from '../Toggle'
import { ToggleGroup, ToggleGroupItem } from '../ToggleGroup'

const read = (file: string) => `\n${readFileSync(path.join(__dirname, file), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const toggleCss = read('../Toggle.module.css')
const groupCss = read('../ToggleGroup.module.css')
const tokens = read('../../styles/tokens.css')
const block = (css: string, selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim()
const resolve = (name: string): string | undefined => {
  const value = token(name)
  const ref = value && /^var\(--([\w-]+)\)$/.exec(value)
  return ref ? resolve(ref[1]) : value
}

describe('Toggle', () => {
  it('自持时按一下翻开关,aria-pressed 与 data-state 跟着走', () => {
    const onPressedChange = vi.fn()
    render(<Toggle aria-label="Bold" onPressedChange={onPressedChange} />)
    const button = screen.getByRole('button', { name: 'Bold' })
    expect(button.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(button)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('data-state')).toBe('on')
    expect(onPressedChange).toHaveBeenLastCalledWith(true)
  })

  it('受控时只报新值,开不开由外面说;缺省变体 default、尺寸 md', () => {
    const onPressedChange = vi.fn()
    render(<Toggle aria-label="Italic" pressed onPressedChange={onPressedChange} />)
    const button = screen.getByRole('button', { name: 'Italic' })
    fireEvent.click(button)
    expect(onPressedChange).toHaveBeenLastCalledWith(false)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect([button.getAttribute('data-variant'), button.getAttribute('data-size')]).toEqual(['default', 'md'])
  })

  it('照 vega 的数:高 32 / 36 / 40、左右 10、图标起头那侧 8(sm 6)、圆角 8、图标 16', () => {
    expect([resolve('ctl-h-sm'), resolve('ctl-h-md'), resolve('ctl-h-lg')]).toEqual(['32px', '36px', '40px'])
    expect(block(toggleCss, '.toggle {')).toMatch(/height:\s*var\(--ctl-h-md\)/)
    expect(block(toggleCss, ".toggle:where([data-size='sm']) {")).toMatch(/height:\s*var\(--ctl-h-sm\)/)
    expect(block(toggleCss, ".toggle:where([data-size='lg']) {")).toMatch(/height:\s*var\(--ctl-h-lg\)/)
    expect([resolve('toggle-px'), resolve('toggle-px-icon'), resolve('toggle-px-icon-sm')]).toEqual(['10px', '8px', '6px'])
    expect(block(toggleCss, ".toggle:where(:has(> [data-icon='inline-start'])) {")).toMatch(/padding-left:\s*var\(--toggle-px-icon\)/)
    expect(block(toggleCss, '.toggle {')).toMatch(/border-radius:\s*var\(--r-ctl\)/)
    expect(block(toggleCss, '.toggle > :where(svg) {')).toMatch(/width:\s*var\(--icon-md\)/)
  })

  it('开着与悬停同一层浅底;outline 一圈细框加一层浅影;禁用半透明', () => {
    expect(block(toggleCss, ".toggle:where(:hover:not(:disabled), [data-state='on']) {")).toMatch(/background:\s*var\(--st-hover\)/)
    expect(block(toggleCss, ".toggle:where([data-variant='outline']) {")).toMatch(/border:\s*var\(--bw-1\) solid var\(--line-1\)/)
    expect(block(toggleCss, ".toggle:where([data-variant='outline']) {")).toMatch(/box-shadow:\s*var\(--elev-ctl\)/)
    expect(block(toggleCss, '.toggle:where(:disabled) {')).toMatch(/opacity:\s*var\(--state-disabled-o\)/)
  })

  it('除了根那一条,选择器都包在 :where 里 —— 消费方的一个类盖得过尺寸与状态', () => {
    const selectors = toggleCss.match(/^[^\s{}][^{}]*\{/gm) ?? []
    expect(selectors.filter((selector) => !selector.includes(':where('))).toEqual(['.toggle {'])
  })
})

function Single({ onValueChange }: { onValueChange?: (value: string) => void }) {
  const [value, setValue] = useState('top')
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      aria-label="Position"
      value={value}
      onValueChange={(next) => {
        setValue(next)
        onValueChange?.(next)
      }}
    >
      <ToggleGroupItem value="top">Top</ToggleGroupItem>
      <ToggleGroupItem value="bottom">Bottom</ToggleGroupItem>
      <ToggleGroupItem value="left" variant="default">
        Left
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

describe('ToggleGroup', () => {
  it('单选:每项是 radio,点另一项换过去,点开着的那项交回空值', () => {
    const onValueChange = vi.fn()
    render(<Single onValueChange={onValueChange} />)
    const [top, bottom] = screen.getAllByRole('radio')
    expect(top.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(bottom)
    expect(onValueChange).toHaveBeenLastCalledWith('bottom')
    expect(bottom.getAttribute('aria-checked')).toBe('true')
    expect(top.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(bottom)
    expect(onValueChange).toHaveBeenLastCalledWith('')
  })

  it('组上说的变体压过项自己的;一组只占一个 Tab 位,方向键在项之间走', () => {
    render(<Single />)
    const group = screen.getByRole('group', { name: 'Position' })
    const items = screen.getAllByRole('radio')
    expect(items.map((item) => item.getAttribute('data-variant'))).toEqual(['outline', 'outline', 'outline'])
    expect(items.map((item) => item.tabIndex)).toEqual([0, -1, -1])
    items[0].focus()
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(items[1])
  })

  it('多选:每项报 aria-pressed,按一下加进去、再按一下拿出来;缺省间距 2', () => {
    const onValueChange = vi.fn()
    render(
      <ToggleGroup type="multiple" aria-label="Format" onValueChange={onValueChange}>
        <ToggleGroupItem value="bold">B</ToggleGroupItem>
        <ToggleGroupItem value="italic">I</ToggleGroupItem>
      </ToggleGroup>,
    )
    const [bold, italic] = screen.getAllByRole('button')
    fireEvent.click(bold)
    fireEvent.click(italic)
    expect(onValueChange).toHaveBeenLastCalledWith(['bold', 'italic'])
    fireEvent.click(bold)
    expect(onValueChange).toHaveBeenLastCalledWith(['italic'])
    expect(bold.getAttribute('aria-pressed')).toBe('false')
    const group = screen.getByRole('group', { name: 'Format' })
    expect(group.getAttribute('data-spacing')).toBe('2')
    expect(group.style.getPropertyValue('--toggle-group-gap')).toBe('2')
  })

  it('间距 0 时贴成一条:项左右 8、中间无圆角、只有两端圆、outline 相邻处只留一道线', () => {
    expect(block(groupCss, '.group {')).toMatch(/gap:\s*calc\(var\(--sp-1\) \* var\(--toggle-group-gap\)\)/)
    expect(block(groupCss, ".group > .item[data-spacing='0'] {")).toMatch(/padding:\s*0 var\(--sp-2\)/)
    expect(block(groupCss, ".group > .item[data-spacing='0'] {")).toMatch(/border-radius:\s*0/)
    expect(block(groupCss, ".group[data-orientation='horizontal'] > .item[data-spacing='0']:first-child {")).toMatch(/border-top-left-radius:\s*var\(--r-ctl\)/)
    expect(block(groupCss, ".group[data-orientation='horizontal'] > .item[data-spacing='0']:last-child {")).toMatch(/border-bottom-right-radius:\s*var\(--r-ctl\)/)
    expect(block(groupCss, ".group[data-orientation='horizontal'] > .item[data-spacing='0'][data-variant='outline']:not(:first-child) {")).toMatch(/border-left-width:\s*0/)
    expect(block(groupCss, ".group[data-spacing='0'][data-variant='outline'] {")).toMatch(/box-shadow:\s*var\(--elev-ctl\)/)
  })
})
