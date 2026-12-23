import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SentMessage } from '../message/SentMessage'
import { registerMessageSender, sentBody } from '../message-senders'

afterEach(cleanup)

describe('别的会话写来的消息', () => {
  it('给模型看的来路行不画,正文里自己的方括号留着', () => {
    expect(sentBody('[#T1「查资料」做完了;下面是它最后的回复]\n# 报告\n[链接](https://a.b)')).toBe('# 报告\n[链接](https://a.b)')
    expect(sentBody('[#T1 写给你]\n查到了')).toBe('查到了')
    expect(sentBody('[#T1「查资料」做完了;它没有写回复]')).toBe('')
    expect(sentBody('[链接](https://a.b) 在这')).toBe('[链接](https://a.b) 在这')
  })

  it('有正文画正文;没写回复时画它怎么停下的', () => {
    const off = registerMessageSender({ available: () => true, Component: ({ senderId }) => <b>{`线程 ${senderId}`}</b> })
    const { rerender } = render(<SentMessage sessionId="s" messageId="m" senderId="t1" text={'[#T1 写给你]\n**查到了**'} />)
    expect(screen.getByText('线程 t1')).toBeTruthy()
    expect(screen.getByText('查到了').tagName).toBe('STRONG')
    rerender(<SentMessage sessionId="s" messageId="m" senderId="t1" text="[#T1「查资料」出错停下了:额度用完了;它没有写回复]" />)
    expect(screen.getByTestId('sent-message').textContent).toContain('出错停下了:额度用完了')
    off()
  })
})
