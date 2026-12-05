import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ComposerCompanion } from '../ComposerCompanion'

/**
 * 空舞台那只角色:装饰件的两份承诺 ——
 *  ① 对读屏与指针都是「不存在」(aria-hidden + 由 CSS 的 pointer-events 兜住);
 *  ② 头和手是两组:点头只动 `[data-companion-head]`,手不在里面(判据在 CSS)。
 */
describe('空舞台那只角色', () => {
  it('对读屏隐藏,且带得出「头」那一组(动效档 none 的落点)', () => {
    render(<ComposerCompanion />)
    const layer = screen.getByTestId('composer-companion')
    expect(layer.getAttribute('aria-hidden')).toBe('true')
    expect(layer.querySelector('[data-companion-head]')).toBeTruthy()
    // 手与头分家:头那一组里不该出现那两只手(它们是 <circle>)。
    expect(layer.querySelectorAll('circle')).toHaveLength(2)
    expect(layer.querySelector('[data-companion-head]')!.querySelectorAll('circle')).toHaveLength(0)
  })
})
