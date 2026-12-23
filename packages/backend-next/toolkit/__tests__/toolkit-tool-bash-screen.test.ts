import { describe, expect, it } from 'vitest'
import { CallScreen } from '../toolkit-call-screen.js'
import { BashScreen, SCREEN_COLUMNS } from '../tools/toolkit-tool-bash-screen.js'

async function shown(data: string): Promise<string> {
  const screen = new BashScreen()
  screen.write(data)
  return (await screen.finish()).text
}

async function logged(data: string): Promise<string> {
  const screen = new CallScreen()
  screen.write(data, () => {})
  return await screen.restText()
}

const LAST = SCREEN_COLUMNS - 1

describe('折行拼回一行:一个字不多、一个字不少', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['中文正好卡在行尾那一格', `${'a'.repeat(LAST)}中文`],
    ['中文刚好放得下', `${'a'.repeat(LAST - 1)}中文`],
    ['表情卡在行尾那一格', `${'a'.repeat(LAST)}😀b`],
    ['整段中文折好几行,每行都差一格', `a${'字'.repeat(SCREEN_COLUMNS * 2)}`],
    ['行尾本来就有空格,后面是中文', `${'a'.repeat(LAST)} 中文`],
    ['行尾本来就有空格,空格之后中文又卡住', `${'a'.repeat(LAST - 1)} 中文`],
    ['行尾本来就有空格,后面是英文', `${'a'.repeat(LAST)} b`],
  ]
  for (const [name, line] of cases) {
    it(name, async () => {
      expect(await shown(`${line}\r\n`)).toBe(line)
      expect(await logged(`${line}\r\n`)).toBe(`${line}\n`)
    })
  }
})
