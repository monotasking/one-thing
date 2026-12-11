import { beforeEach, describe, expect, it } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { useMessageLocate } from '../use-message-locate'
import { useLocateMessage } from '../locate-message'
import { chatSources, useChatSourceOf } from '../../data/chat-source'
import { useExposeStore } from '../../expose/store'
import { useNotifyStore } from '../../services/notify-store'
import { useStageStore } from '../../stage/store'
import { initialStageState } from '../../stage/transitions'
import { translate } from '../../i18n'


const SESSION = 'os-provider'

function Harness({ sessionId = SESSION }: { sessionId?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const flashMessageId = useMessageLocate(sessionId, ref)
  const messages = useChatSourceOf(sessionId, (st) => st.messages)
  return (
    <div ref={ref} data-testid="scroller">
      <span data-testid="flash">{flashMessageId ?? ''}</span>
      {messages.map((message) => (
        <article key={message.id} data-message-id={message.id}>
          {message.id}
        </article>
      ))}
    </div>
  )
}

const folded = (...ids: string[]) => ids.map((id) => ({ id })) as never

const flashOf = (el: HTMLElement) => el.querySelector('[data-testid="flash"]')?.textContent ?? ''

const seedFold = (sessionId: string, patch: Record<string, unknown>) =>
  chatSources.ensure(sessionId).setState(patch as never)

beforeEach(() => {
  useStageStore.setState({ ...initialStageState, locale: 'zh' })
  useLocateMessage.getState().reset()
  useNotifyStore.setState({ items: [] })
  useExposeStore.setState({ currentSessionId: SESSION })
  chatSources.resetAll()
  seedFold(SESSION, { sessionId: SESSION, status: 'ready', messages: folded() })
})

describe('落到某条消息', () => {
  it('锚点在树上:滚过去并点亮,待办随之消掉', async () => {
    seedFold(SESSION, { messages: folded('m1', 'm2') })
    const { container } = render(<Harness />)
    act(() => useLocateMessage.getState().locateMessage(SESSION, 'm2'))
    await waitFor(() => expect(flashOf(container)).toBe('m2'))
    expect(useLocateMessage.getState().request).toBeNull()
    expect(useNotifyStore.getState().items.length).toBe(0)
  })

  it('折叠还没落地:待办等着,不误判成找不到', async () => {
    seedFold(SESSION, { sessionId: SESSION, status: 'loading', messages: folded() })
    const { container } = render(<Harness />)
    act(() => useLocateMessage.getState().locateMessage(SESSION, 'm2'))
    expect(useLocateMessage.getState().request).not.toBeNull()
    expect(useNotifyStore.getState().items.length).toBe(0)

    act(() => seedFold(SESSION, { status: 'ready', messages: folded('m1', 'm2') }))
    await waitFor(() => expect(flashOf(container)).toBe('m2'))
    expect(useLocateMessage.getState().request).toBeNull()
  })

  it('当前会话还没换过去:一格都不动(enterSession 还在路上)', () => {
    useExposeStore.setState({ currentSessionId: 'another' })
    seedFold('another', { sessionId: 'another', status: 'ready', messages: folded('m1') })
    render(<Harness sessionId="another" />)
    act(() => useLocateMessage.getState().locateMessage(SESSION, 'm1'))
    expect(useLocateMessage.getState().request).not.toBeNull()
    expect(useNotifyStore.getState().items.length).toBe(0)
  })

  it('折叠落地了锚点还是没有:如实报一句,不伪造一次跳转', async () => {
    seedFold(SESSION, { messages: folded('m1') })
    const { container } = render(<Harness />)
    act(() => useLocateMessage.getState().locateMessage(SESSION, 'gone'))
    await waitFor(() => expect(useNotifyStore.getState().items.length).toBe(1))
    expect(useNotifyStore.getState().items[0].title).toBe(translate('zh', 'search.messageGone'))
    expect(useNotifyStore.getState().items[0].source).toBe('search.open')
    expect(flashOf(container)).toBe('')
    expect(useLocateMessage.getState().request).toBeNull()
  })

  it('连点同一条:token 换了,于是高亮会重放一次', async () => {
    seedFold(SESSION, { messages: folded('m1') })
    const { container } = render(<Harness />)
    act(() => useLocateMessage.getState().locateMessage(SESSION, 'm1'))
    await waitFor(() => expect(flashOf(container)).toBe('m1'))
    const first = useLocateMessage.getState().request
    expect(first).toBeNull()

    act(() => useLocateMessage.getState().locateMessage(SESSION, 'm1'))
    await waitFor(() => expect(flashOf(container)).toBe('m1'))
    expect(useLocateMessage.getState().request).toBeNull()
  })

  it('办的过程里又点了另一行:后来那件不会被前一件的收尾抹掉', () => {
    seedFold(SESSION, { status: 'loading', messages: folded() })
    render(<Harness />)
    act(() => useLocateMessage.getState().locateMessage(SESSION, 'm1'))
    const first = useLocateMessage.getState().request!.token
    act(() => useLocateMessage.getState().locateMessage(SESSION, 'm2'))
    act(() => useLocateMessage.getState().settleLocate(first))
    expect(useLocateMessage.getState().request?.messageId).toBe('m2')
  })
})
