import { describe, expect, it } from 'vitest'
import { branchNameProblem } from '../git-branch-name'
import { refsOf } from './git-fixture'

describe('branchNameProblem', () => {
  it.each(['a b', 'a..b', 'a~1', 'a^', 'a:b', '-a', '/a', 'a/', 'a//b', '.a', 'a/.b', 'a.lock', 'a.', '@', 'a@{b', 'a[1', 'a\\b', 'a?', 'a*'])('不合法:%s', (name) => {
    expect(branchNameProblem(name, refsOf())).toBe('invalid')
  })

  it.each(['fix', 'feature/a-b', '修正/登录', 'v1.2', 'a@b'])('合法:%s', (name) => {
    expect(branchNameProblem(name, refsOf())).toBeNull()
  })

  it('本地已经有的不让重名', () => {
    expect(branchNameProblem('feature/graph', refsOf())).toBe('taken')
  })
})
