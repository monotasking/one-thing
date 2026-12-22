import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { SessionContract } from '@onething/contract/session'
import { describe, expect, it, vi } from 'vitest'
import { NextProjectThreads } from './project-threads-next'


function clientWith(exit: (input: unknown) => Promise<unknown>, reopen: (input: unknown) => Promise<unknown> = async () => ({ reopened: true })) {
  return async () => ({ commands: { exit, reopen }, queries: {} }) as unknown as ContractClient<SessionContract>
}

describe('NextProjectThreads.setStatus', () => {
  it('标完成发 session.exit(用户替线程收场,ok 为真);重开发 session.reopen;成功答 ok', async () => {
    const exit = vi.fn(async () => ({ exited: true }))
    const reopen = vi.fn(async () => ({ reopened: true }))
    const threads = new NextProjectThreads({ session: clientWith(exit, reopen) })
    await expect(threads.setStatus('t3', 'completed')).resolves.toEqual({ ok: true })
    expect(exit).toHaveBeenCalledWith({ sessionId: 't3', ok: true })
    await expect(threads.setStatus('t3', 'reopened')).resolves.toEqual({ ok: true })
    expect(reopen).toHaveBeenCalledWith({ sessionId: 't3' })
  })

  it('后端拒了:交回错误码与原话;别的失败码是 null', async () => {
    const refused = new NextProjectThreads({
      session: clientWith(async () => {
        throw new ContractError('NOT_A_THREAD', '这个会话不是线程')
      }),
    })
    await expect(refused.setStatus('t9', 'completed')).resolves.toEqual({ ok: false, code: 'NOT_A_THREAD', message: '这个会话不是线程' })
    const offline = new NextProjectThreads({
      session: clientWith(async () => {
        throw new Error('fetch failed')
      }),
    })
    await expect(offline.setStatus('t9', 'completed')).resolves.toEqual({ ok: false, code: null, message: 'fetch failed' })
  })
})

describe('NextProjectThreads.answer / send', () => {
  function rig(titles: string[]) {
    const respondPermission = vi.fn(async () => ({ answered: true }))
    const send = vi.fn(async () => ({}))
    const pendingPermissions = vi.fn(async () => titles.map((title, index) => ({ requestId: `r${index}`, title })))
    const session = async () => ({ commands: { respondPermission, send }, queries: { pendingPermissions } }) as unknown as ContractClient<SessionContract>
    return { threads: new NextProjectThreads({ session }), respondPermission, send }
  }

  it('答的是屏上写的那一件事', async () => {
    const { threads, respondPermission } = rig(['跑测试', '删除 a.ts'])
    await expect(threads.answer('t1', '删除 a.ts', 'allow')).resolves.toEqual({ ok: true })
    expect(respondPermission).toHaveBeenCalledWith({ sessionId: 't1', requestId: 'r1', decision: 'allow' })
  })

  it('那件事已经换了:一张都不答', async () => {
    const { threads, respondPermission } = rig(['删除 b.ts'])
    await expect(threads.answer('t1', '删除 a.ts', 'allow')).resolves.toMatchObject({ ok: false, code: 'APPROVAL_CHANGED' })
    expect(respondPermission).not.toHaveBeenCalled()
  })

  it('发一句话进线程', async () => {
    const { threads, send } = rig([])
    await expect(threads.send('t1', '接着做')).resolves.toEqual({ ok: true })
    expect(send).toHaveBeenCalledWith({ sessionId: 't1', text: '接着做' })
  })
})
