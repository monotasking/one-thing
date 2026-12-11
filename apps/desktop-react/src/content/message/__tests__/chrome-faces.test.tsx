import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MessageChrome } from '../MessageChrome'


const css = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../MessageChrome.module.css'),
  'utf-8',
).replace(/\/\*[\s\S]*?\*\//g, '')

describe('脸,一格', () => {
  it('流式中:动作那张在场但 inert(这一刻「重试」还不是它的动作)', () => {
    render(<MessageChrome streaming actions={<div data-testid="a" />} />)
    expect(screen.getByTestId('chat-chrome').getAttribute('data-face')).toBe('none')
    expect(screen.getByTestId('a').closest('[inert]')).toBeTruthy()
  })

  it('收尾后:动作在前', () => {
    render(<MessageChrome streaming={false} actions={<div data-testid="a" />} />)
    expect(screen.getByTestId('chat-chrome').getAttribute('data-face')).toBe('actions')
    expect(screen.getByTestId('a').closest('[inert]')).toBeNull()
  })

  it('一张脸都没有就整件不画 —— 不留一个空盒子占位', () => {
    const { container } = render(<MessageChrome streaming={false} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('样式表:同格同高是一格 grid,不是条件渲染', () => {
  it('.chrome 是 grid,.face 全落在同一格', () => {
    expect(css).toMatch(/\.chrome\s*\{[^}]*display:\s*grid/)
    expect(css).toMatch(/\.face\s*\{[^}]*grid-area:\s*1\s*\/\s*1/)
  })

  it('暗的那张只降透明度,**不**从布局里摘掉', () => {
    const rule = /\.face:not\(\[data-on\]\)\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toMatch(/opacity:\s*0/)
    expect(rule).not.toMatch(/display\s*:/)
    expect(rule).not.toMatch(/visibility\s*:/)
  })

  it('换脸走 --dur-flash(§2 规矩 ⑤ 的「交叉淡入」)', () => {
    expect(css).toMatch(/\.face\s*\{[^}]*transition:\s*opacity var\(--dur-flash\)/)
  })
})
