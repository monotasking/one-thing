import type { ContractClient } from '@onething/client-next/client-next-client'
import type { ExtensionsContract } from '@onething/contract/extensions'
import { afterEach, describe, expect, it } from 'vitest'
import { useNotifyStore } from '../../services/notify-store'
import { fakeFeed, fakeSettings, tick } from './__fixtures__/settings-fakes'
import { conditionOf, extensionRowsOf, NextExtensionsBackend } from './extensions-next'

/**
 * 「扩展」页的新后端那一套(S4-c)。
 *
 * 反证(拆掉即红,10-25 逐条试过):不按清单的 `provider` 滤 → `extensionRowsOf` 与「列表与开关」红(扩展页的组件单测也红);
 * 开关不看那一节值里的布尔 `enabled`(一律画)→ 同两条红;熔断账不分 degraded / disabled → `conditionOf` 红。
 */

type Row = Awaited<ReturnType<ContractClient<ExtensionsContract>['queries']['list']>>[number]

const ok = { state: 'ok' as const, surfaces: [], reason: null }
const row = (id: string, patch: Partial<Row> = {}): Row => ({ id, name: id, provider: false, tier: 'builtin', status: 'active', reason: null, health: ok, ...patch })

function setup(rows: Row[]) {
  const store = fakeSettings({
    translate: { value: { enabled: false, target: 'en' } },
    'auto-title': { value: { enabled: true, maxChars: 24 }, schema: { type: 'object', properties: { enabled: { type: 'boolean' }, maxChars: { type: 'integer', minimum: 4, maximum: 80 } } } },
    timer: { value: { timers: [] }, scope: 'space' },
    permissions: { value: { defaultYolo: false, commandRules: {} } },
  })
  const calls = { enable: [] as unknown[] }
  const extensions = {
    queries: { list: async () => rows },
    commands: {
      enable: async (input: { id: string }) => {
        calls.enable.push(input)
        return { ...rows.find((one) => one.id === input.id)!, status: 'active', health: ok }
      },
    },
  } as unknown as ContractClient<ExtensionsContract>
  const feed = fakeFeed()
  const backend = new NextExtensionsBackend({ extensions: async () => extensions, settings: async () => store.settings, stream: () => feed.feed })
  return { store, calls, feed, backend }
}

afterEach(() => {
  useNotifyStore.setState({ items: [] })
})

describe('纯函数', () => {
  it('conditionOf:缺宿主能力 / 熔断停用 / 没在跑 / 某一面短路(取最晚的那一刻)/ 正常', () => {
    expect(conditionOf(row('a', { status: 'unmet', reason: '缺宿主能力:speech' }))).toEqual({ kind: 'unavailable', reason: '缺宿主能力:speech' })
    expect(conditionOf(row('a', { status: 'inactive', reason: 'x', health: { state: 'disabled', surfaces: [], reason: '三振' } }))).toEqual({ kind: 'stopped', reason: '三振' })
    expect(conditionOf(row('a', { status: 'inactive', reason: '停了' }))).toEqual({ kind: 'notRunning', reason: '停了' })
    const degraded = { state: 'degraded' as const, reason: '炸了', surfaces: [{ surface: 'http', failures: 3, openUntil: 10 }, { surface: 'observe:settle', failures: 3, openUntil: 30 }, { surface: 'x', failures: 1, openUntil: null }] }
    expect(conditionOf(row('a', { health: degraded }))).toEqual({ kind: 'paused', until: 30, reason: '炸了' })
    expect(conditionOf(row('a'))).toEqual({ kind: 'ok' })
  })

  it('extensionRowsOf:清单自述是服务商的不进表;开关只给那一节值里有布尔 enabled 的;按后端的顺序', () => {
    const sections = [
      { id: 'translate', version: 1, value: { enabled: true, target: 'en' }, error: null, scope: 'global' as const, spaceId: null },
      { id: 'timer', version: 1, value: { timers: [] }, error: null, scope: 'space' as const, spaceId: 'default' },
    ]
    const facts = extensionRowsOf([row('deepseek', { provider: true }), row('translate'), row('timer'), row('pinyin'), row('openai-compatible', { provider: true })], sections)
    expect(facts.map((one) => [one.id, one.enabled, one.settings?.scope ?? null])).toEqual([
      ['translate', true, 'global'],
      ['timer', null, 'space'],
      ['pinyin', null, null],
    ])
  })
})

