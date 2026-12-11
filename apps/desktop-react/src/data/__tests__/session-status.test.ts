import { describe, expect, it } from 'vitest'
import type { SessionStatus } from '@onething/contract/session'
import { presenceOf } from '../session-status'

const status = (over: Partial<SessionStatus> = {}): SessionStatus => ({
  running: false,
  runningBranches: [],
  pendingPermissions: 0,
  lastRunOutcome: null,
  ...over,
})

describe('presenceOf', () => {
  it('在跑 → running', () => {
    expect(presenceOf(status({ running: true, runningBranches: ['main'] }))).toEqual({ kind: 'running' })
  })

  it('有卡在等你 → permission,并带上张数', () => {
    expect(presenceOf(status({ pendingPermissions: 2 }))).toEqual({ kind: 'permission', count: 2 })
  })

  it('同时在跑又有卡在等 → 显示 permission,不是 running', () => {
    expect(presenceOf(status({ running: true, pendingPermissions: 1 }))).toEqual({ kind: 'permission', count: 1 })
  })

  it('上一轮失败 → failed', () => {
    expect(presenceOf(status({ lastRunOutcome: 'failed' }))).toEqual({ kind: 'failed' })
  })

  it('上一轮被中止 → aborted', () => {
    expect(presenceOf(status({ lastRunOutcome: 'aborted' }))).toEqual({ kind: 'aborted' })
  })

  it('上一轮成功 / 从没跑过 → 安静(这两档不上屏)', () => {
    expect(presenceOf(status({ lastRunOutcome: 'completed' }))).toBeNull()
    expect(presenceOf(status())).toBeNull()
  })

  it('没有这份读数(还没问到 / 会话刚删) → 安静', () => {
    expect(presenceOf(undefined)).toBeNull()
    expect(presenceOf(null)).toBeNull()
  })
})
