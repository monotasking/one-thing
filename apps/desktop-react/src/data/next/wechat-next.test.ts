import type { ContractClient } from '@onething/client-next/client-next-client'
import type { WechatContract, WechatStatus } from '@onething/contract/wechat'
import { describe, expect, it } from 'vitest'
import { fakeFeed, fakeSettings, tick } from './__fixtures__/settings-fakes'
import { NextWechatBackend } from './wechat-next'

/** 微信详情的新后端那一套(10-26):状态 × 白名单、扫码那张码、登录成了码收起来、写设置那几格。 */

const status = (extra: Partial<WechatStatus> = {}): WechatStatus => ({ enabled: true, loggedIn: false, account: null, polling: false, lastError: null, allowlist: 1, space: 'default', spaceProblem: null, ...extra })

function fakeWechat() {
  const calls: string[] = []
  let current = status()
  const wechat = {
    queries: { status: async () => (calls.push('status'), current) },
    commands: {
      login: async () => (calls.push('login'), { qrcode: 'https://fake.weixin.test/qr/1', expiresAt: 9_999_999_999_999 }),
      logout: async () => (calls.push('logout'), { loggedOut: true }),
    },
  } as unknown as ContractClient<WechatContract>
  return { wechat, calls, set: (next: WechatStatus) => (current = next) }
}

describe('微信(新后端)', () => {
  it('状态带白名单的名单;扫码拿一张码记在 ticket;信号说登录了就收起码、就地换状态', async () => {
    const fake = fakeWechat()
    const store = fakeSettings({ wechat: { value: { enabled: true, allowlist: ['owner-1'], space: 'default' } } })
    const feed = fakeFeed()
    const backend = new NextWechatBackend({ wechat: async () => fake.wechat, settings: async () => store.settings, stream: () => feed.feed })
    const q = backend.status()
    const off = q.subscribe(() => undefined)
    await q.ensure()
    expect(q.get().data).toMatchObject({ loggedIn: false, allowlist: ['owner-1'] })
    const ticket = backend.ticket()
    await ticket.ensure()
    expect(ticket.get().data).toBeNull()
    await backend.login.run()
    expect(ticket.get().data?.qrcode).toBe('https://fake.weixin.test/qr/1')
    feed.signal('wechat.status', status({ loggedIn: true, polling: true, account: { id: 'bot-1', name: 'owner-1' } }))
    expect(ticket.get().data).toBeNull()
    expect(q.get().data).toMatchObject({ loggedIn: true, polling: true, account: { name: 'owner-1' }, allowlist: ['owner-1'] })
    off()
    backend.close()
  })

  it('开关、移出白名单、换工作区都写 wechat 那一节;退出调 logout 并清掉码', async () => {
    const fake = fakeWechat()
    const store = fakeSettings({ wechat: { value: { enabled: true, allowlist: ['owner-1', 'friend'], space: 'default' } } })
    const feed = fakeFeed()
    const backend = new NextWechatBackend({ wechat: async () => fake.wechat, settings: async () => store.settings, stream: () => feed.feed })
    await backend.status().ensure()
    await backend.setEnabled.run(false)
    await backend.removeContact.run('friend')
    await backend.setSpace.run('work')
    expect(store.calls.patch).toEqual([
      { id: 'wechat', patch: { enabled: false } },
      { id: 'wechat', patch: { allowlist: ['owner-1'] } },
      { id: 'wechat', patch: { space: 'work' } },
    ])
    await backend.login.run()
    await backend.logout.run()
    await tick()
    expect(fake.calls).toContain('logout')
    expect(backend.ticket().get().data).toBeNull()
    backend.close()
  })
})
