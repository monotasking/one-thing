import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SentMessage } from '../message/SentMessage'
import { registerMessageSender, sentBody } from '../message-senders'
import { sentGist } from '../sent-words'

afterEach(cleanup)

describe('别的会话写来的消息', () => {
  it('给模型看的来路行不画,正文里自己的方括号留着', () => {
    expect(sentBody('[#T1「查资料」做完了;下面是它最后的回复]\n# 报告\n[链接](https://a.b)')).toBe('# 报告\n[链接](https://a.b)')
    expect(sentBody('[#T1 写给你]\n查到了')).toBe('查到了')
    expect(sentBody('[#T1「查资料」做完了;它没有写回复]')).toBe('')
    expect(sentBody('[链接](https://a.b) 在这')).toBe('[链接](https://a.b) 在这')
  })

  it('一行写明是谁和结果,点开才有全文', () => {
    const off = registerMessageSender({ available: () => true, Component: ({ senderId }) => <b>{`线程 ${senderId}`}</b>, Open: () => <button type="button">打开线程</button> })
    render(<SentMessage sessionId="s" messageId="m" writer={{ kind: 'session', id: 't1' }} at={0} text={'[#T1「查资料」办成了:找到三篇;下面是它最后的回复]\n**查到了**'} />)
    const head = screen.getByTestId('sent-message-head')
    expect(head.textContent).toContain('线程 t1')
    expect(head.textContent).toContain('找到三篇')
    expect(screen.queryByText('查到了')).toBeNull()
    fireEvent.click(head)
    expect(screen.getByText('查到了').tagName).toBe('STRONG')
    expect(screen.getByText('打开线程')).toBeTruthy()
    fireEvent.click(head)
    expect(screen.queryByText('查到了')).toBeNull()
    off()
  })

  it('一句话结果:线程写办成了什么或怎么停下的,后台命令写跑了什么', () => {
    const t = ((key: string, values?: { what?: string }) => `${key}|${values?.what ?? ''}`) as never
    const thread = { kind: 'session', id: 't1' } as const
    const task = { kind: 'task' } as const
    expect(sentGist(thread, '[#T1「查资料」出错停下了:额度用完了;它没有写回复]', t)).toBe('出错停下了:额度用完了')
    expect(sentGist(thread, '[#T1 写给你]\n**查到了** 三篇', t)).toBe('查到了 三篇')
    expect(sentGist(task, "[#1 cd /tmp/a && node x.mjs <<'E'\nimport y\nE 结束了:exit 0;输出用 read #1 读]", t)).toBe("chat.sent.callDone|node x.mjs <<'E'")
    expect(sentGist(task, '[#2 deep_search {"question":"入学要求… 结束了:深搜证据;输出用 read #2 读]', t)).toBe('chat.sent.callDone|入学要求…')
    expect(sentGist(task, '[#1 a 结束了:exit 1;输出用 read #1 读]\n[#2 b 结束了;输出用 read #2 读]', t)).toBe('chat.sent.callFailed|a; chat.sent.callDone|b')
  })
})
