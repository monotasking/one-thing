import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeFeed, fakeSettings } from '../../../data/next/__fixtures__/settings-fakes'
import { NextPermissionGrants } from '../../../data/next/permission-grants-next'
import { t } from '../../../i18n'
import { PermissionGrants } from '../PermissionGrants'

/**
 * 设置页「已授权」在新后端下(S4-c):节由数据层自述 —— 放过的命令(按工作目录分组,每条能删)、不问就用的连接器
 * (能改回先问)、新会话(一只开关)。旧后端那一节(应用级许可)不在。
 */

const holder = vi.hoisted(() => ({ grants: undefined as unknown }))
vi.mock('../../../data/permission-grants-source', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../data/permission-grants-source')>()),
  permissionGrantsBackend: () => holder.grants,
}))

function setup() {
  const store = fakeSettings({
    permissions: { value: { defaultYolo: false, commandRules: { '/Users/me/code/app': ['git status', 'ls'] } } },
    mcp: { value: { servers: [{ id: 'gh', name: 'GitHub', enabled: true, approval: 'auto', transport: 'stdio', command: 'x', args: [] }] } },
  })
  const feed = fakeFeed()
  const grants = new NextPermissionGrants({ settings: async () => store.settings, stream: () => feed.feed, has: () => true })
  holder.grants = grants
  return { store, grants }
}

afterEach(() => {
  cleanup()
  ;(holder.grants as NextPermissionGrants | undefined)?.close()
})

describe('PermissionGrants · 新后端', () => {
  it('三节:放过的命令按目录分组(组头是目录名)、不问就用的连接器、新会话;旧那一节不在', async () => {
    setup()
    await act(async () => void render(<PermissionGrants />))
    await waitFor(() => expect(screen.getByTestId('command-rule-group').textContent).toBe('app'))
    expect(screen.getByTestId('command-rule-group').getAttribute('data-workdir')).toBe('/Users/me/code/app')
    expect([...document.querySelectorAll('[data-command-rule]')].map((el) => el.getAttribute('data-command-rule'))).toEqual(['git status', 'ls'])
    expect(screen.getByText(t('permissions.commandsTitle'))).toBeTruthy()
    expect(await screen.findByText('GitHub')).toBeTruthy()
    expect(screen.getByText(t('permissions.newSessionsTitle'))).toBeTruthy()
    expect(screen.queryByText(t('permissions.hint'))).toBeNull()
  })

  it('删一条 → 当场没了、设置里也没了;改回先问 → 那一行没了、approval 写回 ask;开关写 defaultYolo', async () => {
    const { store } = setup()
    await act(async () => void render(<PermissionGrants />))
    await waitFor(() => expect(document.querySelectorAll('[data-command-rule]').length).toBe(2))
    await act(async () => void fireEvent.click(document.querySelector('[data-command-rule="ls"] [data-testid="command-rule-remove"]')!))
    expect(document.querySelector('[data-command-rule="ls"]')).toBeNull()
    await waitFor(() => expect(store.sections.permissions!.value.commandRules).toEqual({ '/Users/me/code/app': ['git status'] }))

    await waitFor(() => expect(screen.getByTestId('auto-connector-ask')).toBeTruthy())
    await act(async () => void fireEvent.click(screen.getByTestId('auto-connector-ask')))
    expect(screen.queryByTestId('auto-connector')).toBeNull()
    await waitFor(() => expect((store.sections.mcp!.value.servers as Array<{ approval: string }>)[0]!.approval).toBe('ask'))
    expect(await screen.findByText(t('permissions.connectorsEmpty'))).toBeTruthy()

    const yolo = screen.getByRole('switch', { name: t('permissions.defaultYolo') })
    await act(async () => void fireEvent.click(yolo))
    await waitFor(() => expect(store.sections.permissions!.value.defaultYolo).toBe(true))
  })
})
