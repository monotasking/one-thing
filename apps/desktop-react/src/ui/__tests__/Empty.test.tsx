import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../Empty'

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const css = strip(readFileSync(path.join(__dirname, '../Empty.module.css'), 'utf-8'))
const tokens = strip(readFileSync(path.join(__dirname, '../../styles/tokens.css'), 'utf-8'))
const block = (selector: string) => css.slice(css.indexOf(selector)).split('}')[0]
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1].trim()
const resolve = (name: string): string | undefined => {
  const value = token(name)
  const ref = value && /^var\(--([\w-]+)\)$/.exec(value)
  return ref ? resolve(ref[1]) : value
}

describe('Empty 的部件', () => {
  it('六个部件各在各位,缺省变体是 default', () => {
    const { container, unmount } = render(
      <Empty data-testid="empty">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <svg data-testid="icon" />
          </EmptyMedia>
          <EmptyTitle>No projects yet</EmptyTitle>
          <EmptyDescription>Get started by creating your first project.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <button type="button">Create project</button>
        </EmptyContent>
      </Empty>,
    )
    const root = screen.getByTestId('empty')
    expect(root.getAttribute('data-variant')).toBe('default')
    expect(screen.getByTestId('icon').parentElement?.getAttribute('data-variant')).toBe('icon')
    expect(screen.getByText('No projects yet').className).toMatch(/title/)
    expect(screen.getByText(/Get started/).className).toMatch(/description/)
    expect(screen.getByRole('button', { name: 'Create project' }).parentElement?.className).toMatch(/content/)
    unmount()
    expect(container.innerHTML).toBe('')
  })

  it('变体照 vega 例子的三种写法:无框、虚线框、浅底', () => {
    expect(block('.empty {')).toMatch(/border:\s*var\(--bw-1\) dashed transparent/)
    expect(block(".empty[data-variant='outline'] {")).toMatch(/border-color:\s*var\(--line-2\)/)
    expect(block(".empty[data-variant='muted'] {")).toMatch(/background:\s*var\(--st-hover\)/)
  })
})

describe('Empty 照 vega 的数', () => {
  it('内边距 48、间距 16、头部最宽 384、图标格 40 里放 24 的图标', () => {
    expect(resolve('empty-pad')).toBe('48px')
    expect(resolve('empty-gap')).toBe('16px')
    expect(resolve('empty-header-w')).toBe('384px')
    expect(resolve('empty-icon-box')).toBe('40px')
    expect(resolve('empty-icon')).toBe('24px')
  })

  it('标题 18 中等、行高 28、字距收一点;说明 14、行高 1.625、浅色', () => {
    expect([resolve('empty-title-fs'), resolve('empty-title-lh'), resolve('empty-title-ls')]).toEqual(['18px', '1.556', '-0.025em'])
    expect(block('.title {')).toMatch(/font-weight:\s*var\(--ctl-fw\)/)
    expect([resolve('empty-desc-fs'), resolve('empty-desc-lh')]).toEqual(['14px', '1.625'])
    expect(block('.description {')).toMatch(/color:\s*var\(--text-3\)/)
  })

  it('整块居中、占满父容器的剩余高度;说明里的链接随正文色、带下划线', () => {
    expect(block('.empty {')).toMatch(/flex:\s*1 1 0%/)
    expect(block('.empty {')).toMatch(/justify-content:\s*center/)
    expect(block('.empty {')).toMatch(/text-align:\s*center/)
    expect(block('.description a {')).toMatch(/color:\s*inherit/)
    expect(block('.description a {')).toMatch(/text-decoration:\s*underline/)
  })
})
