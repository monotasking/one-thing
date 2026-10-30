import { readFileSync } from 'node:fs'
import path from 'node:path'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Combobox } from '../Combobox'
import type { SelectOption } from '../Select'
import { FocusScope } from '../../focus/FocusScope'
import { focusTree } from '../../focus/registry'
import { FocusDispatchHarness } from '../../test/focus-harness'

const css = `\n${readFileSync(path.join(__dirname, '../Combobox.module.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const block = (selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]

const FRAMEWORKS: SelectOption[] = ['Next.js', 'SvelteKit', 'Nuxt.js', 'Remix', 'Astro'].map((name) => ({
  value: name,
  label: name,
  disabled: name === 'Remix',
}))

function Single({ onEscapeOuter, initial = '' }: { onEscapeOuter?: () => boolean; initial?: string }) {
  const [value, setValue] = useState(initial)
  return (
    <FocusScope scope="root" onEscape={onEscapeOuter}>
      {({ scopeProps }) => (
        <div {...scopeProps}>
          <FocusDispatchHarness />
          <Combobox
            options={FRAMEWORKS}
            value={value}
            onChange={setValue}
            emptyText="No items found."
            label="Framework"
            showClear
            clearLabel="Clear"
          />
          <output data-testid="value">{value}</output>
        </div>
      )}
    </FocusScope>
  )
}

function Multiple() {
  const [value, setValue] = useState(['Next.js'])
  return (
    <Combobox
      multiple
      options={FRAMEWORKS}
      value={value}
      onChange={setValue}
      emptyText="No items found."
      label="Frameworks"
      removeLabel={(label) => `Remove ${label}`}
    />
  )
}

afterEach(() => {
  focusTree.reset()
})

describe('Combobox:单选', () => {
  it('打字就过滤,↓ 移键盘位(aria-activedescendant 跟着),↵ 选中并收起', () => {
    render(<Single />)
    const input = screen.getByRole('combobox', { name: 'Framework' })
    input.focus()
    fireEvent.change(input, { target: { value: 'n' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Next.js', 'Nuxt.js'])
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(document.getElementById(input.getAttribute('aria-activedescendant')!)?.textContent).toBe('Nuxt.js')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByTestId('value').textContent).toBe('Nuxt.js')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect((input as HTMLInputElement).value).toBe('Nuxt.js')
  })

  it('没有匹配时说空态那一句;禁用项画得出、点不动', () => {
    render(<Single />)
    const input = screen.getByRole('combobox', { name: 'Framework' })
    fireEvent.click(input)
    fireEvent.click(screen.getByRole('option', { name: 'Remix' }))
    expect(screen.getByTestId('value').textContent).toBe('')
    fireEvent.change(input, { target: { value: 'zzz' } })
    expect(screen.getByText('No items found.')).toBeTruthy()
    expect(screen.queryAllByRole('option')).toHaveLength(0)
  })

  it('Esc 只收起面板,外层作用域收不到;面板关着时 Esc 才交给外层', () => {
    const outer = vi.fn(() => true)
    render(<Single onEscapeOuter={outer} />)
    const input = screen.getByRole('combobox', { name: 'Framework' })
    input.focus()
    fireEvent.click(input)
    expect(screen.getByRole('listbox')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(outer).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(outer).toHaveBeenCalledTimes(1)
  })

  it('清除钮把值清空', () => {
    render(<Single initial="Astro" />)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByTestId('value').textContent).toBe('')
  })
})

describe('Combobox:多选', () => {
  it('选中追加一片、面板不收;退格删掉最后一片;片上的 × 删那一片', () => {
    render(<Multiple />)
    const input = screen.getByRole('combobox', { name: 'Frameworks' })
    fireEvent.click(input)
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBe('true')
    fireEvent.click(screen.getByRole('option', { name: 'Astro' }))
    expect(screen.getByRole('listbox')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove Astro' })).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Backspace' })
    expect(screen.queryByRole('button', { name: 'Remove Astro' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Next.js' }))
    expect(screen.queryByRole('button', { name: 'Remove Next.js' })).toBeNull()
  })
})

describe('Combobox 照 vega 的数', () => {
  it('输入组高 36、左 10;纸片高 22、12 号中等、浅底;面板离输入框 6、列表四周 4', () => {
    expect(block('.group[data-focus-scope] {')).toMatch(/height:\s*var\(--ctl-h-md\)/)
    expect(block('.group[data-focus-scope] {')).toMatch(/padding:\s*0 var\(--sp-1\) 0 var\(--sp-2-5\)/)
    expect(block('.chip {')).toMatch(/height:\s*var\(--combobox-chip-h\)/)
    expect(block('.chip {')).toMatch(/font-size:\s*var\(--fs-micro\)/)
    expect(block('.chip {')).toMatch(/background:\s*var\(--st-hover\)/)
    expect(block('.content:not([data-flipped]) {')).toMatch(/margin-top:\s*var\(--sp-1-5\)/)
    expect(block('.list {')).toMatch(/padding:\s*var\(--sp-1\)/)
  })

  it('选项上下 6、左 8、右让 32;键盘位与悬停是两种底', () => {
    expect(block('.item {')).toMatch(/padding:\s*var\(--sp-1-5\) var\(--sp-6\) var\(--sp-1-5\) var\(--sp-2\)/)
    expect(block('.item:hover:not(:disabled) {')).toMatch(/background:\s*var\(--st-hover\)/)
    expect(block('.item[data-active] {')).toMatch(/background:\s*var\(--st-sel\)/)
    expect(block('.indicator {')).toMatch(/right:\s*var\(--sp-2\)/)
  })
})
