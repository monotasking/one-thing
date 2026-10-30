import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Badge, CountBadge } from '../Badge'
import { Button } from '../Button'
import { Kbd, KbdGroup } from '../Kbd'
import { Switch } from '../Switch'

const read = (file: string) => `\n${readFileSync(path.join(__dirname, file), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const block = (css: string, selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]
const button = read('../Button.module.css')
const badge = read('../Badge.module.css')
const kbd = read('../Kbd.module.css')
const tooltip = read('../Tooltip.module.css')
const tokens = read('../../styles/tokens.css')

describe('Button 照 vega 的四档', () => {
  it('xs / md / lg 各有自己的类,sm 是缺省', () => {
    render(
      <>
        <Button size="xs">a</Button>
        <Button>b</Button>
        <Button size="lg">c</Button>
      </>,
    )
    expect(screen.getByRole('button', { name: 'a' }).className).toMatch(/xs/)
    expect(screen.getByRole('button', { name: 'b' }).className).not.toMatch(/xs|md|lg/)
    expect(screen.getByRole('button', { name: 'c' }).className).toMatch(/lg/)
  })

  it('高 24 / 32 / 36 / 40;左右 10(xs 8);xs 12 号字;md / lg 间距 6;图标起头侧 6(md / lg 8)', () => {
    expect(tokens).toMatch(/--ctl-h-xs:\s*24px/)
    expect(block(button, '.btn {')).toMatch(/padding:\s*0 var\(--sp-2-5\)/)
    expect(block(button, '.xs {')).toMatch(/height:\s*var\(--ctl-h-xs\)/)
    expect(block(button, '.xs {')).toMatch(/padding:\s*0 var\(--sp-2\)/)
    expect(block(button, '.xs {')).toMatch(/font-size:\s*var\(--fs-micro\)/)
    expect(block(button, '.md {')).toMatch(/gap:\s*var\(--sp-1-5\)/)
    expect(block(button, '.lg {')).toMatch(/height:\s*var\(--ctl-h-lg\)/)
    expect(block(button, ".btn:has(> [data-icon='inline-start']) {")).toMatch(/padding-left:\s*var\(--sp-1-5\)/)
    expect(block(button, ".md:has(> [data-icon='inline-start']),")).toMatch(/padding-left:\s*var\(--sp-2\)/)
    expect(block(button, '.lg.iconOnly {')).toMatch(/width:\s*var\(--ctl-h-lg\)/)
    expect(block(button, '.outline {')).toMatch(/color:\s*var\(--text-1\)/)
  })
})

describe('Badge 照 vega', () => {
  it('六个变体落在 data-variant;计数徽另是一件', () => {
    render(
      <>
        <Badge variant="outline">tag</Badge>
        <CountBadge tone="danger">3</CountBadge>
      </>,
    )
    expect(screen.getByText('tag').getAttribute('data-variant')).toBe('outline')
    expect(screen.getByText('3').getAttribute('data-variant')).toBeNull()
  })

  it('高 20、左右 8、12 号中等、全圆角;危险那一型只换字色(壳规状态色不上底)', () => {
    expect(tokens).toMatch(/--badge-h:\s*20px/)
    expect(block(badge, '.label {')).toMatch(/height:\s*var\(--badge-h\)/)
    expect(block(badge, '.label {')).toMatch(/border-radius:\s*var\(--r-full\)/)
    expect(block(badge, ".label[data-variant='destructive'] {")).toMatch(/background:\s*var\(--st-hover\)/)
    expect(block(badge, ".label[data-variant='outline'] {")).toMatch(/border-color:\s*var\(--line-1\)/)
  })
})

describe('Switch / Kbd / Tooltip 照 vega', () => {
  it('Switch 32×18.4 球 16,sm 24×14 球 12', () => {
    render(<Switch size="sm" checked onChange={() => {}} label="s" />)
    expect(screen.getByRole('switch', { name: 's' }).className).toMatch(/sm/)
    expect(tokens).toMatch(/--switch-w:\s*32px/)
    expect(tokens).toMatch(/--switch-h:\s*18\.4px/)
    expect(tokens).toMatch(/--switch-w-sm:\s*24px/)
    expect(tokens).toMatch(/--switch-knob-sm:\s*12px/)
  })

  it('Kbd 20 见方、圆角 6、浅底、12 号中等;KbdGroup 间距 4', () => {
    render(
      <KbdGroup>
        <Kbd>Ctrl</Kbd>
      </KbdGroup>,
    )
    expect(screen.getByText('Ctrl').hasAttribute('data-kbd')).toBe(true)
    expect(block(kbd, '.kbd {')).toMatch(/height:\s*var\(--kbd-h\)/)
    expect(block(kbd, '.kbd {')).toMatch(/background:\s*var\(--st-hover\)/)
    expect(block(kbd, '.group {')).toMatch(/gap:\s*var\(--sp-1\)/)
  })

  it('Tooltip 上下 6 左右 12、圆角 8、带 10 的小三角;里面的键帽反色', () => {
    expect(block(tooltip, '.tip {')).toMatch(/padding:\s*var\(--sp-1-5\) var\(--sp-3\)/)
    expect(block(tooltip, '.tip {')).toMatch(/border-radius:\s*var\(--r-ctl\)/)
    expect(block(tooltip, '.tip::after {')).toMatch(/width:\s*var\(--tooltip-arrow\)/)
    expect(block(tooltip, '.tip [data-kbd] {')).toMatch(/color:\s*var\(--tooltip-text\)/)
  })
})
