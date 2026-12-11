import { describe, expect, it } from 'vitest'
import {
  TERMINAL_CLAIMS,
  TERMINAL_COURTESY_LETTERS,
  appAlreadyTookKey,
  terminalClaims,
} from '../key-courtesy'
import { FOCUS_SCOPES } from '../../../focus/scopes'
import {
  KEYMAP_COMMANDS,
  effectiveCombos,
  matchCombo,
  platformOf,
  sameCombo,
} from '../../../keymap/transitions'
import {
  TERMINAL_SUMMON_COMBOS,
  comboForPlatform,
  scopesAnswering,
} from '../../../keymap/commands'
import { en } from '../../../i18n/en'
import { zh } from '../../../i18n/zh'


function factoryPlainLetterCommands(): string[] {
  const out: string[] = []
  for (const command of KEYMAP_COMMANDS) {
    const takesItAway = command.app || scopesAnswering(command.id).includes('leaf')
    if (!takesItAway) continue
    for (const combo of effectiveCombos({ overrides: {} }, command.id)) {
      if (combo.alt || combo.shift) continue
      if (!(combo.meta || combo.ctrl)) continue
      if (!/^[a-z]$/.test(combo.key)) continue
      out.push(combo.key)
    }
  }
  return out
}

describe('表是算出来的,不是抄出来的', () => {
  it('认领的字母 = 出厂表里被「主修饰键 + 单字母」占着的那几个,一个不多一个不少', () => {
    expect([...TERMINAL_COURTESY_LETTERS].sort()).toEqual(factoryPlainLetterCommands().sort())
  })

  it('三条例外(Ctrl+Tab 族 / Ctrl+` / Ctrl+,)结构上就进不来:这张表只收单个字母', () => {
    for (const letter of TERMINAL_COURTESY_LETTERS) expect(letter).toMatch(/^[a-z]$/)
    expect(effectiveCombos({ overrides: {} }, 'toggle:terminal')).toEqual([
      comboForPlatform(TERMINAL_SUMMON_COMBOS, platformOf(navigator.userAgent)),
    ])
    expect(TERMINAL_COURTESY_LETTERS).not.toContain('`')
  })

  it('mac:空表,因为 Ctrl 那一枚根本命中不了任何绑定', () => {
    expect(terminalClaims('mac')).toEqual([])
    const closeCombo = effectiveCombos({ overrides: {} }, 'tab.close')[0]
    expect(closeCombo).toEqual({ meta: true, key: 'w' })
    const ctrlW = { metaKey: false, ctrlKey: true, altKey: false, shiftKey: false, key: 'w' }
    const cmdW = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key: 'w' }
    expect(matchCombo(ctrlW, closeCombo, 'mac')).toBe(false)
    expect(matchCombo(cmdW, closeCombo, 'mac')).toBe(true)
  })

  it('win / linux:那五个在场,而且每一个都与它挡下的那条绑定是同一个组合', () => {
    const claims = terminalClaims('other')
    expect(claims).toEqual(TERMINAL_COURTESY_LETTERS.map((letter) => ({ ctrl: true, key: letter })))
    const closeCombo = effectiveCombos({ overrides: {} }, 'tab.close')[0]
    const ctrlW = claims.find((c) => c.key === 'w')!
    expect(sameCombo(ctrlW, closeCombo)).toBe(true)
    const pressed = { metaKey: false, ctrlKey: true, altKey: false, shiftKey: false, key: 'w' }
    expect(matchCombo(pressed, ctrlW, 'other')).toBe(true)
  })

  it('这台机器上那一份就是按它的平台算出来的(模块加载时量一次)', () => {
    expect(TERMINAL_CLAIMS).toEqual(terminalClaims('other'))
  })
})

describe('认领不是命令', () => {
  it('作用域表上装着它们,而且装在 `claims` 那一格(不是 `answers`)', () => {
    expect(FOCUS_SCOPES.terminal.claims).toEqual([...TERMINAL_CLAIMS])
    expect(FOCUS_SCOPES.terminal.answers?.map((a) => a.command)).toEqual(['view.find'])
  })

  it('「交给终端」那句文案在两本字典里都真有一条(设置页的「谁答」列读它)', () => {
    expect(zh['terminal.keyToPty']).toBeTruthy()
    expect(en['terminal.keyToPty']).toBeTruthy()
  })
})

describe('xterm 侧那唯一一行', () => {
  it('**应用已经拿走的键不再进 PTY**(反证:把这条判据改成恒 false,按 ⌘K 时 PTY 会收到字节)', () => {
    expect(appAlreadyTookKey({ defaultPrevented: true })).toBe(true)
    expect(appAlreadyTookKey({ defaultPrevented: false })).toBe(false)
  })

  it('认领放行的那一下 `defaultPrevented` 是 false,所以它到得了 PTY', () => {
    expect(appAlreadyTookKey({ defaultPrevented: false })).toBe(false)
  })
})
