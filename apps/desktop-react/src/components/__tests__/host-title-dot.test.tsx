import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { HostTitle } from '../HostTitle'
import hostTitleCss from '../HostTitle.module.css'
import statusDotCss from '../../ui/StatusDot.module.css'
import { useLiveTitleStore } from '../../stage/live-title'

beforeEach(() => {
  useLiveTitleStore.setState({ titles: {} })
})

function publish(dirty: boolean) {
  useLiveTitleStore.getState().setLiveTitle('viewer', { text: 'engine.ts', dirty })
}

describe('HostTitle:未保存丸由 ui/StatusDot 画', () => {
  it('没有未保存改动时那颗丸整个不渲染', () => {
    publish(false)
    render(<HostTitle id="viewer" fallback="查看器" />)
    expect(screen.queryByTestId('host-title-dirty')).toBeNull()
  })

  it('有未保存改动时画的是 StatusDot 的 warn × sm 档', () => {
    publish(true)
    render(<HostTitle id="viewer" fallback="查看器" />)
    const dot = screen.getByTestId('host-title-dirty')
    expect(dot.classList.contains(statusDotCss.dot)).toBe(true)
    expect(dot.classList.contains(statusDotCss.warn)).toBe(true)
    expect(dot.classList.contains(statusDotCss.sm)).toBe(true)
    expect(dot.getAttribute('aria-hidden')).toBe('true')
    expect(dot.getAttribute('aria-label')).toBeNull()
    expect((dot.parentElement as HTMLElement).classList.contains(hostTitleCss.dirtySlot)).toBe(true)
  })

  it('本地只剩「落位」两格,丸自己的几何与底色已经删干净', () => {
    const css = readFileSync(path.resolve(__dirname, '../HostTitle.module.css'), 'utf-8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    expect(css).not.toContain('--files-open-dot')
    expect(css).not.toContain('--warn')
    expect(css).not.toContain('border-radius')
    expect(css).not.toContain('.dot ')
    expect(css).toContain('.dirtySlot')
    expect(css).toContain('margin-left')
    expect(css).toContain('vertical-align')
    expect(hostTitleCss.dirtySlot).toBeTruthy()
  })
})
