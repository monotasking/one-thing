import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ExtensionNotice } from '../ExtensionNotice'

afterEach(cleanup)

describe('回答下面写明扩展做了什么', () => {
  it('换了模型:用了什么、谁换的、原来是什么;没生效的列出名字', () => {
    render(<ExtensionNotice marks={{ modelSwap: { model: '便宜的', by: '省钱', instead: '贵的' }, inactive: ['慢的', '坏的'] }} />)
    for (const part of ['便宜的', '省钱', '贵的']) expect(screen.getByTestId('chat-model-swap').textContent).toContain(part)
    for (const part of ['慢的', '坏的']) expect(screen.getByTestId('chat-extension-inactive').textContent).toContain(part)
  })

  it('没换就没有那一行', () => {
    render(<ExtensionNotice marks={{ inactive: ['慢的'] }} />)
    expect(screen.queryByTestId('chat-model-swap')).toBeNull()
  })
})
