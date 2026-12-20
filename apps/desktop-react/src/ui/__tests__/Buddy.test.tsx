import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { Buddy } from '../Buddy'
import { buddyPose } from '../buddy-pose'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
})

afterEach(() => {
  vi.useRealTimers()
  document.documentElement.removeAttribute('data-motion-tier')
})

const faceOf = (container: HTMLElement) => container.querySelector('svg')!.innerHTML

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('Buddy', () => {
  it('对读屏隐藏,动起来只改图形属性', () => {
    const { container } = render(<Buddy />)
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    const before = faceOf(container)
    advance(500)
    expect(faceOf(container)).not.toBe(before)
  })

  it('动效档「无」与 still 都停在原地', () => {
    const still = render(<Buddy still />)
    const before = faceOf(still.container)
    advance(500)
    expect(faceOf(still.container)).toBe(before)
    document.documentElement.setAttribute('data-motion-tier', 'none')
    const none = render(<Buddy />)
    const rest = faceOf(none.container)
    advance(500)
    expect(faceOf(none.container)).toBe(rest)
  })
})

describe('buddyPose', () => {
  it('干活时眼睛在下半边,等待时在上半边', () => {
    for (let at = 0; at < 10; at += 0.1) {
      expect(buddyPose(at, 'work').eyeY).toBeGreaterThan(33)
      expect(buddyPose(at, 'look').eyeY).toBeLessThan(33)
    }
  })

  it('眼睛高度始终为正,眨眼不会翻过去', () => {
    for (let at = 0; at < 20; at += 0.01) {
      expect(buddyPose(at, 'look').eyeHeight).toBeGreaterThan(0)
      expect(buddyPose(at, 'work').eyeHeight).toBeGreaterThan(0)
    }
  })
})
