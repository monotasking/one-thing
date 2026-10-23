import { describe, expect, it } from 'vitest'
import { sessionContract } from '@onething/contract/session'
import { spacesContract } from '@onething/contract/spaces'
import { flagValue, parseArgs } from '../src/cli-next-args.js'
import { CliExit } from '../src/cli-next-output.js'
import { inputFromArgs, withSpace } from '../src/cli-next-generated.js'

function inputOf(argv: readonly string[], schema: unknown): unknown {
  const args = parseArgs(argv)
  return withSpace(inputFromArgs(args, args.positional.slice(2)), schema, flagValue(args.flags, 'space'))
}

describe('--space', () => {
  it('入参里有 spaceId 一格的命令与查询(session.create / session.list / spaces.rename)没写就填上 --space 的值;写了的不动;--input 给的 JSON 同样补', () => {
    expect(inputOf(['session', 'create', 'title=甲', '--space', 'work'], sessionContract.commands.create.input)).toEqual({ title: '甲', spaceId: 'work' })
    expect(inputOf(['--space=work', 'session', 'list'], sessionContract.queries.list.input)).toEqual({ spaceId: 'work' })
    expect(inputOf(['spaces', 'rename', 'name=乙', '--space', 'work'], spacesContract.commands.rename.input)).toEqual({ name: '乙', spaceId: 'work' })
    expect(inputOf(['session', 'create', 'spaceId=home', '--space', 'work'], sessionContract.commands.create.input)).toEqual({ spaceId: 'home' })
    expect(inputOf(['session', 'create', '--input', '{"title":"丙"}', '--space', 'work'], sessionContract.commands.create.input)).toEqual({ title: '丙', spaceId: 'work' })
  })

  it('入参里没有 spaceId 一格的(session.send、spaces.list)不填;不给 --space 什么都不填(建会话落缺省空间、列会话列所有空间由后端定)', () => {
    expect(inputOf(['session', 'send', 'sessionId=s1', 'text=hi', '--space', 'work'], sessionContract.commands.send.input)).toEqual({ sessionId: 's1', text: 'hi' })
    expect(inputOf(['spaces', 'list', '--space', 'work'], spacesContract.queries.list.input)).toEqual({})
    expect(inputOf(['session', 'list'], sessionContract.queries.list.input)).toEqual({})
    expect(inputOf(['session', 'create', 'title=丁'], sessionContract.commands.create.input)).toEqual({ title: '丁' })
  })

  it('光秃秃的 --space(后面没有值)是用法错,不悄悄落到缺省空间;给了两次也是', () => {
    expect(() => inputOf(['session', 'create', 'title=戊', '--space'], sessionContract.commands.create.input)).toThrow(CliExit)
    expect(() => inputOf(['session', 'create', '--space', 'a', '--space', 'b'], sessionContract.commands.create.input)).toThrow(CliExit)
  })
})
