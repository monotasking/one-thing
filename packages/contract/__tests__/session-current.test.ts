import { describe, expect, it } from 'vitest'
import { foldAll } from '../session-fold.js'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '../session-records.js'

interface Loose {
  readonly type: string
  readonly data: unknown
}

const sealed = (...records: readonly Loose[]): SealedSessionRecord[] =>
  records.map((record, index) => ({ ...record, seq: index + 1, time: 1000 + index }) as SealedSessionRecord)
const said = (id: string, branchId: string, source = 'user') => ({ type: 'message/user', data: { id, branchId, content: id, attachments: [], source } })
const branched = (branchId: string, extra: Readonly<Record<string, unknown>> = {}) => ({ type: 'branch/created', data: { branchId, parentBranchId: ROOT_BRANCH_ID, fromMessageId: 'u1', ...extra } })
const restored = (branchId: string) => ({ type: 'branch/restored', data: { branchId } })
const currentOf = (...records: readonly Loose[]): string => foldAll('s', sealed(...records)).currentBranchId

describe('当前对话', () => {
  it('没开过分支的会话就是最早那一条', () => {
    expect(currentOf(said('u1', 'main'))).toBe('main')
  })

  it('开分支时记了 current 的立刻成为当前对话,记了 false 的不动它', () => {
    expect(currentOf(said('u1', 'main'), branched('b1', { current: true }))).toBe('b1')
    expect(currentOf(said('u1', 'main'), branched('b1', { current: false }))).toBe('main')
    expect(currentOf(said('u1', 'main'), branched('b1', { current: true }), branched('b2', { current: false }))).toBe('b1')
  })

  it('恢复哪一版,当前对话就是哪一版;别的会话来的消息与别的轮不改它', () => {
    expect(currentOf(said('u1', 'main'), branched('b1', { current: true }), restored('main'))).toBe('main')
    expect(currentOf(said('u1', 'main'), branched('b1', { current: true }), said('r', 'main', 'session:t1'))).toBe('b1')
  })

  it('旁支(开的时候没成为当前)标着 aside,被恢复之后不再是旁支', () => {
    const aside = foldAll('s', sealed(said('u1', 'main'), branched('b1', { current: false }), branched('b2', { current: true })))
    expect(aside.branches.b1.aside).toBe(true)
    expect(aside.branches.b2.aside).toBeUndefined()
    expect(aside.branches.main.aside).toBeUndefined()
    expect(foldAll('s', sealed(said('u1', 'main'), branched('b1', { current: false }), restored('b1'))).branches.b1.aside).toBeUndefined()
  })
})

describe('老账本(开分支的记录里没有 current)', () => {
  it('重试与编辑开的分支没有标题:算成当前对话', () => {
    expect(currentOf(said('u1', 'main'), branched('b1'))).toBe('b1')
    expect(currentOf(said('u1', 'main'), branched('b1'), said('t', 'main', 'ext:timer'), said('r', 'main', 'session:t1'))).toBe('b1')
  })

  it('用户切回去说过话的,跟着用户最后说话的那一条', () => {
    expect(currentOf(said('u1', 'main'), branched('b1'), said('u2', 'main'))).toBe('main')
    expect(currentOf(said('u1', 'main'), branched('b1'), said('u2', 'main'), said('u3', 'b1'))).toBe('b1')
  })

  it('对比模型开的分支带标题:不动当前对话,用户到那上面说过话才算', () => {
    const compared = [said('u1', 'main'), branched('b1', { title: 'fake/a' }), branched('b2', { title: 'fake/b' }), said('j', 'b2', 'job:1')]
    expect(currentOf(...compared)).toBe('main')
    expect(currentOf(...compared, said('u2', 'b1'))).toBe('b1')
    expect(currentOf(...compared, said('u2', 'b1'), said('u3', 'main'))).toBe('main')
  })
})
