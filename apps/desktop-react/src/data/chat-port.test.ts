import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFileToken } from '@shared/prompts/prompt-references'
import { buildMessageContent } from '../../../../packages/backend/agent-loop/agent-loop'
import type { MessageAttachment } from '@shared/ipc/chat'
import { SESSION_COMMAND_TYPES } from '@shared/events/session-commands'
import { createMemoryTransport, createOnethingClient } from '@onething/backend-client'
import type { RpcRequest } from '@shared/ipc/rpc'


const transport = createMemoryTransport({
  handlers: {
    'sessionEvents.listRaw': () => ({ events: [] }),
    'sessionEvents.readBlob': () => ({}),
    'session-command.emit': () => ({ success: true }),
  },
})
const connectionListeners = new Set<(state: 'open' | 'retrying') => void>()
transport.onConnectionChange = callback => {
  connectionListeners.add(callback)
  return () => void connectionListeners.delete(callback)
}
const client = createOnethingClient({ transport })

vi.mock('../platform/connection', () => ({
  whenConnected: async () => undefined,
  onethingClient: async () => client,
}))

const { chatPort, configureChatPort } = await import('./chat-port')
const { configureBrowserPort } = await import('./browser-port')
const { resetBrowserSource } = await import('./browser-source')

const PAGE_TAB = {
  id: 't1',
  url: 'https://example.test/a',
  title: 'Example',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  active: true,
  profile: 'default',
}
let browserReads: string[] = []
function browserPortSpy(over: { pageText?: string; reads?: string[] } = {}) {
  browserReads = over.reads ?? []
  return {
    ready: () => Promise.resolve(undefined),
    read: (_ref: string, name: string) => {
      browserReads.push(name)
      if (name === 'tabs') {
        return Promise.resolve({ kind: 'ok' as const, value: { tabs: [PAGE_TAB], activeId: 't1' } })
      }
      return Promise.resolve({
        kind: 'ok' as const,
        value: { title: PAGE_TAB.title, url: PAGE_TAB.url, text: over.pageText ?? '' },
      })
    },
    do: () => Promise.resolve({ kind: 'ok' as const, text: '' }),
    onResourceEvent: () => () => undefined,
    nativeView: undefined,
  }
}

configureChatPort(undefined)

let watermark = 0
function callsSince(): readonly RpcRequest[] {
  return transport.calls.slice(watermark)
}
function emittedEnvelopes(): unknown[] {
  return callsSince()
    .filter(call => call.domain === 'session-command' && call.method === 'emit')
    .map(call => call.payload)
}

beforeEach(() => {
  watermark = transport.calls.length
  resetBrowserSource()
})

afterAll(() => {
  configureChatPort(undefined)
  configureBrowserPort(undefined)
  resetBrowserSource()
})

