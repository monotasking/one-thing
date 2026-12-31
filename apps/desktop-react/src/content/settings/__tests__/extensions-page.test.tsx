import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeFeed, fakeSettings } from '../../../data/next/__fixtures__/settings-fakes'
import { NextExtensionsBackend, type conditionOf, type NextExtensionsDeps } from '../../../data/next/extensions-next'
import { NextExternalBackend, type ExternalCard, type NextExternalDeps } from '../../../data/next/external-next'
import { t } from '../../../i18n'
import { ConfirmHost } from '../../../ui/Dialog'
import { ExtensionsPage } from '../ExtensionsPage'


type Row = Parameters<typeof conditionOf>[0]
type ExtensionsClient = Awaited<ReturnType<NextExtensionsDeps['extensions']>>

const ok = { state: 'ok' as const, surfaces: [], reason: null }
const row = (id: string, patch: Partial<Row> = {}): Row => ({ id, name: id, provider: false, tier: 'builtin', status: 'active', reason: null, health: ok, replacedBy: null, ...patch })

const holder = vi.hoisted(() => ({ backend: undefined as unknown }))
vi.mock('../../../data/extensions-source', () => ({ extensionsBackend: () => holder.backend }))
const outside = vi.hoisted(() => ({ backend: undefined as unknown }))
vi.mock('../../../data/external-source', () => ({ externalBackend: () => outside.backend }))

function setup(cards: ExternalCard[] = []) {
  const store = fakeSettings({
    'auto-title': {
      value: { enabled: true, maxChars: 24 },
      schema: { type: 'object', properties: { enabled: { type: 'boolean' }, maxChars: { type: 'integer', minimum: 4, maximum: 80 } } },
    },
    translate: { value: { enabled: false, target: 'en' }, schema: { type: 'object', properties: { enabled: { type: 'boolean' }, target: { type: 'string' } } } },
    timer: { value: { timers: [] }, scope: 'space', schema: { type: 'object', properties: { timers: { type: 'array' } } } },
    mcp: { value: { servers: [] }, schema: { type: 'object', properties: { servers: { type: 'array' } } } },
  })
  const rows = [
    row('deepseek', { name: 'DeepSeek', provider: true }),
    row('auto-title', { health: { state: 'degraded', reason: '答不出', surfaces: [{ surface: 'observe:settle', failures: 3, openUntil: Date.now() + 60_000 }] } }),
    row('translate'),
    row('tool-review', { status: 'inactive', replacedBy: { id: 'code-stats', name: '代码统计' } }),
    row('timer'),
    row('model-compare'),
    row('mcp'),
    row('code-stats', { name: '代码统计', tier: 'user' }),
  ]
  const extensions = { queries: { list: async () => rows }, commands: { enable: async () => rows[1] } } as unknown as ExtensionsClient
  const feed = fakeFeed()
  holder.backend = new NextExtensionsBackend({ extensions: async () => extensions, settings: async () => store.settings, stream: () => feed.feed })
  const calls: unknown[] = []
  const listing = () => ({ dir: '/store/extensions', switchedOff: false, extensions: cards.map((card) => ({ ...card })) })
  const change = (id: string, patch: Partial<ExternalCard>) => { cards.splice(cards.findIndex((card) => card.id === id), 1, { ...cards.find((card) => card.id === id)!, ...patch }) }
  const external = {
    queries: { list: async () => listing() },
    commands: {
      setEnabled: async (input: { id: string; enabled: boolean }) => { calls.push(input); change(input.id, { state: input.enabled ? 'running' : 'not-enabled' }); return listing() },
      allowTakeover: async (input: { id: string; stages: string[]; replaces: string[] }) => { calls.push(input); change(input.id, input.replaces.length > 0 ? { wantsToReplace: [], state: 'running', problem: null } : { wantsToTakeOver: [] }); return listing() },
      reload: async (input: { id: string }) => { calls.push(input); return listing() },
      setSecret: async (input: { id: string; name: string; value: string }) => { calls.push(input); change(input.id, { secrets: [{ name: input.name, title: '天气密钥', description: null, filled: true }] }); return listing() },
    },
  } as unknown as Awaited<ReturnType<NextExternalDeps['external']>>
  outside.backend = new NextExternalBackend({ external: async () => external, stream: () => feed.feed })
  return { store, calls }
}

async function mount() {
  await act(async () => {
    render(<><ExtensionsPage /><ConfirmHost /></>)
  })
  await waitFor(() => expect(screen.getAllByTestId('extension-row').length).toBeGreaterThan(0))
}

const rowOf = (id: string) => screen.getAllByTestId('extension-row').find((el) => el.getAttribute('data-extension-id') === id)!

beforeEach(() => {
  holder.backend = undefined
})
afterEach(() => {
  cleanup()
  ;(holder.backend as NextExtensionsBackend | undefined)?.close()
  ;(outside.backend as NextExternalBackend | undefined)?.close()
})

const openRow = async (id: string) => void (await act(async () => void fireEvent.click(rowOf(id))))
const detail = () => screen.getByTestId('extension-detail')

