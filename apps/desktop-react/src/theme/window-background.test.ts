import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commitThemeColors, resetThemeSourceForTest } from './theme-source'
import { opaqueHexOf, startWindowBackground } from './window-background'

describe('opaqueHexOf', () => {
  it.each([
    ['rgb(250, 250, 248)', '#fafaf8'],
    ['rgba(40, 42, 54, 1)', '#282a36'],
    ['color(srgb 1 0.5 0)', '#ff8000'],
    ['rgba(0, 0, 0, 0)', undefined],
    ['color(srgb 1 1 1 / 0.5)', undefined],
    ['color(display-p3 1 1 1)', undefined],
    ['oklch(0.5 0.1 20)', undefined],
    ['', undefined],
  ])('%s → %s', (computed, expected) => {
    expect(opaqueHexOf(computed)).toBe(expected)
  })
})

describe('窗口底色跟着页面', () => {
  const host = window as unknown as { onethingHost?: unknown }
  let sent: unknown[]
  let stop: () => void

  beforeEach(() => {
    sent = []
    host.onethingHost = { clientAction: async (action: unknown) => { sent.push(action); return { ok: true } } }
    document.body.style.backgroundColor = 'rgb(250, 250, 248)'
    stop = startWindowBackground()
  })
  afterEach(() => {
    stop()
    delete host.onethingHost
    document.body.style.backgroundColor = ''
    resetThemeSourceForTest()
  })

  it('一开始报一次,换主题后报新的', () => {
    document.body.style.backgroundColor = 'rgb(40, 42, 54)'
    commitThemeColors({ themeId: 'dracula', mode: 'dark' }, { '--x': '#282a36' })
    expect(sent).toEqual([
      { kind: 'setWindowBackground', color: '#fafaf8' },
      { kind: 'setWindowBackground', color: '#282a36' },
    ])
  })

  it('浏览器壳没有这条口时什么都不做', () => {
    delete host.onethingHost
    sent = []
    expect(() => commitThemeColors({ themeId: 'dracula', mode: 'dark' }, { '--x': '#282a36' })).not.toThrow()
    expect(sent).toEqual([])
  })
})
