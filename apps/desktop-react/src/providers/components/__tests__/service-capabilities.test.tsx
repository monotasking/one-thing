import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useStageStore } from '../../../stage/store'
import { CredentialPool } from '../CredentialPool'
import { OAuthCard } from '../OAuthCard'
import { AuthFlowScreen } from '../AuthFlowScreen'
import { ProviderDetail } from '../ProviderDetail'
import { IDLE_AUTH_FLOW } from '../../auth'
import type { PoolView } from '../../projection'
import type { ProviderFamilyView, ProviderMode } from '../../types'

/**
 * 旧页那几件在新后端那一块面里**按能力画**(S4-c):一口不交那一项就不画,多交一口多画一项。旧页五口全交,
 * 画面逐字照旧(那一半由 `batch2-ui.test.tsx` 等存量用例守着);这里守新后端那一侧的形。
 */

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
})

const POOL: PoolView = {
  rows: [
    { id: 'k1', ordinal: 1, label: '主', authType: 'apiKey', preview: '••••0001', source: 'user', cooling: false, disabled: true, inUse: false },
    { id: 'k2', ordinal: 2, label: '', authType: 'apiKey', preview: '••••0002', source: 'user', cooling: false, disabled: false, inUse: true },
  ],
  policy: '',
  policyUnavailable: false,
}

describe('CredentialPool 只收新后端有的那几口', () => {
  it('菜单里只有停用 / 启用、查余额、删除;没有换密钥、改备注、上下移,没有铅笔与轮换选择器;停用的行变淡写「已停用」,正在用的那把标出来', () => {
    const onSetDisabled = vi.fn()
    const onCheckBalance = vi.fn()
    render(
      <CredentialPool
        providerId="acme"
        pool={POOL}
        busy={false}
        onAdd={vi.fn()}
        onRemove={vi.fn()}
        onSetDisabled={onSetDisabled}
        onCheckBalance={onCheckBalance}
        balanceOf={(id) => (id === 'k2' ? '余额 ¥9' : null)}
      />,
    )
    expect(screen.queryByText('轮换策略')).toBeNull()
    expect(screen.queryByLabelText('给第 1 条换一把密钥')).toBeNull()
    expect(screen.getByTestId('pool-row-k1').getAttribute('data-disabled')).toBe('true')
    expect(screen.getByTestId('pool-row-k1').className).toMatch(/rowDisabled/)
    expect(screen.getByTestId('pool-row-k1').textContent).toContain('已停用')
    expect(screen.getByTestId('pool-row-k2').textContent).toContain('正在用')
    expect(screen.getByTestId('pool-row-k2').textContent).toContain('余额 ¥9')

    fireEvent.click(screen.getByTestId('pool-row-menu-k1'))
    const items = screen.getAllByRole('menuitem').map((item) => item.textContent)
    expect(items).toEqual(['启用', '查余额', '删除…'])
    fireEvent.click(screen.getByTestId('pool-row-toggle-k1'))
    expect(onSetDisabled).toHaveBeenCalledWith('k1', false)
    fireEvent.click(screen.getByTestId('pool-row-menu-k2'))
    fireEvent.click(screen.getByTestId('pool-row-balance-k2'))
    expect(onCheckBalance).toHaveBeenCalledWith('k2')
  })

  it('这一家查不了余额就不画「查余额」;那一行自己在写时它的 ⋯ 禁灰', () => {
    render(<CredentialPool providerId="acme" pool={POOL} busy={false} onAdd={vi.fn()} onRemove={vi.fn()} onSetDisabled={vi.fn()} rowBusy={(id) => id === 'k1'} />)
    expect((screen.getByTestId('pool-row-menu-k1') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('pool-row-menu-k2'))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['停用', '删除…'])
  })
})

