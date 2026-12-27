import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeFeed, fakeSettings } from '../../../data/next/__fixtures__/settings-fakes'
import { NextExtensionsBackend, type conditionOf, type NextExtensionsDeps } from '../../../data/next/extensions-next'
import { t } from '../../../i18n'
import { ExtensionsPage } from '../ExtensionsPage'


type Row = Parameters<typeof conditionOf>[0]
type ExtensionsClient = Awaited<ReturnType<NextExtensionsDeps['extensions']>>

const ok = { state: 'ok' as const, surfaces: [], reason: null }
const row = (id: string, patch: Partial<Row> = {}): Row => ({ id, name: id, provider: false, tier: 'builtin', status: 'active', reason: null, health: ok, ...patch })

const holder = vi.hoisted(() => ({ backend: undefined as unknown }))
vi.mock('../../../data/extensions-source', () => ({ extensionsBackend: () => holder.backend }))

function setup() {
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
    row('timer'),
    row('model-compare'),
    row('mcp'),
    row('code-stats', { name: '代码统计', tier: 'user' }),
  ]
  const extensions = { queries: { list: async () => rows }, commands: { enable: async () => rows[1] } } as unknown as ExtensionsClient
  const feed = fakeFeed()
  holder.backend = new NextExtensionsBackend({ extensions: async () => extensions, settings: async () => store.settings, stream: () => feed.feed })
  return { store }
}

async function mount() {
  await act(async () => {
    render(<ExtensionsPage />)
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
})
