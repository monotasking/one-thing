import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PermissionCard } from '../PermissionCard'
import type { PermissionAsk } from '../../../data/permission-ask'
import { t } from '../../../i18n'


const here = path.dirname(fileURLToPath(import.meta.url))

const ASK: PermissionAsk = {
  toolCallId: 'call-1',
  permissionId: 'req-1',
  title: 'Remove session content: session:s1',
  type: 'session_destructive',
  pattern: 'session:s1',
  alwaysScope: { scheme: 'session' },
  permissionQueued: false,
  canRespond: true,
}

function mount(over: Partial<PermissionAsk> = {}) {
  const onRespond = vi.fn()
  const view = render(<PermissionCard ask={{ ...ASK, ...over }} onRespond={onRespond} />)
  return { onRespond, view }
}

const keyNames = () => screen.queryAllByRole('button').map((el) => el.textContent)

describe('权限卡:五个键与它们各自的出现条件', () => {
  it('可授权 + alwaysScope 在场 = 五个键,第四键文案带 scheme', () => {
    mount()
    expect(keyNames()).toEqual([
      t('permission.allowOnce'),
      t('permission.allowSession'),
      t('permission.allowWorkdir'),
      t('permission.allowAlways', { app: 'session' }),
      t('permission.reject'),
    ])
    expect(
      screen
        .getByRole('button', { name: t('permission.allowAlways', { app: 'session' }) })
        .getAttribute('data-permission-always'),
    ).toBe('session')
  })

  it('**反证 ①**:`alwaysScope` 缺席 = 四个键,第四键整个不画', () => {
    mount({ alwaysScope: undefined })
    expect(keyNames()).toEqual([
      t('permission.allowOnce'),
      t('permission.allowSession'),
      t('permission.allowWorkdir'),
      t('permission.reject'),
    ])
    expect(screen.queryByTestId('permission-always')).toBeNull()
    expect(document.querySelector('[data-permission-always]')).toBeNull()
  })

  it('`capability_change`(核里永不可授)只剩「允许一次」与「拒绝」', () => {
    mount({ type: 'capability_change', alwaysScope: undefined })
    expect(keyNames()).toEqual([t('permission.allowOnce'), t('permission.reject')])
  })

  it('排队中:一个键都没有,只有一句实话', () => {
    mount({ permissionQueued: true, canRespond: false })
    expect(keyNames()).toEqual([])
    expect(screen.getByText(t('permission.queued'))).toBeTruthy()
  })

  it('已答:键全部收起,换成「等核心确认」那一句(允许 / 拒绝两句分得开)', () => {
    const { view } = mount({ canRespond: false, answered: 'always' })
    expect(keyNames()).toEqual([])
    expect(screen.getByText(t('permission.answeredAllow'))).toBeTruthy()
    view.rerender(
      <PermissionCard ask={{ ...ASK, canRespond: false, answered: 'reject' }} onRespond={vi.fn()} />,
    )
    expect(screen.getByText(t('permission.answeredReject'))).toBeTruthy()
  })

  it('点一下 = 一次应答,带的是这张卡的 toolCallId 与那一档', () => {
    const { onRespond } = mount()
    screen
      .getByRole('button', { name: t('permission.allowAlways', { app: 'session' }) })
      .click()
    expect(onRespond).toHaveBeenCalledWith('call-1', 'always')
  })
})

describe('权限卡:无障碍', () => {
  it('是一个说得出「在等什么」的 group', () => {
    mount()
    const group = screen.getByRole('group', {
      name: t('permission.waiting', { title: ASK.title }),
    })
    expect(group.getAttribute('data-permission-card')).toBe('call-1')
  })

  it('排队中说的是另一句(它不是在等这个人答)', () => {
    mount({ permissionQueued: true, canRespond: false })
    expect(
      screen.getByRole('group', { name: t('permission.queuedLabel', { title: ASK.title }) }),
    ).toBeTruthy()
  })

  it('接了响应链:根上带 `data-focus-scope="permission"`,owner = 这次调用', () => {
    mount()
    const root = document.querySelector('[data-focus-scope="permission"]')
    expect(root).toBeTruthy()
    expect(root?.getAttribute('data-permission-card')).toBe('call-1')
  })

  it('**一行焦点代码都没有**:零 keydown、零 `.focus()`(响应链 I2 / I3)', () => {
    const source = readFileSync(path.join(here, '..', 'PermissionCard.tsx'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    expect(source).not.toMatch(/addEventListener|onKeyDown|\.focus\(\)/)
  })
})

describe('权限卡:真机门那一屏**声明在册**', () => {
  it('`gate:a11y` 里有权限卡那一屏', () => {
    const gate = readFileSync(
      path.join(here, '..', '..', '..', '..', 'scripts', 'gate-a11y.mjs'),
      'utf8',
    )
    expect(gate).toContain('[data-permission-card]')
    expect(gate).toContain('权限卡')
  })
})
