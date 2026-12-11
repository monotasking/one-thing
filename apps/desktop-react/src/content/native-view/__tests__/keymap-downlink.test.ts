import { describe, expect, it } from 'vitest'
import { NATIVE_VIEW_HOST_SCOPES, boundChordsFor, chordOfCombo } from '../keymap-downlink'
import { chordOf } from '../../../../electron/browser/keymap-bridge'
import { KEYMAP_COMMANDS, effectiveCombos } from '../../../keymap/transitions'
import { focusScopeAnswersOf } from '../../../focus/scopes'
import { TERMINAL_SUMMON_COMBOS, comboForPlatform } from '../../../keymap/commands'
import { platformOf } from '../../../keymap/platform'
import type { Combo, KeymapPlatform } from '../../../keymap/types'


describe('一条绑定 → 一个串', () => {
  it('主修饰键按平台落地:mac 写 cmd,其余写 ctrl', () => {
    expect(chordOfCombo({ meta: true, key: 'l' }, 'mac')).toBe('cmd+l')
    expect(chordOfCombo({ meta: true, key: 'l' }, 'other')).toBe('ctrl+l')
    expect(chordOfCombo({ ctrl: true, key: '`' }, 'mac')).toBe('cmd+`')
    expect(chordOfCombo({ ctrl: true, key: '`' }, 'other')).toBe('ctrl+`')
  })

  it('`offHand`(另一枚)按平台落地:mac 写 ctrl,其余写 cmd', () => {
    expect(chordOfCombo({ offHand: true, key: 'tab' }, 'mac')).toBe('ctrl+tab')
    expect(chordOfCombo({ offHand: true, key: 'tab' }, 'other')).toBe('cmd+tab')
    expect(chordOfCombo({ offHand: true, shift: true, key: 'tab' }, 'mac')).toBe('ctrl+shift+tab')
    expect(chordOfCombo({ offHand: true, key: '`' }, 'mac')).toBe('ctrl+`')
  })

  it('两端对同一次真按键算出同一个串(offHand 那一族)', () => {
    const cases: Array<{
      combo: Combo
      platform: KeymapPlatform
      pressed: Parameters<typeof chordOf>[0]
    }> = [
      { combo: { offHand: true, key: 'tab' }, platform: 'mac', pressed: { key: 'Tab', control: true } },
      {
        combo: { offHand: true, shift: true, key: 'tab' },
        platform: 'mac',
        pressed: { key: 'Tab', control: true, shift: true },
      },
      { combo: { offHand: true, key: '`' }, platform: 'mac', pressed: { key: '`', control: true } },
      { combo: { offHand: true, key: 'tab' }, platform: 'other', pressed: { key: 'Tab', meta: true } },
      { combo: { meta: true, shift: true, key: ']' }, platform: 'mac', pressed: { key: ']', meta: true, shift: true } },
      { combo: { meta: true, key: 't' }, platform: 'other', pressed: { key: 'T', control: true } },
    ]
    for (const row of cases) {
      expect(chordOfCombo(row.combo, row.platform)).toBe(chordOf(row.pressed))
    }
  })

  it('修饰键次序固定,主键小写', () => {
    expect(chordOfCombo({ meta: true, alt: true, shift: true, key: 'ArrowLeft' }, 'mac')).toBe(
      'cmd+alt+shift+arrowleft',
    )
    expect(chordOfCombo({ key: 'F5' }, 'mac')).toBe('f5')
  })
})

