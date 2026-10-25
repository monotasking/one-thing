import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import type { CredentialsContract } from '@onething/contract/credentials'
import { describe, expect, it } from 'vitest'
import type { NextStreamFeed } from './environment-next'
import { credentialsStatusPayloadOf, exportFileNameOf, NextCredentialsPort } from './credentials-next'
import { normalizeNewSessionModels } from './model-defaults-next'
import type { NextSignalListener } from './next-stream'

/** 横幅与「工作区」页的导出导入接新后端(S4-c):新契约的状态摆成旧端口那一份形状,只认当前工作区。 */

describe('credentialsStatusPayloadOf', () => {
  it('absent 读作 ready;锁着时只交旧端口认得的原因码,别的不猜', () => {
    expect(credentialsStatusPayloadOf({ keyring: 'file', state: 'absent' })).toEqual({ tier: 'file', state: 'ready', encryption: 'master-key' })
    expect(credentialsStatusPayloadOf({ keyring: 'keychain', state: 'locked', reason: 'key-missing' })).toEqual({ tier: 'keychain', state: 'locked', reason: 'key-missing', encryption: 'master-key' })
    expect(credentialsStatusPayloadOf({ keyring: 'file', state: 'locked', reason: 'key-mismatch' })).toEqual({ tier: 'file', state: 'locked', encryption: 'master-key' })
    expect(credentialsStatusPayloadOf({ keyring: 'none', state: 'ready' })).toEqual({ tier: 'none', state: 'ready', encryption: 'none' })
  })

  it('导出文件名带工作区与日期', () => {
    expect(exportFileNameOf('work', new Date(2026, 9, 5))).toBe('onething-credentials-work-20261005.json')
  })
})

function portWith(api: Partial<Record<'status' | 'export' | 'import', (input: Record<string, unknown>) => unknown>>, spaceId = 'default') {
  const signals = new Map<string, NextSignalListener>()
  const calls: Array<[string, unknown]> = []
  const client = {
    queries: { status: async (input: Record<string, unknown>) => { calls.push(['status', input]); return api.status?.(input) } },
    commands: {
      export: async (input: Record<string, unknown>) => { calls.push(['export', input]); return api.export?.(input) },
      import: async (input: Record<string, unknown>) => { calls.push(['import', input]); return api.import?.(input) },
    },
  } as unknown as ContractClient<CredentialsContract>
  const feed: NextStreamFeed = {
    onRecord: () => () => undefined,
    onSignal: (name, listener) => {
      signals.set(name, listener)
      return () => signals.delete(name)
    },
    onReady: () => () => undefined,
  }
  const port = new NextCredentialsPort({
    api: async () => client, stream: () => feed, ready: async () => undefined, spaceId: () => spaceId, onSpaceChange: () => () => undefined, now: () => new Date(2026, 9, 25),
  })
  return { port, signals, calls }
}

describe('NextCredentialsPort', () => {
  it('状态、导出、导入都带当前工作区;口令不对换成旧端口的码;导出不带订阅登录', async () => {
    const { port, calls } = portWith({
      status: () => ({ keyring: 'file', state: 'ready' }),
      export: () => ({ bundle: 'sealed' }),
      import: (input) => {
        if (input.passphrase !== 'right') throw new ContractError('CREDENTIALS_BAD_PASSPHRASE', '口令不对')
        return { imported: 2 }
      },
    }, 'work')
    expect(port.exportOmitsLogins).toBe(true)
    expect(await port.status()).toEqual({ success: true, status: { tier: 'file', state: 'ready', encryption: 'master-key' } })
    expect(await port.exportCredentials('p')).toEqual({ success: true, data: 'sealed', fileName: 'onething-credentials-work-20261025.json' })
    expect(await port.importCredentials('wrong', 'sealed')).toMatchObject({ success: false, code: 'WRONG_PASSPHRASE' })
    expect(await port.importCredentials('right', 'sealed')).toEqual({ success: true, imported: 2 })
    expect(calls.map(([name, input]) => [name, (input as { spaceId?: string }).spaceId])).toEqual([['status', 'work'], ['export', 'work'], ['import', 'work'], ['import', 'work']])
  })

  it('推送只收当前工作区的:锁上 → 再问一次状态交出去;解开 → 交 ready', async () => {
    let state: 'locked' | 'ready' = 'locked'
    const { port, signals } = portWith({ status: () => ({ keyring: 'file', state, ...(state === 'locked' ? { reason: 'key-missing' } : {}) }) })
    const seen: unknown[] = []
    port.onLockPush((status) => seen.push(status))
    signals.get('credentials.locked')?.({ reason: 'key-missing', spaceId: 'elsewhere' })
    signals.get('credentials.locked')?.({ reason: 'key-missing', spaceId: 'default' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(seen).toEqual([{ tier: 'file', state: 'locked', reason: 'key-missing', encryption: 'master-key' }])
    state = 'ready'
    signals.get('credentials.unlocked')?.({ spaceId: 'default' })
    expect(seen.at(-1)).toEqual({ tier: 'file', state: 'ready', encryption: 'master-key' })
  })
})

describe('normalizeNewSessionModels', () => {
  it('存档是不可信输入:只认「工作区 → { providerId, modelId }」都是非空字符串的格', () => {
    expect(normalizeNewSessionModels({ default: { providerId: 'a', modelId: 'b' }, bad: { providerId: '', modelId: 'b' }, worse: 'x', '': { providerId: 'a', modelId: 'b' } }))
      .toEqual({ default: { providerId: 'a', modelId: 'b' } })
    expect(normalizeNewSessionModels(null)).toEqual({})
  })
})
