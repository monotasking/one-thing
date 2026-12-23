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

  it('出错、停下、办完都不动,三张脸各不一样', () => {
    const faces = (['fail', 'rest', 'done'] as const).map((mood) => {
      const { container } = render(<Buddy mood={mood} />)
      const before = faceOf(container)
      advance(500)
      expect(faceOf(container)).toBe(before)
      return before
    })
    expect(new Set(faces).size).toBe(3)
  })

  it('神态换了,接着按新的动', () => {
    const { container, rerender } = render(<Buddy mood="done" />)
    rerender(<Buddy mood="work" />)
    const before = faceOf(container)
    advance(300)
    expect(faceOf(container)).not.toBe(before)
  })
})

describe('buddyPose', () => {
  it('干活时眼睛在下半边,等待时在上半边', () => {
    for (let at = 0; at < 10; at += 0.1) {
      expect(buddyPose(at, 'work').eyeY).toBeGreaterThan(33)
      expect(buddyPose(at, 'look').eyeY).toBeLessThan(33)
    }
  })

  it('叫你时跳两下就歇,别的神态脚不离地', () => {
    const lifts = Array.from({ length: 280 }, (_, index) => buddyPose(index / 100, 'call').lift)
    expect(Math.max(...lifts)).toBeGreaterThan(5)
    expect(Math.max(...lifts.slice(75))).toBe(0)
    expect(buddyPose(0.18, 'work').lift).toBe(0)
  })

  it('眼睛高度始终为正,眨眼不会翻过去', () => {
    for (let at = 0; at < 20; at += 0.01) {
      expect(buddyPose(at, 'call').eyeHeight).toBeGreaterThan(0)
      expect(buddyPose(at, 'look').eyeHeight).toBeGreaterThan(0)
      expect(buddyPose(at, 'work').eyeHeight).toBeGreaterThan(0)
    }
  })
})