describe('CredentialPool 新后端补齐的那几口:换密钥、改备注、上下移,与出错那一句', () => {
  const now = Date.now()
  const pool: PoolView = {
    rows: [
      { id: 'k1', ordinal: 1, label: '主', authType: 'apiKey', preview: '••••0001', source: 'user', cooling: false, disabled: false, inUse: false, failure: { fault: 'quota', at: now - 3 * 60_000 - 1_000 } },
      { id: 'k2', ordinal: 2, label: '', authType: 'apiKey', preview: '••••0002', source: 'user', cooling: false, disabled: false, inUse: true },
    ],
    policy: '',
    policyUnavailable: false,
  }

  it('菜单五组都在:换一把密钥、改备注名、上移 / 下移(到顶的上移禁灰)、停用、查余额、删除;出过错的那一行写「额度用完 · 3 分钟前」,正在用的标在第二把', () => {
    const onMove = vi.fn()
    render(<CredentialPool providerId="acme" pool={pool} busy={false} onAdd={vi.fn()} onRemove={vi.fn()} onReplace={vi.fn()} onRelabel={vi.fn()} onMove={onMove} onSetDisabled={vi.fn()} onCheckBalance={vi.fn()} />)
    expect(screen.getByTestId('pool-row-failure-k1').textContent).toBe(' · 额度用完 · 3 分钟前')
    expect(screen.queryByTestId('pool-row-failure-k2')).toBeNull()
    expect(screen.getByTestId('pool-row-k2').getAttribute('data-in-use')).toBe('true')
    expect(screen.getByLabelText('给第 1 条换一把密钥')).toBeTruthy()
    fireEvent.click(screen.getByTestId('pool-row-menu-k1'))
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['换一把密钥…', '改备注名…', '上移', '下移', '停用', '查余额', '删除…'])
    expect(items.map((item) => item.getAttribute('aria-disabled') === 'true' || (item as HTMLButtonElement).disabled === true)).toEqual([false, false, true, false, false, false, false])
    fireEvent.click(screen.getByText('下移'))
    expect(onMove).toHaveBeenCalledWith('k1', 1)
  })

  it('换密钥:输入条里打新值、点保存 → onReplace(这一条, 新值);改备注:onRelabel(这一条, 新备注)', () => {
    const onReplace = vi.fn()
    const onRelabel = vi.fn()
    render(<CredentialPool providerId="acme" pool={pool} busy={false} onAdd={vi.fn()} onRemove={vi.fn()} onReplace={onReplace} onRelabel={onRelabel} onMove={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('给第 1 条换一把密钥'))
    fireEvent.change(screen.getByPlaceholderText('粘贴新的密钥'), { target: { value: 'sk-new-0009' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onReplace).toHaveBeenCalledWith('k1', 'sk-new-0009')
    expect(screen.queryByPlaceholderText('粘贴新的密钥')).toBeNull()
    fireEvent.click(screen.getByTestId('pool-row-menu-k2'))
    fireEvent.click(screen.getByText('改备注名…'))
    fireEvent.change(screen.getByLabelText('改第 2 条的备注名'), { target: { value: '备用' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(onRelabel).toHaveBeenCalledWith('k2', '备用')
  })
})

describe('OAuthCard:账号那一行名字下面那一句', () => {
  it('noteOf 给了就画在名字下面;要重新登录的那一行只说要重新登录', () => {
    const accounts = [{ entryId: 'o1', label: 'a@b.c', email: 'a@b.c', isExpired: false }, { entryId: 'o2', label: 'd@e.f', email: 'd@e.f', isExpired: true }]
    render(
      <OAuthCard status={{ success: true, providerId: 'plan', isLoggedIn: true, accounts }} flow={IDLE_AUTH_FLOW} onSignIn={vi.fn()} onReauth={vi.fn()} onCode={vi.fn()} onSubmitCode={vi.fn()} onCancel={vi.fn()} onOpenAuthPage={vi.fn()} onSignOut={vi.fn()} onLogout={vi.fn()} noteOf={() => '额度用完 · 刚刚'} />,
    )
    expect(screen.getByTestId('oauth-account-note-o1').textContent).toBe('额度用完 · 刚刚')
    expect(screen.queryByTestId('oauth-account-note-o2')).toBeNull()
  })
})

describe('OAuthCard:退出登录与删除账号分成两项', () => {
  const status = { success: true, providerId: 'plan', isLoggedIn: true, accounts: [{ entryId: 'o1', label: 'a@b.c', email: 'a@b.c', isExpired: false }] }

  it('给了 onLogout:菜单里「退出登录」与「删除这个账号」两项,没有上下移;删除走行内确认', () => {
    const onLogout = vi.fn()
    const onSignOut = vi.fn()
    render(
      <OAuthCard status={status} flow={IDLE_AUTH_FLOW} onSignIn={vi.fn()} onReauth={vi.fn()} onCode={vi.fn()} onSubmitCode={vi.fn()} onCancel={vi.fn()} onOpenAuthPage={vi.fn()} onSignOut={onSignOut} onLogout={onLogout} />,
    )
    fireEvent.click(screen.getByLabelText('a@b.c 的更多动作'))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['重新授权', '退出登录', '删除这个账号'])
    fireEvent.click(screen.getByTestId('oauth-account-logout-o1'))
    expect(onLogout).toHaveBeenCalledWith('o1')
    fireEvent.click(screen.getByLabelText('a@b.c 的更多动作'))
    fireEvent.click(screen.getByTestId('oauth-account-remove-o1'))
    fireEvent.click(screen.getByRole('button', { name: '删除这个账号' }))
    expect(onSignOut).toHaveBeenCalledWith('o1')
  })

  it('要重新登录的那一行:写「要重新登录」,常驻一颗「重新登录」', () => {
    const expired = { ...status, isLoggedIn: false, accounts: [{ ...status.accounts[0]!, isExpired: true }] }
    const onReauth = vi.fn()
    render(
      <OAuthCard status={expired} flow={IDLE_AUTH_FLOW} onSignIn={vi.fn()} onReauth={onReauth} onCode={vi.fn()} onSubmitCode={vi.fn()} onCancel={vi.fn()} onOpenAuthPage={vi.fn()} onSignOut={vi.fn()} onLogout={vi.fn()} />,
    )
    expect(screen.getByTestId('oauth-account-o1').textContent).toContain('要重新登录')
    fireEvent.click(screen.getByTestId('oauth-account-relogin-o1'))
    expect(onReauth).toHaveBeenCalledWith('o1')
  })
})

describe('AuthFlowScreen:浏览器回调流另给一条贴地址的退路', () => {
  it('callbackPaste 在:多一句说明与一格贴地址的框,提交走 onSubmitCode;不在:没有这一格', () => {
    const onSubmitCode = vi.fn()
    const flow = { ...IDLE_AUTH_FLOW, kind: 'browser' as const, flowId: 'f1', callbackPaste: true as const, code: 'http://127.0.0.1/callback?code=x', browser: { authUrl: 'http://127.0.0.1:9/authorize' } }
    const { rerender } = render(<AuthFlowScreen flow={flow} onOpen={vi.fn()} onCode={vi.fn()} onSubmitCode={onSubmitCode} onCancel={vi.fn()} onRetry={vi.fn()} />)
    expect(screen.getByText('浏览器没跳回来?把它地址栏里的地址贴到这里。')).toBeTruthy()
    fireEvent.click(screen.getByTestId('auth-flow-callback-submit'))
    expect(onSubmitCode).toHaveBeenCalledTimes(1)
    const { callbackPaste: _omit, ...plain } = flow
    rerender(<AuthFlowScreen flow={plain} onOpen={vi.fn()} onCode={vi.fn()} onSubmitCode={onSubmitCode} onCancel={vi.fn()} onRetry={vi.fn()} />)
    expect(screen.queryByTestId('auth-flow-callback-input')).toBeNull()
  })
})

describe('ProviderDetail:没有「启用这一家」这件事就不画那颗开关', () => {
  it('enabled / onToggleEnabled 缺席:头上没有开关;两种接法照旧画分段器', () => {
    const mode: ProviderMode = { providerId: 'acme', kind: 'api', name: 'Acme', requiresApiKey: true, requiresOAuth: false, defaultBaseUrl: '' }
    const family: ProviderFamilyView = { id: 'acme', label: 'Acme', group: 'cloud', modes: [mode], description: '', custom: false }
    render(
      <ProviderDetail
        family={family}
        mode={mode}
        tabs={[
          { providerId: 'acme', kind: 'api', label: { key: 'providers.modeApi' }, state: { key: 'providers.factConfigured' } },
          { providerId: 'plan', kind: 'subscription', label: { key: 'providers.factRaw', vars: { text: '订阅' } }, state: { key: 'providers.factSignedOut' } },
        ]}
        onSelectMode={vi.fn()}
      />,
    )
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['API 密钥 · 已配置', '订阅 · 未登录'])
  })
})