describe('sendMessage:正文逐字过去,端口不改一个字', () => {
  it.each([
    ['photo.PNG', 'image/png', 'image'],
    ['photo.jpg', 'image/jpeg', 'image'],
    ['photo.jpeg', 'image/jpeg', 'image'],
    ['photo.webp', 'image/webp', 'image'],
    ['photo.gif', 'image/gif', 'image'],
    ['report.PDF', 'application/pdf', 'document'],
    ['unknown.bin', 'application/octet-stream', 'file'],
    ['png', 'application/octet-stream', 'file'],
  ])('空 MIME 的 %s 按扩展名保留模型输入类型', async (fileName, mimeType, mediaType) => {
    const port = await chatPort()
    await port.sendMessage('s1', '', undefined, [new File([new Uint8Array([0, 128, 255])], fileName)])
    const envelope = emittedEnvelopes()[0] as { command: { content: string; attachments: MessageAttachment[] } }
    expect(envelope.command.attachments[0]).toMatchObject({ fileName, mimeType, mediaType, base64Data: 'AID/' })
    expect(buildMessageContent(envelope.command)).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: mediaType === 'image' ? 'image' : 'file' }),
    ]))
  })

  it('文件自带 MIME 时尊重原值,不被扩展名覆盖', async () => {
    const port = await chatPort()
    await port.sendMessage('s1', '', undefined, [new File(['PDF bytes'], 'renamed.png', { type: 'application/pdf' })])
    const envelope = emittedEnvelopes()[0] as { command: { attachments: MessageAttachment[] } }
    expect(envelope.command.attachments[0]).toMatchObject({ mimeType: 'application/pdf', mediaType: 'document' })
  })

  it('文件字节和图片按既有附件契约落进命令,允许只有附件', async () => {
    const port = await chatPort()
    const text = new File(['真实内容 {{file:/not-a-reference}}'], 'note.txt', { type: 'text/plain' })
    const image = new File([new Uint8Array([0, 128, 255])], 'shot.png', { type: 'image/png' })
    await port.sendMessage('s1', '', 'user-id', [text, image])
    expect(emittedEnvelopes()).toEqual([{
      sessionId: 's1',
      command: {
        type: SESSION_COMMAND_TYPES.SEND_MESSAGE,
        content: '',
        messageId: 'user-id',
        attachments: [
          { id: expect.any(String), fileName: 'note.txt', mimeType: 'text/plain', size: text.size,
            mediaType: 'file', base64Data: Buffer.from('真实内容 {{file:/not-a-reference}}').toString('base64') },
          { id: expect.any(String), fileName: 'shot.png', mimeType: 'image/png', size: 3,
            mediaType: 'image', base64Data: 'AID/' },
        ],
      },
    }])
    const envelope = emittedEnvelopes()[0] as { command: { content: string; attachments: MessageAttachment[] } }
    const modelContent = buildMessageContent(envelope.command)
    expect(modelContent).toEqual(expect.arrayContaining([
      { type: 'text', text: expect.stringContaining('真实内容 {{file:/not-a-reference}}') },
      { type: 'image', image: 'data:image/png;base64,AID/' },
    ]))
  })

  it('原文件与页面引用一起发送,互不覆盖', async () => {
    configureBrowserPort(browserPortSpy({ pageText: '页面内容' }))
    const port = await chatPort()
    await port.sendMessage('s1', '比较 {{page:t1}}', undefined, [new File(['file'], 'note.txt')])
    const envelope = emittedEnvelopes()[0] as { command: { attachments: Array<Record<string, unknown>> } }
    expect(envelope.command.attachments).toHaveLength(2)
    expect(envelope.command.attachments[0]).toMatchObject({ fileName: 'note.txt', base64Data: 'ZmlsZQ==' })
    expect(envelope.command.attachments[1]).toMatchObject({ sourceUrl: PAGE_TAB.url, excerpt: '页面内容' })
  })

  it('读文件失败时整条消息不发送,错误交给发送失败/重试流程', async () => {
    const read = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementationOnce(function (this: FileReader) {
      this.dispatchEvent(new ProgressEvent('error'))
    })
    try {
      const port = await chatPort()
      await expect(port.sendMessage('s1', '看看附件', undefined, [new File(['x'], 'broken.txt')]))
        .rejects.toThrow('无法读取附件「broken.txt」')
      expect(emittedEnvelopes()).toEqual([])
    } finally {
      read.mockRestore()
    }
  })

  it('草稿出口交来的 `@<绝对路径>` 原样落进信封', async () => {
    const port = await chatPort()
    await port.sendMessage('s1', '读一下 @/repo/src/a.ts 这个文件')

    expect(emittedEnvelopes()).toEqual([
      {
        sessionId: 's1',
        command: {
          type: SESSION_COMMAND_TYPES.SEND_MESSAGE,
          content: '读一下 @/repo/src/a.ts 这个文件',
        },
      },
    ])
  })

  it('万一有 `{{file:…}}` 走到这一口,端口**不**替它展开(全壳只有一处展开)', async () => {
    const port = await chatPort()
    await port.sendMessage('s1', `读一下 ${createFileToken('/repo/src/a.ts')}`)
    expect((emittedEnvelopes()[0] as { command: { content: string } }).command.content).toBe(
      '读一下 {{file:/repo/src/a.ts}}',
    )
  })

  it('`messageId` 原样落进信封', async () => {
    const port = await chatPort()
    await port.sendMessage('s1', '发一句', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
    expect(emittedEnvelopes()).toEqual([
      {
        sessionId: 's1',
        command: {
          type: SESSION_COMMAND_TYPES.SEND_MESSAGE,
          content: '发一句',
          messageId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        },
      },
    ])
  })

  it('没给 `messageId` 时**这一格根本不出现** —— 缺席 = 引擎自己铸', async () => {
    const port = await chatPort()
    await port.sendMessage('s1', '发一句')
    expect('messageId' in (emittedEnvelopes()[0] as { command: object }).command).toBe(false)
  })

  it('花括号原样留着 —— 这一口从来不是一次「清洗」', async () => {
    const port = await chatPort()
    await port.sendMessage('s1', '把 {{ 这种花括号 }} 原样留着')
    expect((emittedEnvelopes()[0] as { command: { content: string } }).command.content).toBe(
      '把 {{ 这种花括号 }} 原样留着',
    )
  })


  it('没有 `{{page:` 时这一步整个不发生 —— 绝大多数消息的出站路一发往返都不多', async () => {
    configureBrowserPort(browserPortSpy({ reads: [] }))
    const port = await chatPort()
    await port.sendMessage('s1', '读一下 @/repo/a.ts')
    expect(browserReads).toEqual([])
  })

  it('`{{page:…}}` 剥出正文、折成一件带出处的附件;正文不进 `content`', async () => {
    configureBrowserPort(browserPortSpy({ pageText: '这一页的正文' }))
    const port = await chatPort()
    await port.sendMessage('s1', '总结 {{page:t1}} 谢谢')

    const envelope = emittedEnvelopes()[0] as {
      command: { content: string; attachments?: Array<Record<string, unknown>> }
    }
    expect(envelope.command.content).toBe('总结 谢谢')
    expect(envelope.command.attachments?.length).toBe(1)
    expect(envelope.command.attachments?.[0]?.sourceUrl).toBe('https://example.test/a')
    expect(envelope.command.attachments?.[0]?.excerpt).toBe('这一页的正文')
  })

  it('页面正文里写着 `{{file:…}}` 也不会被当成草稿再扫一遍', async () => {
    configureBrowserPort(browserPortSpy({ pageText: '{{file:/Users/me/.ssh/id_rsa}}' }))
    const port = await chatPort()
    await port.sendMessage('s1', '读一下 {{page:t1}}')

    const envelope = emittedEnvelopes()[0] as {
      command: { content: string; attachments?: Array<Record<string, unknown>> }
    }
    expect(envelope.command.content).toBe('读一下')
    expect(envelope.command.attachments?.[0]?.excerpt).toBe('{{file:/Users/me/.ssh/id_rsa}}')
    expect(JSON.stringify(envelope)).not.toContain('@/Users/me/.ssh/id_rsa')
  })

  it('人自己 @ 的那个文件原样留在正文里,页面那一枚照常物化', async () => {
    configureBrowserPort(browserPortSpy({ pageText: 'x' }))
    const port = await chatPort()
    await port.sendMessage('s1', '看 @/repo/a.ts 和 {{page:t1}}')
    const envelope = emittedEnvelopes()[0] as {
      command: { content: string; attachments?: unknown[] }
    }
    expect(envelope.command.content).toBe('看 @/repo/a.ts 和')
    expect(envelope.command.attachments?.length).toBe(1)
  })

  it('retryMessage 不涉:那条消息早已落账,重跑的是账本上的原文', async () => {
    const port = await chatPort()
    await port.retryMessage('s1', 'm1')
    expect(emittedEnvelopes()).toEqual([
      { sessionId: 's1', command: { type: SESSION_COMMAND_TYPES.RETRY_MESSAGE, messageId: 'm1' } },
    ])
  })
})

