import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeFeed, fakeSettings } from '../../../data/next/__fixtures__/settings-fakes'
import { NextExtensionsBackend, type conditionOf, type NextExtensionsDeps } from '../../../data/next/extensions-next'
import { t } from '../../../i18n'
import { ExtensionsPage } from '../ExtensionsPage'

/**
 * 设置页「扩展」(S4-c)。钉住:
 *  ① 列表只列功能类扩展(清单自述 `provider` 的不在),名字从字典来,字典里没有的用清单的名字;那一句说明不在行上,
 *     只在名字旁的「?」里(10-26 文案规矩),名字已经说清的扩展(自动标题、定时器……)连「?」都没有;
 *  ② 只有那一节设置带布尔 `enabled` 的行上有开关,切了写那一节;
 *  ③ 不正常才写状态(先停一会儿);
 *  ④ 点一行进详情、焦点到返回钮;表单按 schema 画、只画有名字的格,改一格失焦就写;返回之后焦点回到那一行;
 *  ⑤ 没有要设的说「没有要你设的」(不再说用法);连接器那一只给一颗去连接器页的钮。
 */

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

describe('ExtensionsPage', () => {
  it('① 只列功能类扩展;名字从字典来,说明只在「?」里,装的扩展用清单的名字', async () => {
    setup()
    await mount()
    expect(screen.getAllByTestId('extension-row').map((el) => el.getAttribute('data-extension-id'))).toEqual(['auto-title', 'translate', 'timer', 'model-compare', 'mcp', 'code-stats'])
    expect(rowOf('translate').textContent).toContain(t('extension.translate.name'))
    expect(rowOf('translate').textContent).not.toContain(t('extension.translate.summary'))
    const tip = rowOf('translate').querySelector(`button[aria-label="${t('common.help')}"]`)!
    expect(tip).toBeTruthy()
    fireEvent.mouseOver(tip)
    expect((await screen.findByRole('tooltip')).textContent).toBe(t('extension.translate.summary'))
    expect(rowOf('auto-title').querySelector(`button[aria-label="${t('common.help')}"]`)).toBeNull()
    expect(rowOf('code-stats').textContent).toContain('代码统计')
    expect(screen.queryByText('DeepSeek')).toBeNull()
  })

  it('② 只有带 enabled 的行有开关;切了写那一节的 enabled', async () => {
    const { store } = setup()
    await mount()
    expect(rowOf('timer').querySelector('[role="switch"]')).toBeNull()
    expect(rowOf('mcp').querySelector('[role="switch"]')).toBeNull()
    const toggle = rowOf('translate').querySelector('[role="switch"]')!
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await act(async () => void fireEvent.click(toggle))
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(store.sections.translate!.value.enabled).toBe(true))
    expect(store.calls.patch.at(-1)).toEqual({ id: 'translate', patch: { enabled: true } })
  })

  it('③ 不正常才写状态', async () => {
    setup()
    await mount()
    expect(rowOf('auto-title').getAttribute('data-extension-condition')).toBe('paused')
    expect(rowOf('auto-title').textContent).toMatch(new RegExp(t('extensions.pausedUntil', { time: '__' }).split('__')[0]!))
    expect(rowOf('translate').getAttribute('data-extension-condition')).toBe('ok')
  })

  it('④ 进详情 → 焦点在返回钮;表单只画有名字的格;改一格失焦就写;返回后焦点回到那一行', async () => {
    const { store } = setup()
    await mount()
    await act(async () => void fireEvent.click(rowOf('auto-title').querySelector('[data-testid="extension-open"]')!))
    const back = await screen.findByTestId('extension-back')
    expect(document.activeElement).toBe(back)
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
    await act(async () => void fireEvent.click(back))
    await waitFor(() => expect(document.activeElement).toBe(rowOf('auto-title').querySelector('[data-testid="extension-open"]')))
  })

  it('⑤ 没有要设的说「没有要你设的」;连接器给一颗去连接器页的钮', async () => {
    setup()
    await mount()
    await act(async () => void fireEvent.click(rowOf('model-compare').querySelector('[data-testid="extension-open"]')!))
    await waitFor(() => expect(screen.getByTestId('extension-detail').textContent).toContain(t('extensions.nothingToSet')))
    await act(async () => void fireEvent.click(screen.getByTestId('extension-back')))
    await act(async () => void fireEvent.click(rowOf('mcp').querySelector('[data-testid="extension-open"]')!))
    expect(await screen.findByTestId('extension-open-connectors')).toBeTruthy()
  })
})
