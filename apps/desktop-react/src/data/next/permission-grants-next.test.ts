import { afterEach, describe, expect, it } from 'vitest'
import { useNotifyStore } from '../../services/notify-store'
import { fakeFeed, fakeSettings, tick } from './__fixtures__/settings-fakes'
import { autoConnectorsOf, NextPermissionGrants, permissionRulesOf, withoutCommandRule } from './permission-grants-next'

/**
 * 「已授权」接新后端(S4-c):设置 `permissions` 一节(放过的命令、新会话直接动手)与 `mcp` 一节里不问就用的那几台。
 *
 * 反证(拆掉即红,10-25 逐条试过):删最后一类不连目录一起去掉 → `withoutCommandRule` 与「放过的命令」两条红;没挂 mcp 契约
 * 照样交 `autoConnectors` →「这一格不交」红;`settings.changed` 不分节 →「推送」那条红。
 */

afterEach(() => {
  useNotifyStore.setState({ items: [] })
})

function setup(options: { mcp?: boolean } = {}) {
  const store = fakeSettings({
    permissions: { value: { defaultYolo: false, commandRules: { '/w/b': ['git status', 'ls'], '/w/a': ['npm test'] } } },
    mcp: { value: { servers: [
      { id: 'gh', name: 'GitHub', enabled: true, approval: 'auto', transport: 'stdio', command: 'x', args: [] },
      { id: 'fs', enabled: true, approval: 'ask', transport: 'stdio', command: 'y', args: [] },
    ] } },
  })
  const feed = fakeFeed()
  const grants = new NextPermissionGrants({ settings: async () => store.settings, stream: () => feed.feed, has: (contract) => contract !== 'mcp' || options.mcp !== false })
  return { store, feed, grants }
}

describe('纯函数', () => {
  it('permissionRulesOf:按工作目录排好,空的组不要;autoConnectorsOf:只要 auto 的那几台', () => {
    expect(permissionRulesOf({ defaultYolo: true, commandRules: { '/z': ['a'], '/a': [], '/m': ['b', 3] } })).toEqual({
      defaultYolo: true,
      commandRules: [{ workdir: '/m', classes: ['b'] }, { workdir: '/z', classes: ['a'] }],
    })
    expect(autoConnectorsOf({ servers: [{ id: 'x', transport: 'http', approval: 'auto', enabled: true, url: 'https://x' }, { id: 'y', transport: 'stdio', approval: 'ask', enabled: true }] })).toEqual([{ id: 'x', name: 'x' }])
  })

  it('withoutCommandRule:删最后一类连目录一起去掉;本来就不在答 null', () => {
    expect(withoutCommandRule({ commandRules: { '/a': ['x', 'y'] } }, '/a', 'x')).toEqual({ commandRules: { '/a': ['y'] } })
    expect(withoutCommandRule({ commandRules: { '/a': ['x'], '/b': ['z'] } }, '/a', 'x')).toEqual({ commandRules: { '/b': ['z'] } })
    expect(withoutCommandRule({ commandRules: { '/a': ['x'] } }, '/a', 'nope')).toBeNull()
  })
})

describe('NextPermissionGrants', () => {
  it('放过的命令:读出来按目录分组;删一条现读再写回(权限卡刚记下的那一条还在),乐观先摘', async () => {
    const { store, grants } = setup()
    await grants.rules.query.ensure()
    expect(grants.rules.query.get().data?.commandRules.map((group) => group.workdir)).toEqual(['/w/a', '/w/b'])
    store.sections.permissions!.value = { ...store.sections.permissions!.value, commandRules: { '/w/b': ['git status', 'ls'], '/w/a': ['npm test'], '/w/c': ['make'] } }
    const running = grants.rules.removeRule.run({ workdir: '/w/b', cls: 'ls' })
    expect(grants.rules.query.get().data?.commandRules.find((group) => group.workdir === '/w/b')?.classes).toEqual(['git status'])
    await running
    expect(store.sections.permissions!.value.commandRules).toEqual({ '/w/b': ['git status'], '/w/a': ['npm test'], '/w/c': ['make'] })
    await grants.rules.removeRule.run({ workdir: '/w/a', cls: 'npm test' })
    expect(Object.keys(store.sections.permissions!.value.commandRules as object)).toEqual(['/w/b', '/w/c'])
  })

  it('新会话直接动手:只写 defaultYolo 那一个键', async () => {
    const { store, grants } = setup()
    await grants.rules.query.ensure()
    await grants.rules.setDefaultYolo.run(true)
    expect(store.calls.patch.at(-1)).toEqual({ id: 'permissions', patch: { defaultYolo: true } })
    expect(grants.rules.query.get().data?.defaultYolo).toBe(true)
  })

  it('不问就用的连接器:列出 auto 那几台;改回先问只动那一台的 approval', async () => {
    const { store, grants } = setup()
    await grants.autoConnectors!.query.ensure()
    expect(grants.autoConnectors!.query.get().data).toEqual([{ id: 'gh', name: 'GitHub' }])
    await grants.autoConnectors!.askAgain.run('gh')
    expect((store.sections.mcp!.value.servers as Array<{ id: string; approval: string }>).map((server) => [server.id, server.approval])).toEqual([
      ['gh', 'ask'],
      ['fs', 'ask'],
    ])
  })

  it('后端没挂连接器那份契约:这一格不交', () => {
    expect(setup({ mcp: false }).grants.autoConnectors).toBeUndefined()
  })

  it('推送:settings.changed 只对账那一节;流重新接上两节都对账;close 退订', async () => {
    const { store, grants, feed } = setup()
    await grants.rules.query.ensure()
    await grants.autoConnectors!.query.ensure()
    const reads = () => store.calls.get.length
    const before = reads()
    const unsubRules = grants.rules.query.subscribe(() => {})
    const unsubAuto = grants.autoConnectors!.query.subscribe(() => {})
    feed.signal('settings.changed', { id: 'permissions', keys: ['commandRules'], spaceId: null })
    await tick()
    expect(reads()).toBe(before + 1)
    feed.signal('settings.changed', { id: 'translate', keys: ['enabled'], spaceId: null })
    await tick()
    expect(reads()).toBe(before + 1)
    feed.ready(false)
    await tick()
    expect(reads()).toBe(before + 3)
    unsubRules()
    unsubAuto()
    grants.close()
    expect(feed.listeners()).toBe(0)
  })

  it('删失败:回滚并发一条通知(后端原话)', async () => {
    const { store, grants } = setup()
    await grants.rules.query.ensure()
    delete store.sections.permissions
    await grants.rules.removeRule.run({ workdir: '/w/b', cls: 'ls' })
    expect(grants.rules.query.get().data?.commandRules.find((group) => group.workdir === '/w/b')?.classes).toEqual(['git status', 'ls'])
    expect(useNotifyStore.getState().items.find((item) => item.source === 'settings.permissions')?.body).toContain('没有这一节设置')
  })
})