describe('整表', () => {
  it('全局命令 ∪ 那几个作用域的局部键,去重且排序', () => {
    const chords = boundChordsFor(['browser'], { overrides: {} }, 'mac')
    expect(chords).toContain('cmd+l')
    expect(chords).toContain('cmd+shift+f')
    expect(chords).toContain('cmd+e')
    expect(chords).not.toContain('cmd+p')
    expect(new Set(chords).size).toBe(chords.length)
    expect([...chords].sort()).toEqual(chords)
  })

  it('改绑跟着走 —— 表是从 `overrides` 现算的,不是一份快照', () => {
    const before = boundChordsFor([], { overrides: {} }, 'mac')
    const after = boundChordsFor([], { overrides: { 'toggle:search': [{ meta: true, key: 'k' }] } }, 'mac')
    expect(before).toContain('cmd+shift+f')
    expect(after).not.toContain('cmd+shift+f')
    expect(after).toContain('cmd+k')
  })

  it('解绑(`null`)的命令不进表 —— 那个组合该归页面', () => {
    const chords = boundChordsFor([], { overrides: { 'toggle:search': null } }, 'mac')
    expect(chords).not.toContain('cmd+shift+f')
  })

  it('表里每一条都真的对应一条**有绑定的应用级**命令(不多不少)', () => {
    const chords = new Set(boundChordsFor([], { overrides: {} }, 'mac'))
    const bound = KEYMAP_COMMANDS.filter(
      (c) => c.app && effectiveCombos({ overrides: {} }, c.id).length > 0,
    )
    for (const command of bound) {
      for (const combo of effectiveCombos({ overrides: {} }, command.id)) {
        expect(chords.has(chordOfCombo(combo, 'mac')), command.id).toBe(true)
      }
    }
    expect(chords.has('cmd+s')).toBe(false)
    expect(chords.has('cmd+i')).toBe(false)
  })

  const K2_BROWSER_CHORDS_MAC = [
    'cmd+,',
    'cmd+1',
    'cmd+2',
    'cmd+3',
    'cmd+4',
    'cmd+5',
    'cmd+6',
    'cmd+7',
    'cmd+8',
    'cmd+9',
    'cmd+alt+arrowdown',
    'cmd+alt+arrowleft',
    'cmd+alt+arrowright',
    'cmd+alt+shift+arrowleft',
    'cmd+alt+shift+arrowright',
    'cmd+e',
    'cmd+f',
    'cmd+l',
    'cmd+n',
    'cmd+shift+[',
    'cmd+shift+]',
    'cmd+shift+enter',
    'cmd+shift+f',
    'cmd+shift+t',
    'cmd+shift+w',
    'cmd+t',
    'cmd+w',
    'ctrl+shift+tab',
    'ctrl+tab',
    'cmd+[',
    'cmd+]',
    'cmd+=',
    'cmd+-',
    'cmd+0',
    'cmd+r',
    'cmd+shift++',
  ]

  const summonChordOn = (lane: KeymapPlatform) =>
    chordOfCombo(comboForPlatform(TERMINAL_SUMMON_COMBOS, platformOf(navigator.userAgent)), lane)

  it('推下去的键集逐字就是这三十七条(mac 档)', () => {
    const expected = [...K2_BROWSER_CHORDS_MAC, summonChordOn('mac')].sort()
    expect(boundChordsFor(['browser', ...NATIVE_VIEW_HOST_SCOPES], { overrides: {} }, 'mac')).toEqual(expected)
    expect(expected).toHaveLength(37)
  })

  it('Win / Linux 档:主修饰那一族换写法,`offHand` 那三条反着走', () => {
    const other = boundChordsFor(['browser', ...NATIVE_VIEW_HOST_SCOPES], { overrides: {} }, 'other')
    expect(other).toHaveLength(K2_BROWSER_CHORDS_MAC.length + 1)
    for (const chord of K2_BROWSER_CHORDS_MAC.filter((c) => c.startsWith('cmd+'))) {
      expect(other).toContain(chord.replace(/^cmd\+/, 'ctrl+'))
    }
    expect(other).toContain('cmd+tab')
    expect(other).toContain('cmd+shift+tab')
    expect(other).not.toContain('ctrl+tab')
    expect(other).toContain(summonChordOn('other'))
  })

  it('只报 `browser` 一格时,叶那一族一条都不在表里(所以宿主那一格必须补)', () => {
    const withoutLeaf = boundChordsFor(['browser'], { overrides: {} }, 'mac')
    expect(withoutLeaf).not.toContain('cmd+t')
    expect(withoutLeaf).not.toContain('cmd+w')
    expect(withoutLeaf).not.toContain('ctrl+tab')
    expect(NATIVE_VIEW_HOST_SCOPES).toEqual(['leaf'])
  })

  it('这八条进表是因为 `browser` **答得出**它们,不是因为它叫 browser', () => {
    expect(focusScopeAnswersOf('browser').map((a) => a.command)).toEqual([
      'browser.address',
      'view.find',
      'view.reload',
      'nav.back',
      'nav.forward',
      'view.zoomIn',
      'view.zoomOut',
      'view.zoomReset',
    ])
    const without = boundChordsFor([], { overrides: {} }, 'mac')
    expect(without).not.toContain('cmd+l')
    expect(without).not.toContain('cmd+f')
    for (const chord of ['cmd+r', 'cmd+[', 'cmd+]', 'cmd+=', 'cmd+-', 'cmd+0', 'cmd+shift++']) {
      expect(without, chord).not.toContain(chord)
    }
  })
})

describe('键位下沉:表跟着**键位组**走(K5)', () => {
  it('换到 VS Code 组:⌘⇧P 进表、出厂那个 ⌘⇧W 出表', () => {
    const factory = boundChordsFor([], { overrides: {} }, 'mac')
    expect(factory).toContain('cmd+shift+w')
    expect(factory).not.toContain('cmd+shift+p')
    const vscode = boundChordsFor([], { overrides: {}, profileId: 'vscode' }, 'mac')
    expect(vscode).toContain('cmd+shift+p')
    expect(vscode).not.toContain('cmd+shift+w')
  })

  it('用户逐格覆盖仍然赢组(三层的最上面那一层照样下沉)', () => {
    const mine = boundChordsFor(
      [],
      { overrides: { 'workspace.palette': [{ meta: true, alt: true, key: 'y' }] }, profileId: 'vscode' },
      'mac',
    )
    expect(mine).toContain('cmd+alt+y')
    expect(mine).not.toContain('cmd+shift+p')
  })
})