describe('NextExtensionsBackend', () => {
  it('列表与开关:乐观翻、只写 enabled 一个键、全局节不带空间;失败回滚并通知', async () => {
    const { store, backend } = setup([row('fake-provider', { provider: true }), row('translate'), row('auto-title'), row('timer')])
    const rows = backend.rows('default')
    await rows.ensure()
    expect(rows.get().data?.map((one) => one.id)).toEqual(['translate', 'auto-title', 'timer'])
    const running = backend.setEnabled.run({ id: 'translate', enabled: true, viewSpaceId: 'default' })
    expect(rows.get().data?.find((one) => one.id === 'translate')?.enabled).toBe(true)
    await running
    expect(store.calls.patch.at(-1)).toEqual({ id: 'translate', patch: { enabled: true } })
    expect(store.sections.translate!.value.enabled).toBe(true)
    delete store.sections['auto-title']
    await backend.setEnabled.run({ id: 'auto-title', enabled: false, viewSpaceId: 'default' })
    expect(rows.get().data?.find((one) => one.id === 'auto-title')?.enabled).toBe(true)
    expect(useNotifyStore.getState().items.find((item) => item.source === 'settings.extensions')?.body).toContain('没有这一节设置')
  })

  it('详情一节:读值与 schema;改一格只写那一个键,按空间的节带空间', async () => {
    const { store, backend } = setup([row('auto-title'), row('timer')])
    const section = backend.section('auto-title', 'default')
    await section.ensure()
    expect(section.get().data?.schema).toMatchObject({ properties: { maxChars: { type: 'integer' } } })
    await backend.patchSetting.run({ id: 'auto-title', key: 'maxChars', value: 30, viewSpaceId: 'default' })
    expect(store.calls.patch.at(-1)).toEqual({ id: 'auto-title', patch: { maxChars: 30 } })
    expect(section.get().data?.value.maxChars).toBe(30)
    await backend.patchSetting.run({ id: 'timer', key: 'timers', value: [], viewSpaceId: 'work', spaceId: 'work' })
    expect(store.calls.patch.at(-1)).toEqual({ id: 'timer', patch: { timers: [] }, spaceId: 'work' })
  })

  it('重新启用调 extensions.enable;推送:extension.health 与 settings.changed 让列表对账,那一节只在它自己变了时对账', async () => {
    const { store, calls, feed, backend } = setup([row('auto-title', { status: 'inactive', health: { state: 'disabled', surfaces: [], reason: 'x' } })])
    await backend.reenable.run('auto-title')
    expect(calls.enable).toEqual([{ id: 'auto-title' }])
    const rows = backend.rows('default')
    const section = backend.section('auto-title', 'default')
    await rows.ensure()
    await section.ensure()
    const offs = [rows.subscribe(() => {}), section.subscribe(() => {})]
    const before = { list: store.calls.list.length, get: store.calls.get.length }
    feed.signal('extension.health', { id: 'auto-title', change: 'enabled' })
    feed.signal('settings.changed', { id: 'translate', keys: ['enabled'], spaceId: null })
    await tick()
    expect(store.calls.get.length).toBe(before.get)
    expect(store.calls.list.length).toBeGreaterThan(before.list)
    feed.signal('settings.changed', { id: 'auto-title', keys: ['maxChars'], spaceId: null })
    await tick()
    expect(store.calls.get.length).toBe(before.get + 1)
    for (const off of offs) off()
    backend.close()
    expect(feed.listeners()).toBe(0)
  })
})
