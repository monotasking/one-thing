import type { ContractClient } from '@onething/client-next/client-next-client'
import type { ComputerContract, ComputerPermissions, ComputerStatus } from '@onething/contract/computer'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeFeed, fakeSettings } from '../../../data/next/__fixtures__/settings-fakes'
import { NextComputerSettings } from '../../../data/next/computer-settings-next'
import { t } from '../../../i18n'
import { ComputerSettings } from '../ComputerSettings'


const holder = vi.hoisted(() => ({ backend: undefined as unknown }))
vi.mock('../../../data/computer-settings-source', () => ({ computerSettingsBackend: () => holder.backend }))

const STATUS: ComputerStatus = {
  enabled: true,
  miniWindow: true,
  liveView: true,
  screenCursor: false,
  driver: 'auto',
  activeDriver: 'cua',
  drivers: [
    { id: 'cua', name: 'Cua Driver', priority: 40, available: true, reason: null },
    { id: 'codex', name: 'Codex 电脑操控', priority: 30, available: false, reason: '没装 ChatGPT.app' },
  ],
  holder: null,
  alwaysView: ['notes'],
  alwaysAct: [],
  conflicts: ['mcp.servers 里的 cu 也连着 Codex 电脑操控,两只客户端会同时占着那些 app'],
}

function setup(permissions: ComputerPermissions | null) {
  const revoked: string[] = []
  let current = STATUS
  let requested = 0
  const computer = {
    queries: { status: async () => ({ status: current }), apps: async () => ({ apps: [{ name: 'WeChat', bundleId: 'com.tencent.xinWeChat', running: true }] }), permissions: async () => ({ permissions: requested > 0 && permissions ? { ...permissions, accessibility: true, screenRecording: true } : permissions }) },
    commands: {
      requestPermissions: async () => {
        requested += 1
        return { permissions }
      },
      revoke: async ({ app }: { app: string }) => {
        revoked.push(app)
        current = { ...current, alwaysView: current.alwaysView.filter((one) => one !== app) }
        return { status: current }
      },
    },
  } as unknown as ContractClient<ComputerContract>
  const store = fakeSettings({ computer: { value: { enabled: true, driver: 'auto', allowSystemSettings: false } } })
  const feed = fakeFeed()
  const backend = new NextComputerSettings({ computer: async () => computer, settings: async () => store.settings, stream: () => feed.feed })
  holder.backend = backend
  return { store, revoked, requested: () => requested }
}

afterEach(() => {
  cleanup()
  ;(holder.backend as NextComputerSettings | undefined)?.close()
})

describe('设置页 · 电脑操控', () => {
  it('auto 下第一家可用的标「在用」,不可用的照答原因;权限两行记在 CuaDriver.app 名下;冲突提示画出来', async () => {
    setup({ driver: 'cua', driverName: 'Cua Driver', grantee: 'CuaDriver.app', accessibility: true, screenRecording: false, background: null, problem: null, canRequest: false })
    await act(async () => void render(<ComputerSettings />))
    await waitFor(() => expect(document.querySelectorAll('[data-testid="computer-driver"]').length).toBe(2))
    expect(document.querySelector('[data-driver="cua"]')?.getAttribute('data-in-use')).toBe('true')
    expect(document.querySelector('[data-driver="codex"]')?.textContent).toContain('没装 ChatGPT.app')
    await waitFor(() => expect(document.querySelectorAll('[data-testid="computer-permission"]').length).toBe(2))
    expect([...document.querySelectorAll('[data-testid="computer-permission"]')].map((el) => el.getAttribute('data-granted'))).toEqual(['true', 'false'])
    expect(screen.getByText(t('computerSettings.grantee', { app: 'CuaDriver.app' }))).toBeTruthy()
    expect(screen.getByTestId('computer-conflicts').textContent).toContain('Codex')
    expect(screen.queryByTestId('computer-permissions-request')).toBeNull()
    expect(screen.queryByTestId('computer-background')).toBeNull()
  })

  it('onething 自带驱动:没给全时有「请求授权」,按下走 requestPermissions 再重读,都给了按钮就收起', async () => {
    const { requested } = setup({ driver: 'onething', driverName: 'onething 自带', grantee: 'onething', accessibility: false, screenRecording: false, background: 'public', problem: null, canRequest: true })
    await act(async () => void render(<ComputerSettings />))
    expect(await screen.findByText(t('computerSettings.grantee', { app: 'onething' }))).toBeTruthy()
    expect(screen.getByTestId('computer-background').getAttribute('data-background')).toBe('public')
    expect(screen.getByTestId('computer-background').textContent).toContain(t('computerSettings.backgroundPublic'))
    await act(async () => void fireEvent.click(await screen.findByTestId('computer-permissions-request')))
    expect(requested()).toBe(1)
    await waitFor(() => expect([...document.querySelectorAll('[data-testid="computer-permission"]')].map((el) => el.getAttribute('data-granted'))).toEqual(['true', 'true']))
    expect(screen.queryByTestId('computer-permissions-request')).toBeNull()
  })

  it('驱动自己管权限时说一句;撤销一个 app 当场没了;开关写 computer 那一节', async () => {
    const { store, revoked } = setup({ driver: 'codex', driverName: 'Codex 电脑操控', grantee: null, accessibility: null, screenRecording: null, background: null, problem: null, canRequest: false })
    await act(async () => void render(<ComputerSettings />))
    expect(await screen.findByTestId('computer-permissions-self')).toBeTruthy()
    await waitFor(() => expect(document.querySelector('[data-app="notes"]')).toBeTruthy())
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: t('computerSettings.granted.revoke', { app: 'notes' }) })))
    expect(document.querySelector('[data-app="notes"]')).toBeNull()
    expect(revoked).toEqual(['notes'])
    await act(async () => void fireEvent.click(screen.getByRole('switch', { name: t('computerSettings.allowSystemSettings') })))
    await waitFor(() => expect(store.sections.computer!.value.allowSystemSettings).toBe(true))
  })

  it('「不许操控」名单:输入回车加一个、重复的不加、按叉删掉,都写回 computer 那一节', async () => {
    const { store } = setup(null)
    await act(async () => void render(<ComputerSettings />))
    expect(await screen.findByTestId('computer-never-empty')).toBeTruthy()
    const input = screen.getByTestId('computer-never-input')
    await act(async () => void fireEvent.change(input, { target: { value: ' 微信 ' } }))
    await act(async () => void fireEvent.keyDown(input, { key: 'Enter' }))
    await waitFor(() => expect(store.sections.computer!.value.neverApps).toEqual(['微信']))
    expect(document.querySelector('[data-testid="computer-never-app"][data-app="微信"]')).toBeTruthy()
    await act(async () => void fireEvent.change(input, { target: { value: '微信' } }))
    expect((screen.getByTestId('computer-never-add') as HTMLButtonElement).disabled).toBe(true)
    await waitFor(() => expect(document.querySelector('datalist option[value="WeChat"]')).toBeTruthy())
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: t('computerSettings.never.remove', { app: '微信' }) })))
    await waitFor(() => expect(store.sections.computer!.value.neverApps).toEqual([]))
  })

  it('没有可用的驱动:权限那一节说没有可查的', async () => {
    setup(null)
    await act(async () => void render(<ComputerSettings />))
    expect(await screen.findByTestId('computer-permissions-none')).toBeTruthy()
  })
})