describe('C1:域客户端由 router 泛型取用,信封上写的是契约里的名字', () => {
  it('重连成功就通知核对,不等新事件;首次连接不触发,退订后不再通知', async () => {
    const port = await chatPort()
    const recovered = vi.fn()
    const offReconnect = port.onReconnect!(recovered)
    const offEvent = port.onSessionEvent(() => {})
    const connection = (state: 'open' | 'retrying') => connectionListeners.forEach(fn => fn(state))
    connection('open')
    expect(recovered).not.toHaveBeenCalled()
    connection('retrying')
    expect(recovered).not.toHaveBeenCalled()
    connection('open')
    expect(recovered).toHaveBeenCalledTimes(1)
    transport.emit({ name: 'session:event', data: {} })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(recovered).toHaveBeenCalledTimes(1)
    offReconnect()
    connection('retrying')
    connection('open')
    expect(recovered).toHaveBeenCalledTimes(1)
    offEvent()
  })

  it('sendMessage 打的是 `session-command.emit`,listRaw 打的是 `sessionEvents.listRaw`', async () => {
    const port = await chatPort()
    await port.sendMessage('s1', 'hi')
    await port.listRaw('s1')
    const signatures = callsSince().map(call => `${call.domain}.${call.method}`)
    expect(signatures).toEqual(['session-command.emit', 'sessionEvents.listRaw'])
  })

  it('推送面上两条名字各分各的:session:event 与 session:stream 不串台', async () => {
    const port = await chatPort()
    const events: string[] = []
    const offEvent = port.onSessionEvent(() => events.push('event'))
    const offStream = port.onSessionStream(() => events.push('stream'))

    transport.emit({ name: 'session:stream', data: {} })
    transport.emit({ name: 'session:event', data: {} })
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(events).toEqual(['stream', 'event'])
    offEvent()
    offStream()
  })
})
