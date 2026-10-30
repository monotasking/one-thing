import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '../Command'

const css = `\n${readFileSync(path.join(__dirname, '../Command.module.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const block = (selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]

describe('Command 的部件', () => {
  it('输入框交回新值;列表是 listbox、组由标题起名、项是 option,键盘位报 aria-selected', () => {
    const onValueChange = vi.fn()
    render(
      <Command>
        <CommandInput value="" onValueChange={onValueChange} aria-label="Search" />
        <CommandList aria-label="Results">
          <CommandGroup heading="Settings">
            <CommandItem active>
              Profile<CommandShortcut>⌘P</CommandShortcut>
            </CommandItem>
            <CommandItem>Billing</CommandItem>
          </CommandGroup>
          <CommandEmpty>No results found.</CommandEmpty>
        </CommandList>
      </Command>,
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), { target: { value: 'pro' } })
    expect(onValueChange).toHaveBeenLastCalledWith('pro')
    expect(screen.getByRole('listbox', { name: 'Results' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Settings' })).toBeTruthy()
    const [profile, billing] = screen.getAllByRole('option')
    expect(profile.getAttribute('aria-selected')).toBe('true')
    expect(profile.hasAttribute('data-selected')).toBe(true)
    expect(billing.getAttribute('aria-selected')).toBe('false')
    expect(profile.tabIndex).toBe(-1)
  })

  it('照 vega 的数:输入框 32 高、放大镜 16 半透明;项上下 6 左右 8 圆角 6;组标题 12 号中等浅色;空态上下 24', () => {
    expect(block('.inputWrap {')).toMatch(/height:\s*var\(--ctl-h-sm\)/)
    expect(block('.inputIcon {')).toMatch(/opacity:\s*var\(--state-disabled-o\)/)
    expect(block('.item {')).toMatch(/padding:\s*var\(--sp-1-5\) var\(--sp-2\)/)
    expect(block('.item {')).toMatch(/border-radius:\s*var\(--r-item\)/)
    expect(block('.heading {')).toMatch(/font-weight:\s*var\(--ctl-fw\)/)
    expect(block('.empty {')).toMatch(/padding:\s*var\(--sp-5\) 0/)
  })

  it('键盘位与悬停是两种底(壳的 hover ≠ active)', () => {
    expect(block('.item:hover:not(:disabled) {')).toMatch(/background:\s*var\(--st-hover\)/)
    expect(block('.item[data-selected] {')).toMatch(/background:\s*var\(--st-sel\)/)
  })
})
