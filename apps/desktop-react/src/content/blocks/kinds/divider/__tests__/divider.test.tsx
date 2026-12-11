import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { BlockView } from '../../../BlockView'
import type { BlockCtx } from '../../../registry'


const rulesOf = (file: string): string =>
  readFileSync(path.resolve(__dirname, file), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')

const css = rulesOf('../Divider.module.css')

const ctx = { messageId: 'm', live: false } as unknown as BlockCtx

describe('分隔线块', () => {
  it('分隔线画成一个 <hr>,上下的间距由排版引擎按标签给', () => {
    const { container } = render(<BlockView block={{ kind: 'divider' }} ctx={ctx} />)
    const hr = container.querySelector('hr')
    expect(hr).not.toBeNull()
    expect(hr?.hasAttribute('data-slot')).toBe(false)
  })

  it('UA 的 margin-inline 已清 —— 否则 flex 列里这条线宽 0(08-31 真机报障)', () => {
    expect(css).toMatch(/margin-inline:\s*0/)
  })

  it('线是发丝一条:--bw-1 × --line-1,零字面色值零字面几何', () => {
    expect(css).toMatch(/border-block-start:\s*var\(--bw-1\)\s+solid\s+var\(--line-1\)/)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/\b\d+(?:\.\d+)?px\b/)
  })

  it('上下留白不在块里 —— 节奏归邻接表(同特异性两条规则抢一个值只会看打包顺序)', () => {
    expect(css).not.toMatch(/margin-block/)
  })
})
