import type { ContractClient } from '@onething/client-next/client-next-client'
import type { ComputerContract, ComputerStatus } from '@onething/contract/computer'
import { describe, expect, it } from 'vitest'
import { fakeFeed, fakeSettings, tick } from './__fixtures__/settings-fakes'
import { computerSettingsViewOf, NextComputerSettings } from './computer-settings-next'


const status = (extra: Partial<ComputerStatus> = {}): ComputerStatus => ({
  enabled: true,
  miniWindow: true,
  liveView: true,
  screenCursor: false,
  driver: 'auto',
  activeDriver: null,
  drivers: [{ id: 'cua', name: 'Cua Driver', priority: 40, available: false, reason: '没装 CuaDriver.app' }, { id: 'codex', name: 'Codex 电脑操控', priority: 30, available: true, reason: null }],
  holder: null,
  alwaysView: ['notes', 'mail'],
  alwaysAct: ['mail'],
  conflicts: [],
  ...extra,
})

function fakeComputer() {
  const calls: string[] = []
  let current = status()
  const computer = {
    queries: {
      status: async () => (calls.push('status'), { status: current }),
      apps: async () => (calls.push('apps'), { apps: [{ name: 'WeChat', bundleId: 'com.tencent.xinWeChat', running: true }] }),
      permissions: async () => (calls.push('permissions'), { permissions: { driver: 'codex', driverName: 'Codex 电脑操控', grantee: null, accessibility: null, screenRecording: null, problem: null, canRequest: false } }),
    },
    commands: {
      revoke: async ({ app }: { app: string }) => (calls.push(`revoke:${app}`), { status: current }),
      requestPermissions: async () => (calls.push('requestPermissions'), { permissions: null }),
    },
  } as unknown as ContractClient<ComputerContract>
  return { computer, calls, set: (next: ComputerStatus) => (current = next) }
}

describe('电脑操控设置页(新后端)', () => {
  it('两张「以后不再问」合成一张:操作的授权也算查看;系统设置放行读那一节设置', () => {
    expect(computerSettingsViewOf(status(), { allowSystemSettings: true })).toMatchObject({
      granted: [{ app: 'mail', act: true }, { app: 'notes', act: false }],
      allowSystemSettings: true,
    })
  })

  it('开关、驱动、放行都写 computer 那一节;换驱动后权限重问;撤销走 revoke 并就地去掉那一行', async () => {
    const fake = fakeComputer()
    const store = fakeSettings({ computer: { value: { enabled: true, driver: 'auto', allowSystemSettings: false } } })
    const feed = fakeFeed()
    const backend = new NextComputerSettings({ computer: async () => fake.computer, settings: async () => store.settings, stream: () => feed.feed })
    const q = backend.status()
    const off = q.subscribe(() => undefined)
    const p = backend.permissions()
    const offP = p.subscribe(() => undefined)
    await q.ensure()
    await p.ensure()
    expect(p.get().data).toMatchObject({ driver: 'codex', grantee: null })
    await backend.setEnabled.run(false)
    await backend.setDriver.run('cua')
    await backend.setAllowSystemSettings.run(true)
    expect(store.calls.patch).toEqual([
      { id: 'computer', patch: { enabled: false } },
      { id: 'computer', patch: { driver: 'cua' } },
      { id: 'computer', patch: { allowSystemSettings: true } },
    ])
    await tick()
    expect(fake.calls.filter((one) => one === 'permissions').length).toBe(2)
    const revoking = backend.revoke.run('mail')
    expect(q.get().data?.granted.map((one) => one.app)).toEqual(['notes'])
    await revoking
    expect(fake.calls).toContain('revoke:mail')
    await backend.requestPermissions.run()
    await tick()
    expect(fake.calls.filter((one) => one === 'requestPermissions').length).toBe(1)
    expect(fake.calls.filter((one) => one === 'permissions').length).toBe(3)
    off()
    offP()
    backend.close()
  })

  it('「不许操控」名单读那一节设置、写整张回去;候选来自 computer.apps', async () => {
    expect(computerSettingsViewOf(status(), { neverApps: ['微信', 3] }).neverApps).toEqual(['微信'])
    expect(computerSettingsViewOf(status(), {}).neverApps).toEqual([])
    const fake = fakeComputer()
    const store = fakeSettings({ computer: { value: { neverApps: ['Mail'] } } })
    const feed = fakeFeed()
    const backend = new NextComputerSettings({ computer: async () => fake.computer, settings: async () => store.settings, stream: () => feed.feed })
    const q = backend.status()
    const off = q.subscribe(() => undefined)
    await q.ensure()
    const writing = backend.setNeverApps.run(['Mail', 'WeChat'])
    expect(q.get().data?.neverApps).toEqual(['Mail', 'WeChat'])
    await writing
    expect(store.calls.patch).toEqual([{ id: 'computer', patch: { neverApps: ['Mail', 'WeChat'] } }])
    await backend.apps().ensure()
    expect(backend.apps().get().data).toEqual([{ name: 'WeChat', bundleId: 'com.tencent.xinWeChat', running: true }])
    off()
    backend.close()
  })

  it('信号 computer.status 与这一节的设置改动都让状态重读', async () => {
    const fake = fakeComputer()
    const store = fakeSettings({ computer: { value: {} } })
    const feed = fakeFeed()
    const backend = new NextComputerSettings({ computer: async () => fake.computer, settings: async () => store.settings, stream: () => feed.feed })
    const q = backend.status()
    const off = q.subscribe(() => undefined)
    await q.ensure()
    fake.set(status({ alwaysView: [], alwaysAct: [] }))
    feed.signal('computer.status', { holder: null, app: null })
    await tick()
    expect(q.get().data?.granted).toEqual([])
    off()
    backend.close()
  })
})