describe('ExtensionsPage', () => {
  it('① 只列功能类扩展,按分组排;正常的连接器与没有要设的不占位;名字从字典来,装的扩展用清单的名字', async () => {
    setup()
    await mount()
    const ids = screen.getAllByTestId('extension-row').map((el) => el.getAttribute('data-extension-id'))
    expect(ids).toEqual(expect.arrayContaining(['auto-title', 'translate', 'code-stats']))
    expect(ids).not.toContain('mcp')
    expect(ids).not.toContain('timer')
    expect(ids).not.toContain('deepseek')
    expect(rowOf('translate').textContent).toContain(t('extension.translate.name'))
    expect(rowOf('code-stats').textContent).toContain('代码统计')
  })

  it('② 说明只在详情标题旁的「?」里', async () => {
    setup()
    await mount()
    await openRow('translate')
    expect(detail().textContent).not.toContain(t('extension.translate.summary'))
    fireEvent.mouseOver(detail().querySelector(`button[aria-label="${t('common.help')}"]`)!)
    expect((await screen.findByRole('tooltip')).textContent).toContain(t('extension.translate.summary'))
  })

  it('③ 开关在详情里,切了写那一节的 enabled;关着的在名册上写「关」', async () => {
    const { store } = setup()
    await mount()
    expect(rowOf('translate').textContent).toContain(t('extensions.off'))
    await openRow('translate')
    const toggle = detail().querySelector('[role="switch"]')!
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await act(async () => void fireEvent.click(toggle))
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(store.sections.translate!.value.enabled).toBe(true))
    expect(store.calls.patch.at(-1)).toEqual({ id: 'translate', patch: { enabled: true } })
    expect(rowOf('translate').textContent).not.toContain(t('extensions.off'))
  })

  it('④ 不正常才写状态,原因在详情里', async () => {
    setup()
    await mount()
    expect(rowOf('auto-title').getAttribute('data-extension-condition')).toBe('paused')
    expect(rowOf('translate').getAttribute('data-extension-condition')).toBe('ok')
    await openRow('translate')
    expect(screen.queryByTestId('extension-condition')).toBeNull()
    await openRow('auto-title')
    expect(screen.getByTestId('extension-condition').textContent).toContain('答不出')
  })

  it('⑤ 表单只画有名字的格;填错当场说,改一格失焦就写', async () => {
    const { store } = setup()
    await mount()
    await openRow('auto-title')
    const input = await waitFor(() => {
      const found = document.querySelector('[data-testid="settings-field"][data-setting-key="maxChars"] input')
      if (!(found instanceof HTMLInputElement)) throw new Error('no field')
      return found
    })
    expect(document.querySelectorAll('[data-testid="settings-field"]').length).toBe(1)
    expect(input.value).toBe('24')
    fireEvent.change(input, { target: { value: '200' } })
    await act(async () => void fireEvent.blur(input))
    expect(screen.getByRole('alert').textContent).toBe(t('extensions.integerBetween', { min: 4, max: 80 }))
    fireEvent.change(input, { target: { value: '30' } })
    await act(async () => void fireEvent.blur(input))
    await waitFor(() => expect(store.sections['auto-title']!.value.maxChars).toBe(30))
    expect(store.calls.patch.at(-1)).toEqual({ id: 'auto-title', patch: { maxChars: 30 } })
  })

  it('⑥ 没有要设的说「没有要你设的」', async () => {
    setup()
    await mount()
    await openRow('code-stats')
    await waitFor(() => expect(detail().textContent).toContain(t('extensions.nothingToSet')))
  })

  const outsideCard = (patch: Partial<ExternalCard> = {}): ExternalCard => ({ id: 'code-stats', name: '代码统计', description: '数代码', state: 'running', version: '1', problem: null, folder: '/store/extensions/code-stats', files: ['extension.ts'], fileCount: 1, secrets: [], wantsToTakeOver: [], wantsToReplace: [], ...patch })

  it('我的扩展:启用先问一遍,取消就不启用;关掉不问', async () => {
    const { calls } = setup([outsideCard({ state: 'not-enabled', name: null })])
    await mount()
    await openRow('code-stats')
    const toggle = () => screen.getByRole('switch', { name: t('extensions.toggleOf', { name: 'code-stats' }) })
    const press = async (name: string) => void (await act(async () => void fireEvent.click(screen.getByRole('button', { name }))))
    await act(async () => void fireEvent.click(toggle()))
    expect(screen.getByRole('alertdialog').textContent).toContain('extension.ts')
    await press(t('common.cancel'))
    expect(calls).toEqual([])
    await act(async () => void fireEvent.click(toggle()))
    await press(t('external.enable'))
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('true'))
    await act(async () => void fireEvent.click(toggle()))
    expect(calls).toEqual([{ id: 'code-stats', enabled: true }, { id: 'code-stats', enabled: false }])
  })

  it('我的扩展:要压缩所有对话的,启用后再问一次;没答应就留着一行可以再答应', async () => {
    const { calls } = setup([outsideCard({ state: 'not-enabled', wantsToTakeOver: ['compact'] })])
    await mount()
    await openRow('code-stats')
    const press = async (name: string) => void (await act(async () => void fireEvent.click(screen.getByRole('button', { name }))))
    await act(async () => void fireEvent.click(screen.getByRole('switch', { name: t('extensions.toggleOf', { name: '代码统计' }) })))
    await press(t('external.enable'))
    await waitFor(() => expect(screen.getByRole('alertdialog').textContent).toContain(t('external.takeoverTitle', { name: '代码统计' })))
    await press(t('common.cancel'))
    expect(calls).toEqual([{ id: 'code-stats', enabled: true }])
    await act(async () => void fireEvent.click(screen.getByTestId('external-takeover-allow')))
    await act(async () => void fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t('external.takeoverAllow') })))
    await waitFor(() => expect(screen.queryByTestId('external-takeover')).toBeNull())
    expect(calls.at(-1)).toEqual({ id: 'code-stats', stages: ['compact'], replaces: [] })
  })

  it('我的扩展:要换掉自带的,启用后先问换掉谁,再问压缩;没答应留着一行', async () => {
    const { calls } = setup([outsideCard({ state: 'not-enabled', wantsToReplace: [{ id: 'auto-title', name: '自动标题' }], wantsToTakeOver: ['compact'] })])
    await mount()
    await openRow('code-stats')
    const press = async (name: string) => void (await act(async () => void fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name }))))
    await act(async () => void fireEvent.click(screen.getByRole('switch', { name: t('extensions.toggleOf', { name: '代码统计' }) })))
    await press(t('external.enable'))
    await waitFor(() => expect(screen.getByRole('alertdialog').textContent).toContain(t('external.replaceTitle', { name: '代码统计', targets: t('extension.auto-title.name') })))
    await press(t('common.cancel'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await act(async () => void fireEvent.click(screen.getByTestId('external-replace-allow')))
    await press(t('external.takeoverAllow'))
    await waitFor(() => expect(screen.queryByTestId('external-replace')).toBeNull())
    expect(calls.at(-1)).toEqual({ id: 'code-stats', stages: [], replaces: ['auto-title'] })
  })

  it('被换掉的自带扩展:写明被谁替换,没有开关和设置', async () => {
    setup()
    await mount()
    expect(rowOf('tool-review').textContent).toContain(t('extensions.briefReplaced'))
    await openRow('tool-review')
    const detail = screen.getByTestId('extension-detail')
    expect(detail.textContent).toContain(t('extensions.replacedBy', { name: '代码统计' }))
    expect(within(detail).queryByRole('switch')).toBeNull()
    expect(detail.textContent).not.toContain(t('extensions.nothingToSet'))
  })

  it('我的扩展:选中才启动的,没人用时写「选中它的模型时启动」,不算出错', async () => {
    setup([outsideCard({ state: 'resting' })])
    await mount()
    expect(rowOf('code-stats').textContent).not.toContain(t('extensions.notRunning'))
    await openRow('code-stats')
    expect(screen.getByTestId('extension-detail').textContent).toContain(t('external.resting'))
    expect(screen.getByRole('switch', { name: t('extensions.toggleOf', { name: '代码统计' }) }).getAttribute('aria-checked')).toBe('true')
  })

  it('我的扩展:没跑的写出原因,能重新加载;同一只不列两遍', async () => {
    const { calls } = setup([outsideCard({ state: 'stopped', problem: 'file:///store/extensions/code-stats/extension.ts:3\n少了一个括号' })])
    await mount()
    expect(screen.getAllByTestId('extension-row').filter((el) => el.getAttribute('data-extension-id') === 'code-stats')).toHaveLength(1)
    expect(rowOf('code-stats').textContent).toContain(t('extensions.notRunning'))
    await openRow('code-stats')
    expect(screen.getByTestId('external-problem').textContent).toContain('extension.ts:3\n少了一个括号')
    expect(screen.getByTestId('external-problem').textContent).not.toContain('/store')
    await act(async () => void fireEvent.click(screen.getByTestId('external-reload')))
    expect(calls).toEqual([{ id: 'code-stats' }])
  })

  it('我的扩展:缺密钥在列表里就看得到,填完就没了', async () => {
    const { calls } = setup([outsideCard({ secrets: [{ name: 'KEY', title: '天气密钥', description: null, filled: false }] })])
    await mount()
    expect(rowOf('code-stats').textContent).toContain(t('external.briefMissingSecret'))
    await openRow('code-stats')
    await act(async () => void fireEvent.change(screen.getByLabelText('天气密钥'), { target: { value: 'sesame' } }))
    await act(async () => void fireEvent.click(screen.getByTestId('secret-save')))
    expect(calls).toEqual([{ id: 'code-stats', name: 'KEY', value: 'sesame' }])
    await waitFor(() => expect(rowOf('code-stats').textContent).not.toContain(t('external.briefMissingSecret')))
    expect(detail().textContent).toContain(t('skills.secretFilled'))
  })
})
