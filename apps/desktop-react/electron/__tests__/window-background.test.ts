import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createWindowBackgroundMemory, FALLBACK_WINDOW_BACKGROUND } from '../window-background'

describe('窗口底色的记忆', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'window-background-'))
    file = path.join(dir, 'window-background.json')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('没有记录时按系统明暗', () => {
    const memory = createWindowBackgroundMemory(file)
    expect(memory.initial(false)).toBe(FALLBACK_WINDOW_BACKGROUND.light)
    expect(memory.initial(true)).toBe(FALLBACK_WINDOW_BACKGROUND.dark)
  })

  it('记住的颜色盖过系统明暗,重开后仍在', () => {
    const memory = createWindowBackgroundMemory(file)
    memory.remember('#282a36')
    expect(memory.initial(false)).toBe('#282a36')
    expect(createWindowBackgroundMemory(file).initial(false)).toBe('#282a36')
  })

  it('同一个颜色不重写文件', () => {
    const memory = createWindowBackgroundMemory(file)
    memory.remember('#282a36')
    writeFileSync(file, 'untouched')
    memory.remember('#282a36')
    expect(readFileSync(file, 'utf8')).toBe('untouched')
  })

  it.each(['not json', '{}', 'null', '{"color":"red"}', '{"color":7}'])('坏档 %s 当作没有记录', content => {
    writeFileSync(file, content)
    expect(createWindowBackgroundMemory(file).initial(false)).toBe(FALLBACK_WINDOW_BACKGROUND.light)
  })
})
