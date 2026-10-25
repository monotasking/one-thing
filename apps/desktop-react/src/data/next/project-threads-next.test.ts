import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { ThreadsContract } from '@onething/contract/threads'
import { describe, expect, it, vi } from 'vitest'
import { NextProjectThreads } from './project-threads-next'

/**
 * 项目线程的写路(10-25 方案一抽屉里「标为完成」「重新打开」):一条 `threads.setStatus`,成功答 `{ ok: true }`,
 * 失败不抛、交回后端的错误码与原话(连不上之类没有码的是 `null`)。
 */

function clientWith(setStatus: (input: unknown) => Promise<unknown>) {
  return async () => ({ commands: { setStatus }, queries: {} }) as unknown as ContractClient<ThreadsContract>
}

describe('NextProjectThreads.setStatus', () => {
  it('照原样发一条 threads.setStatus,成功答 ok', async () => {
    const setStatus = vi.fn(async () => ({ thread: {} }))
    const threads = new NextProjectThreads({ threads: clientWith(setStatus) })
    await expect(threads.setStatus('t3', 'completed')).resolves.toEqual({ ok: true })
    expect(setStatus).toHaveBeenCalledWith({ threadId: 't3', state: 'completed' })
    await threads.setStatus('t3', 'reopened')
    expect(setStatus).toHaveBeenLastCalledWith({ threadId: 't3', state: 'reopened' })
  })

  it('后端拒了:交回错误码与原话;别的失败码是 null', async () => {
    const refused = new NextProjectThreads({
      threads: clientWith(async () => {
        throw new ContractError('THREAD_NOT_FOUND', '没有这个线程')
      }),
    })
    await expect(refused.setStatus('t9', 'completed')).resolves.toEqual({ ok: false, code: 'THREAD_NOT_FOUND', message: '没有这个线程' })
    const offline = new NextProjectThreads({
      threads: clientWith(async () => {
        throw new Error('fetch failed')
      }),
    })
    await expect(offline.setStatus('t9', 'completed')).resolves.toEqual({ ok: false, code: null, message: 'fetch failed' })
  })
})
