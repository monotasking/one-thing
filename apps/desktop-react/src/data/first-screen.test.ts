import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FIRST_SCREEN_YIELD_MS,
  markFirstScreenLanded,
  markFirstScreenPending,
  resetFirstScreen,
  whenFirstScreen,
} from './first-screen'

afterEach(() => {
  resetFirstScreen()
  vi.useRealTimers()
})

async function ticks(): Promise<void> {
  for (let index = 0; index < 4; index += 1) await Promise.resolve()
}

describe('first screen yield', () => {
  it('lets everyone through when nobody announced a first screen', async () => {
    const seen: string[] = []
    void whenFirstScreen('nobody-opened-me').then(() => seen.push('panel'))
    await ticks()
    expect(seen).toEqual(['panel'])
  })

  it('holds panel reads between the two edges and releases them on landing', async () => {
    const seen: string[] = []
    markFirstScreenPending('s1')
    void whenFirstScreen('s1').then(() => seen.push('panel'))
    await ticks()
    expect(seen).toEqual([])

    markFirstScreenLanded('s1')
    await ticks()
    expect(seen).toEqual(['panel'])
  })

  it('does not make one session wait on another', async () => {
    const seen: string[] = []
    markFirstScreenPending('s1')
    void whenFirstScreen('s2').then(() => seen.push('other-session'))
    await ticks()
    expect(seen).toEqual(['other-session'])
  })

  it('gives up at the ceiling so a first screen that never lands cannot starve the panels', async () => {
    vi.useFakeTimers()
    const seen: string[] = []
    markFirstScreenPending('stuck')
    void whenFirstScreen('stuck').then(() => seen.push('panel'))
    await vi.advanceTimersByTimeAsync(FIRST_SCREEN_YIELD_MS - 1)
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(2)
    expect(seen).toEqual(['panel'])
  })

  it('costs a pool hit nothing: an already-landed session resolves without a tick', async () => {
    markFirstScreenPending('warm')
    markFirstScreenLanded('warm')
    let resolved = false
    void whenFirstScreen('warm').then(() => { resolved = true })
    await Promise.resolve()
    expect(resolved).toBe(true)
  })

  it('yields again when the same session is cold-opened a second time', async () => {
    markFirstScreenPending('again')
    markFirstScreenLanded('again')
    markFirstScreenPending('again')
    const seen: string[] = []
    void whenFirstScreen('again').then(() => seen.push('panel'))
    await ticks()
    expect(seen).toEqual([])
    markFirstScreenLanded('again')
    await ticks()
    expect(seen).toEqual(['panel'])
  })
})
