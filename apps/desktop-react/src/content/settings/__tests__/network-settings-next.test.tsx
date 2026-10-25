import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NetworkSettings } from '../NetworkSettings'
import { resetNetworkSettings } from '../../../data/network-settings-source'
import { settleBackendKind } from '../../../platform/backend-kind'
import { t } from '../../../i18n'

/**
 * 同一只 `NetworkSettings`,连着新后端时(数据层挑 `data/next/network-settings-next.ts`):组件里没有新旧分支,
 * 只多了一格数据 —— 设置里从没存过、后端照环境变量出网时,状态那一行如实说出来;一改就以设置为准。
 */

interface ProxyState { source: 'environment' | 'settings'; enabled: boolean; url: string; bypass: string }
type ConnectivityCheck =
  | { ok: true; route: string; status: number; ms: number }
  | { ok: false; route: string; failure: string; status: number | null; detail: string | null; ms: number }

const backend = vi.hoisted(() => ({
  state: { source: 'environment', enabled: true, url: 'http://127.0.0.1:7890', bypass: 'localhost' } as ProxyState,
  check: { ok: true, route: 'environment', status: 204, ms: 12 } as ConnectivityCheck,
  sets: [] as Array<{ enabled: boolean; url?: string; bypass?: string }>,
}))

vi.mock('../../../data/next/next-connection', () => ({
  nextApi: async () => ({
    queries: {
      state: async () => backend.state,
      test: async () => backend.check,
    },
    commands: {
      set: async (input: { enabled: boolean; url?: string; bypass?: string }) => {
        backend.sets.push(input)
        backend.state = { source: 'settings', enabled: input.enabled, url: input.url ?? backend.state.url, bypass: input.bypass ?? backend.state.bypass }
        return backend.state
      },
    },
  }),
}))

beforeAll(() => { settleBackendKind('next') })
afterAll(() => { settleBackendKind('legacy') })
beforeEach(() => {
  vi.useFakeTimers()
  resetNetworkSettings()
  backend.state = { source: 'environment', enabled: true, url: 'http://127.0.0.1:7890', bypass: 'localhost' }
  backend.sets.length = 0
})
afterEach(() => {
  cleanup()
  resetNetworkSettings()
  vi.useRealTimers()
})

async function mount() {
  await act(async () => { render(<NetworkSettings />) })
}

describe('network proxy settings · 新后端', () => {
  it('从没存过:三格是后端启动时的环境变量,状态行说「正在使用环境变量里的代理」,能测连接', async () => {
    await mount()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
    expect((screen.getByLabelText(t('network.url')) as HTMLInputElement).value).toBe('http://127.0.0.1:7890')
    expect((screen.getByLabelText(t('network.bypass')) as HTMLInputElement).value).toBe('localhost')
    expect(screen.getByText(t('network.environmentStatus'))).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('network.test') })) })
    expect(screen.getByText(t('network.testSuccess'))).toBeTruthy()
  })

  it('关掉开关:当场存进设置(proxy.set),之后以设置为准、状态行回到「已保存」那一句', async () => {
    await mount()
    await act(async () => { fireEvent.click(screen.getByRole('switch')) })
    expect(backend.sets).toEqual([{ enabled: false, url: 'http://127.0.0.1:7890', bypass: 'localhost' }])
    expect(screen.getByText(t('network.disabledStatus'))).toBeTruthy()
    expect(screen.queryByText(t('network.environmentStatus'))).toBeNull()
  })

  it('测连接不通:说清是哪一种(连不上代理),底层错误码接在后面', async () => {
    backend.state = { source: 'settings', enabled: true, url: 'http://127.0.0.1:9', bypass: '' }
    backend.check = { ok: false, route: 'proxy', failure: 'proxy_unreachable', status: null, detail: 'ECONNREFUSED', ms: 3 }
    await mount()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('network.test') })) })
    expect(screen.getByRole('alert').textContent).toBe(`${t('network.testFailed')} · ${t('network.testProxyUnreachable')} · ECONNREFUSED`)
  })
})
