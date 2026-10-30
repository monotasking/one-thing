import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../Alert'

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const css = `\n${strip(readFileSync(path.join(__dirname, '../Alert.module.css'), 'utf-8'))}`
const tokens = strip(readFileSync(path.join(__dirname, '../../styles/tokens.css'), 'utf-8'))
const block = (selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim()
const resolve = (name: string): string | undefined => {
  const value = token(name)
  const ref = value && /^var\(--([\w-]+)\)$/.exec(value)
  return ref ? resolve(ref[1]) : value
}

describe('Alert 的部件', () => {
  it('四个部件各在各位,缺省变体是 default、角色是 alert', () => {
    render(
      <Alert data-testid="alert">
        <svg data-testid="icon" />
        <AlertTitle>Something went wrong!</AlertTitle>
        <AlertDescription>Your session has expired.</AlertDescription>
        <AlertAction>
          <button type="button">Undo</button>
        </AlertAction>
      </Alert>,
    )
    const root = screen.getByRole('alert')
    expect(root).toBe(screen.getByTestId('alert'))
    expect(root.getAttribute('data-variant')).toBe('default')
    expect(screen.getByText('Something went wrong!').className).toMatch(/title/)
    expect(screen.getByText(/session has expired/).className).toMatch(/description/)
    expect(screen.getByRole('button', { name: 'Undo' }).parentElement?.className).toMatch(/action/)
  })

  it('不是出错的那一种可以换成 status,读屏不打断', () => {
    render(
      <Alert role="status" variant="destructive">
        <AlertDescription>No working directory.</AlertDescription>
      </Alert>,
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status').getAttribute('data-variant')).toBe('destructive')
  })
})

describe('Alert 照 vega 的数', () => {
  it('内边距 12 / 16、行距 2、字 14 行高 20、细框圆角', () => {
    expect([resolve('alert-py'), resolve('alert-px'), resolve('alert-row-gap')]).toEqual(['12px', '16px', '2px'])
    expect(resolve('alert-lh')).toBe('1.4286')
    expect(block('.alert {')).toMatch(/border:\s*var\(--bw-1\) solid var\(--line-1\)/)
    expect(block('.alert {')).toMatch(/border-radius:\s*var\(--r-2\)/)
    expect(block('.alert {')).toMatch(/display:\s*grid/)
  })

  it('带图标时两栏、栏距 10,图标 16 跨两行、往下挪 2 与第一行字对齐', () => {
    expect(block('.alert:has(> svg) {')).toMatch(/grid-template-columns:\s*auto 1fr/)
    expect(resolve('alert-col-gap')).toBe('10px')
    expect(block('.alert > svg {')).toMatch(/grid-row:\s*span 2/)
    expect(resolve('icon-md')).toBe('16px')
    expect(resolve('item-media-nudge')).toBe('2px')
    expect(block('.alert:has(> svg) > .title {')).toMatch(/grid-column-start:\s*2/)
  })

  it('带动作时右边让出 72,动作钉在右上角 10 / 12', () => {
    expect(block('.alert:has(> .action) {')).toMatch(/padding-right:\s*var\(--alert-action-room\)/)
    expect(resolve('alert-action-room')).toBe('72px')
    expect(block('.action {')).toMatch(/position:\s*absolute/)
    expect([resolve('alert-action-top'), resolve('alert-action-right')]).toEqual(['10px', '12px'])
  })

  it('出错那一型字是危险色、说明九成;说明里的链接随正文色带下划线', () => {
    expect(block(".alert[data-variant='destructive'] {")).toMatch(/color:\s*var\(--danger\)/)
    expect(block(".alert[data-variant='destructive'] > .description {")).toMatch(/var\(--danger\) 90%/)
    expect(block('.description {')).toMatch(/color:\s*var\(--text-3\)/)
    expect(block('.title a,')).toMatch(/text-decoration:\s*underline/)
    expect(resolve('alert-link-offset')).toBe('3px')
  })
})
