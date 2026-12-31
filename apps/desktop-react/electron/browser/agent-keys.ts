/**
 * agent 浏览器 `key` 动作的按键组合 → Electron `sendInputEvent` 的键事件。
 *
 * 模型写的是网页那一套名字(Enter、ArrowDown、Control+A、Meta+Enter),Electron 要的是 accelerator 的 keyCode
 * (Return、Down、A)与修饰键数组。零 electron import,单测量得到。
 */

export type KeyModifier = 'shift' | 'control' | 'alt' | 'meta'

export interface KeyChord {
  /** `sendInputEvent` 的 keyCode(keyDown / keyUp 用)。 */
  readonly keyCode: string
  readonly modifiers: KeyModifier[]
  /** 要不要再发一次 `char`(会产生字符的键:回车、Tab、空格、可打印字符,且没按 Control / Meta)。 */
  readonly char: string | null
}

const NAMES: Record<string, string> = {
  enter: 'Return', return: 'Return', numpadenter: 'Return',
  escape: 'Escape', esc: 'Escape',
  tab: 'Tab',
  space: 'Space', spacebar: 'Space',
  backspace: 'Backspace', delete: 'Delete', del: 'Delete',
  arrowup: 'Up', up: 'Up', arrowdown: 'Down', down: 'Down', arrowleft: 'Left', left: 'Left', arrowright: 'Right', right: 'Right',
  pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End',
}

const CHARS: Record<string, string> = { Return: '\r', Tab: '\t', Space: ' ' }

const MODIFIERS: Record<string, KeyModifier> = {
  shift: 'shift',
  control: 'control', ctrl: 'control',
  alt: 'alt', option: 'alt',
  meta: 'meta', cmd: 'meta', command: 'meta',
}

/** 认不出的组合答 `null`(工具会报「不认识这个键」)。 */
export function chordOf(keys: string): KeyChord | null {
  const parts = keys.split('+').map(part => part.trim()).filter(part => part.length > 0)
  if (parts.length === 0) return null
  const last = parts[parts.length - 1] ?? ''
  const modifiers: KeyModifier[] = []
  for (const part of parts.slice(0, -1)) {
    const modifier = MODIFIERS[part.toLowerCase()]
    if (modifier === undefined) return null
    if (!modifiers.includes(modifier)) modifiers.push(modifier)
  }
  const named = NAMES[last.toLowerCase()]
  const fn = /^f([1-9]|1[0-2])$/i.test(last) ? last.toUpperCase() : undefined
  const keyCode = named ?? fn ?? (last.length === 1 ? last.toUpperCase() : undefined)
  if (keyCode === undefined) return null
  const typing = !modifiers.includes('control') && !modifiers.includes('meta')
  const printable = last.length === 1 ? (modifiers.includes('shift') ? last.toUpperCase() : last) : CHARS[keyCode] ?? null
  return { keyCode, modifiers, char: typing ? printable : null }
}

export type KeyEditCommand = 'copy' | 'cut' | 'paste' | 'selectAll' | 'undo' | 'redo'

/**
 * 复制、剪切、粘贴、全选、撤销、重做这几个组合(Control 或 Meta 加 C / X / V / A / Z / Y,⇧ 加 Z = 重做):
 * 答对应的浏览器编辑命令;别的组合答 `null`,照普通按键发。
 */
export function editCommandOf(chord: KeyChord): KeyEditCommand | null {
  const mods = chord.modifiers
  if (!(mods.includes('control') || mods.includes('meta')) || mods.includes('alt')) return null
  const shift = mods.includes('shift')
  switch (chord.keyCode) {
    case 'C': return shift ? null : 'copy'
    case 'X': return shift ? null : 'cut'
    case 'V': return shift ? null : 'paste'
    case 'A': return shift ? null : 'selectAll'
    case 'Z': return shift ? 'redo' : 'undo'
    case 'Y': return shift ? null : 'redo'
    default: return null
  }
}
