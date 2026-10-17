import { describe, expect, it } from 'vitest'
import { flagString, flagStrings, parseArgs } from '../src/cli-next-args.js'
import { CliExit } from '../src/cli-next-output.js'

describe('parseArgs', () => {
  it('重复给的 flag 累成数组:--attach a --attach=b --attach c 得到三个,位置参数不受影响', () => {
    const args = parseArgs(['chat', '--attach', 'a.txt', '--attach=b.png', '--coding', '--attach', 'c.md', '看附件'])
    expect(flagStrings(args.flags, 'attach')).toEqual(['a.txt', 'b.png', 'c.md'])
    expect(args.flags.coding).toBe(true)
    expect(args.positional).toEqual(['chat', '看附件'])
  })

  it('flagStrings:只给一次得一项,没给得空;光秃秃的 --attach 是用法错', () => {
    expect(flagStrings(parseArgs(['chat', '--attach', 'a.txt', 'x']).flags, 'attach')).toEqual(['a.txt'])
    expect(flagStrings(parseArgs(['chat', 'x']).flags, 'attach')).toEqual([])
    expect(() => flagStrings(parseArgs(['chat', 'x', '--attach']).flags, 'attach')).toThrow(CliExit)
  })

  it('开关参数不吃值:--coding / --help / --foreground 后面直接跟的是位置参数;带值的参数照旧吃下一个', () => {
    const chat = parseArgs(['chat', '--coding', '修一下登录'])
    expect(chat.flags.coding).toBe(true)
    expect(chat.positional).toEqual(['chat', '修一下登录'])
    const both = parseArgs(['chat', '--coding', '--workdir', 'src', '修一下', '登录'])
    expect(both.flags).toMatchObject({ coding: true, workdir: 'src' })
    expect(both.positional).toEqual(['chat', '修一下', '登录'])
    expect(parseArgs(['--help', 'chat']).positional).toEqual(['chat'])
    expect(parseArgs(['backend', 'start', '--foreground', 'later']).positional).toEqual(['backend', 'start', 'later'])
    expect(flagString(parseArgs(['chat', '--title', '标题', '正文']).flags, 'title')).toBe('标题')
  })

  it('flagString:给一次照旧取值;同一个 flag 给了两次是用法错,不悄悄取后一个', () => {
    expect(flagString(parseArgs(['chat', '--session', 's1', 'x']).flags, 'session')).toBe('s1')
    expect(() => flagString(parseArgs(['chat', '--session', 's1', '--session', 's2', 'x']).flags, 'session')).toThrow(CliExit)
  })
})
