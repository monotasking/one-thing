import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Field, useFieldControlProps } from '../Field'
import { HelpTip } from '../HelpTip'
import { TOOLTIP_DELAY_MS } from '../../components/motion'
import { focusTree } from '../../focus/registry'

/**
 * 「?」说明件(10-26 文案规矩):解释不摆在界面上,只在悬停 / 聚焦时浮出。
 * 钉三件事:平时屏上只有那枚「?」、没有解释的字;悬停够久浮出解释;Field 给了 `help` 才画它,没给一个节点都不多。
 */
beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  focusTree.reset()
})

function Control() {
  return <input {...useFieldControlProps()} />
}

describe('HelpTip', () => {
  it('平时只有一枚可聚焦的「?」,解释不在屏上;悬停够久才浮出', () => {
    render(<HelpTip content="中转站给的地址填在这里" />)
    const button = screen.getByRole('button')
    expect(screen.queryByText('中转站给的地址填在这里')).toBe(null)
    fireEvent.mouseOver(button)
    act(() => void vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
    expect(screen.getByRole('tooltip').textContent).toBe('中转站给的地址填在这里')
  })

  it('Field 给了 help:标签那一行多一枚「?」;没给:一个节点都不多', () => {
    const { container, rerender } = render(
      <Field label="服务地址" help="中转站给的地址填在这里">
        <Control />
      </Field>,
    )
    expect(container.querySelectorAll('button')).toHaveLength(1)
    expect(screen.getByLabelText('服务地址').tagName).toBe('INPUT')
    rerender(
      <Field label="服务地址">
        <Control />
      </Field>,
    )
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })
})
