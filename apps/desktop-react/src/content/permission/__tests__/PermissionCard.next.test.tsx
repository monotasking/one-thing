import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PermissionCard } from '../PermissionCard'
import type { PermissionAsk } from '../../../data/permission-ask'
import { t } from '../../../i18n'

/**
 * **新后端的卡**(S4-b 笔 10,`ask.toolAlways` 在场):同一只卡、同一排、同样的颜色与次序,只剩三颗 ——
 * 允许一次 / 工具给的那句「以后不问」(有才画)/ 拒绝。「本会话」「本工作目录」不画:新后端没有那两档记忆。
 *
 * 反证(派工令):把 `PermissionCard` 里 `grantable` 那一句的 `toolAlways === undefined &&` 拆掉 →
 * 「三颗键」那条当场红(效果类 `bash` 在旧策略表里是可授权的,两颗旧键会长回来)。
 */

const ASK: PermissionAsk = {
  toolCallId: 't1',
  permissionId: 'p1',
  title: 'echo hi',
  type: 'bash',
  permissionQueued: false,
  canRespond: true,
  toolAlways: { label: '`echo` 这类以后不问(本项目)' },
}

function mount(over: Partial<PermissionAsk> = {}) {
  const onRespond = vi.fn()
  const view = render(<PermissionCard ask={{ ...ASK, ...over }} onRespond={onRespond} />)
  return { onRespond, view }
}

const keyNames = () => screen.queryAllByRole('button').map((el) => el.textContent)

describe('新后端的权限卡:三颗键', () => {
  it('工具给了说法:允许一次 / 那句话 / 拒绝,次序与旧卡同;没有「本会话」「本工作目录」', () => {
    mount()
    expect(keyNames()).toEqual([t('permission.allowOnce'), '`echo` 这类以后不问(本项目)', t('permission.reject')])
    const always = screen.getByRole('button', { name: '`echo` 这类以后不问(本项目)' })
    expect(always.getAttribute('data-permission-decision')).toBe('always')
    // 那颗键不说 scheme(新后端没有命名空间许可)。
    expect(always.hasAttribute('data-permission-always')).toBe(false)
  })

  it('工具没给说法(alwaysLabel 为 null):只有允许一次与拒绝', () => {
    mount({ toolAlways: { label: null } })
    expect(keyNames()).toEqual([t('permission.allowOnce'), t('permission.reject')])
    expect(document.querySelector('[data-permission-decision="always"]')).toBeNull()
  })

  it('三颗键各答各的词:once / always / reject,带的是车道的键', () => {
    const { onRespond } = mount()
    screen.getByRole('button', { name: t('permission.allowOnce') }).click()
    screen.getByRole('button', { name: '`echo` 这类以后不问(本项目)' }).click()
    screen.getByRole('button', { name: t('permission.reject') }).click()
    expect(onRespond.mock.calls).toEqual([
      ['t1', 'once'],
      ['t1', 'always'],
      ['t1', 'reject'],
    ])
  })

  it('外观与旧卡同:允许一次是第一颗(落点)、拒绝在最后;效果那一格读的是旧效果类的字', () => {
    mount()
    const keys = screen.queryAllByRole('button')
    expect(keys[0]?.getAttribute('data-permission-decision')).toBe('once')
    expect(keys.at(-1)?.getAttribute('data-permission-decision')).toBe('reject')
    expect(screen.getByText(t('permission.effect.bash'))).toBeTruthy()
    expect(screen.getByRole('group', { name: t('permission.waiting', { title: 'echo hi' }) })).toBeTruthy()
  })

  it('答出去了等收尾:键收起,换成「已允许 / 已拒绝,等核心确认」', () => {
    const { view } = mount({ canRespond: false, answered: 'always' })
    expect(keyNames()).toEqual([])
    expect(screen.getByText(t('permission.answeredAllow'))).toBeTruthy()
    view.rerender(<PermissionCard ask={{ ...ASK, canRespond: false, answered: 'reject' }} onRespond={vi.fn()} />)
    expect(screen.getByText(t('permission.answeredReject'))).toBeTruthy()
  })
})
