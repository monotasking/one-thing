import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ComposerCompanion } from '../ComposerCompanion'

describe('空舞台那只角色', () => {
  it('对读屏隐藏,且带得出「头」那一组(动效档 none 的落点)', () => {
    render(<ComposerCompanion />)
    const layer = screen.getByTestId('composer-companion')
    expect(layer.getAttribute('aria-hidden')).toBe('true')
    expect(layer.querySelector('[data-companion-head]')).toBeTruthy()
    expect(layer.querySelectorAll('circle')).toHaveLength(2)
    expect(layer.querySelector('[data-companion-head]')!.querySelectorAll('circle')).toHaveLength(0)
  })
})
