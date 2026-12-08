import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  composerStoreFor,
  disposeComposerStore,
  resetComposerStore,
} from './store'
import { configureComposerSink } from './sink'
import { pickDrawer } from './types'


afterEach(() => {
  resetComposerStore()
  configureComposerSink(undefined)
})

describe('W5-c-2:输入面板状态按会话分家', () => {
  it('只发文件也携带原始字节;收件人未就绪时保留附件', () => {
    const file = new File(['文件的实际内容'], 'note.txt', { type: 'text/plain' })
    const send = vi.fn(() => false)
    configureComposerSink({
      send,
      notice: () => undefined,
      abort: () => undefined,
      startSession: async () => undefined,
    })
    const store = composerStoreFor('A')
    store.getState().addFiles([file])
    expect(store.getState().attachments[0].file).toBe(file)
    expect(store.getState().send('')).toBe(false)
    expect(store.getState().attachments).toHaveLength(1)

    send.mockReturnValue(true)
    expect(store.getState().send('')).toBe(true)
    expect(send).toHaveBeenLastCalledWith('', 1, 'A', undefined, [file])
    expect(store.getState().attachments).toEqual([])
  })

  it('① A 开抽屉,B 那一份一个字不动', () => {
    composerStoreFor('A').getState().toggleModelDrawer()
    expect(composerStoreFor('A').getState().drawerKind).toBe('model')
    expect(composerStoreFor('B').getState().drawerKind).toBeNull()

    composerStoreFor('B').setState({ attachments: [{ id: 'b1', name: 'b.png' }] })
    expect(composerStoreFor('A').getState().attachments).toEqual([])
  })

  it('② 同一条会话读到的恒等(不是每次读都新建一份)', () => {
    expect(composerStoreFor('A')).toBe(composerStoreFor('A'))
    expect(composerStoreFor('')).not.toBe(composerStoreFor('A'))
  })

  it('③ 关掉那一格 = 摘掉那一份,下一次读到的是崭新的', () => {
    composerStoreFor('A').getState().showPick('@', 'model')
    expect(composerStoreFor('A').getState().drawerKind).toEqual(pickDrawer('@'))

    disposeComposerStore('A')
    expect(composerStoreFor('A').getState().drawerKind).toBeNull()
    expect(composerStoreFor('A').getState().pickQuery).toBe('')
  })

  it('发送交出去的是**这一份自己的**那条会话', () => {
    const handed: { text: string; sessionId: string }[] = []
    const notices: string[] = []
    configureComposerSink({
      send: (text, _attachments, sessionId) => {
        handed.push({ text, sessionId })
        return true
      },
      notice: (_kind, sessionId) => void notices.push(sessionId),
      abort: () => undefined,
      startSession: async () => undefined,
    })

    composerStoreFor('A').getState().send('甲说的话')
    composerStoreFor('B').getState().send('乙说的话')
    expect(handed).toEqual([
      { text: '甲说的话', sessionId: 'A' },
      { text: '乙说的话', sessionId: 'B' },
    ])

    composerStoreFor('B').getState().rejectAsk()
    expect(notices).toEqual(['B'])
  })
})
