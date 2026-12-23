import type { ContractClient } from '@onething/client-next/client-next-client'
import type { GitContract } from '@onething/contract/git'
import { describe, expect, it, vi } from 'vitest'
import { t } from '../../i18n'
import { NextGitBackend } from './git-next'

const coded = (code: string, details?: unknown): Error => Object.assign(new Error(code), { code, details })

function backendWith(client: unknown, sessionId: string | undefined = 's1') {
  const signals = new Map<string, (payload: unknown) => void>()
  const readies: ((ready: { first: boolean }) => void)[] = []
  const git = new NextGitBackend({
    git: async () => client as ContractClient<GitContract>,
    sessionFor: async () => sessionId,
    stream: () => ({
      onSignal: (name: string, listener: (payload: unknown) => void) => {
        signals.set(name, listener)
        return () => void signals.delete(name)
      },
      onReady: (listener: (ready: { first: boolean }) => void) => {
        readies.push(listener)
        return () => void readies.splice(readies.indexOf(listener), 1)
      },
    }) as never,
  })
  return { git, signals, readies }
}

const failing = (error: Error) => async () => {
  throw error
}

describe('NextGitBackend', () => {
  it('不是仓库答 null,别的错照抛', async () => {
    expect(await backendWith({ queries: { refs: failing(coded('NOT_A_REPO')) } }).git.refs('/w')).toBeNull()
    await expect(backendWith({ queries: { refs: failing(coded('GIT_UNAVAILABLE')) } }).git.refs('/w')).rejects.toThrow(t('diff.gitUnavailable'))
  })

  it('没有会话用这个目录时说清楚', async () => {
    const { git } = backendWith({}, undefined)
    const bare = new NextGitBackend({ sessionFor: async () => undefined })
    await expect(bare.refs('/w')).rejects.toThrow(t('diff.noSession'))
    expect(git).toBeTruthy()
  })

  it.each([
    [coded('BRANCH_EXISTS', { branch: 'a' }), t('git.nameTaken', { name: 'a' })],
    [coded('BRANCH_IN_USE', { worktree: '/b' }), t('git.branchInUse', { path: '/b' })],
    [coded('LOCAL_CHANGES', { files: ['x.ts', 'y.ts'] }), t('git.localChanges', { files: ['x.ts', 'y.ts'].join(t('git.listJoin')) })],
    [coded('INVALID_BRANCH_NAME'), t('git.nameInvalid')],
    [new Error('原话'), '原话'],
  ])('写操作失败时说人话:%s', async (error, said) => {
    const { git } = backendWith({ commands: { switchBranch: failing(error) } })
    await expect(git.switchBranch('/w', 'refs/heads/a')).rejects.toThrow(said)
  })

  it('仓库变了报那个仓库,重连后报全部', () => {
    const { git, signals, readies } = backendWith({})
    const onStale = vi.fn()
    const stop = git.watch(onStale)
    signals.get('git.changed')?.({ sessionId: 's1', root: '/repo' })
    readies[0]({ first: true })
    readies[0]({ first: false })
    expect(onStale.mock.calls).toEqual([['/repo'], [null]])
    stop()
    expect([signals.size, readies.length]).toEqual([0, 0])
  })
})
