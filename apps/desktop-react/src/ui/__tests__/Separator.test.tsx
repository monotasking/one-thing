import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Separator } from '../Separator'

const css = `\n${readFileSync(path.join(__dirname, '../Separator.module.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const block = (selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]

describe('Separator', () => {
  it('缺省是横的、只作装饰:role none,不报方向', () => {
    render(<Separator data-testid="sep" />)
    const sep = screen.getByTestId('sep')
    expect(sep.getAttribute('role')).toBe('none')
    expect(sep.getAttribute('data-orientation')).toBe('horizontal')
    expect(sep.getAttribute('aria-orientation')).toBeNull()
    render(<Separator orientation="vertical" data-testid="vertical" />)
    expect(screen.getByTestId('vertical').getAttribute('aria-orientation')).toBeNull()
  })

  it('不是装饰时是 separator,竖的那一条报方向', () => {
    render(<Separator decorative={false} orientation="vertical" data-testid="sep" />)
    const sep = screen.getByTestId('sep')
    expect(sep.getAttribute('role')).toBe('separator')
    expect(sep.getAttribute('aria-orientation')).toBe('vertical')
  })

  it('横的一像素满宽、竖的一像素撑满高;选择器零特异性,消费方一个类就盖得过', () => {
    expect(block(":where(.separator[data-orientation='horizontal']) {")).toMatch(/height:\s*var\(--bw-1\)/)
    expect(block(":where(.separator[data-orientation='horizontal']) {")).toMatch(/width:\s*100%/)
    expect(block(":where(.separator[data-orientation='vertical']) {")).toMatch(/width:\s*var\(--bw-1\)/)
    expect(block(":where(.separator[data-orientation='vertical']) {")).toMatch(/align-self:\s*stretch/)
    expect(block(':where(.separator) {')).toMatch(/background:\s*var\(--line-1\)/)
    expect(css.match(/^[^\s{}][^{}]*\{/gm)?.every((selector) => selector.startsWith(':where('))).toBe(true)
  })
})
