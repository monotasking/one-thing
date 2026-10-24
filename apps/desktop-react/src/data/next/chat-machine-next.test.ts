import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Client } from '@onething/client-next/client-next-client'
import { Transport } from '@onething/client-next/client-next-transport'
import { sessionContract } from '@onething/contract/session'
import { foldAll, type FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { describe, expect, it, vi } from 'vitest'
import type { ChatRegistryHooks } from '../chat-backend'
import { selectEngineBusy } from '../chat-backend'
import { createNextChatMachine, type NextChatMachine } from './chat-machine-next'

/**
 * 新后端那台聊天机器(S4-b 笔 2)。`session` 契约的调用走真 `Client` + 真 `Transport`,只把 fetch 换成
 * 假的:它按 `POST /api/session/<名字>` 答,记下每一发的入参。推屏的 rAF 换成手动排空,于是每条断言
 * 说的都是「这一帧之后屏幕是什么」。
 */

const FIXTURES = path.resolve(__dirname, '../../../../../packages/contract/__fixtures__/ledger-v1')

function fixture(name: string): { records: SealedSessionRecord[]; fold: FoldedSession } {
  const records = readFileSync(path.join(FIXTURES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as SealedSessionRecord)
  return { records, fold: foldAll(name, records) }
}

type Handler = (input: Record<string, unknown>) => unknown

function fakeBackend(handlers: Record<string, Handler>) {
  const calls: Array<{ name: string; input: Record<string, unknown> }> = []
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const name = String(url).replace(/^.*\/api\/session\//, '')
    const input = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    calls.push({ name, input })
    const handler = handlers[name]
    if (!handler) return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: `没有 ${name}` } }), { status: 404 })
    try {
      return new Response(JSON.stringify(handler(input)), { status: 200 })
    } catch (error) {
      const { code, message } = error as { code: string; message: string }
      return new Response(JSON.stringify({ error: { code, message } }), { status: 400 })
    }
  }
  const client = new Client(new Transport({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch }))
  return { api: async () => client.of(sessionContract), calls, named: (name: string) => calls.filter((c) => c.name === name) }
}

function registry(): ChatRegistryHooks {
  return {
    ensureSubscribed: vi.fn(async () => undefined),
    openCurrent: vi.fn(async () => undefined),
    resetAll: vi.fn(),
    announceRunEnded: vi.fn(),
  }
}

function harness(sessionId: string, handlers: Record<string, Handler>) {
  const backend = fakeBackend(handlers)
  const frames: Array<() => void> = []
  const hooks = registry()
  const machine = createNextChatMachine(sessionId, hooks, { api: backend.api, raf: (run) => frames.push(run), now: () => 42 })
  const flush = () => frames.splice(0).forEach((run) => run())
  return { machine, backend, hooks, flush }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function record(seq: number, type: string, data: Record<string, unknown>, time = 2000 + seq): SealedSessionRecord {
  return { seq, time, type, data } as SealedSessionRecord
}

function runStart(seq: number, runId: string, userMessageId: string): SealedSessionRecord {
  return record(seq, 'run/start', {
    runId, branchId: 'main', userMessageId, origin: { sessionId: 'basic', messageId: userMessageId },
    providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] },
  })
}

function chunk(runId: string, text: string, seq: number, partIndex = 0, sessionId = 'basic') {
  return { sessionId, runId, requestIndex: 0, partIndex, kind: 'text', text, seq }
}

async function opened(name = 'basic-turn'): Promise<ReturnType<typeof harness>> {
  const { fold } = fixture(name)
  const h = harness('basic', { get: () => fold })
  await h.machine.open()
  return h
}

const texts = (machine: NextChatMachine) => machine.getState().messages.map((m) => `${m.role}:${m.content}`)

describe('chat-machine-next:起底', () => {
  it('先等推送接上、再 session.get 整份折账;状态 idle → loading → ready', async () => {
    const { fold } = fixture('basic-turn')
    const h = harness('basic', { get: () => fold })
    expect(h.machine.getState().status).toBe('idle')
    const opening = h.machine.open()
    expect(h.machine.getState().status).toBe('loading')
    await opening
    expect(h.hooks.ensureSubscribed).toHaveBeenCalledTimes(1)
    expect(h.backend.named('get')).toEqual([{ name: 'get', input: { sessionId: 'basic' } }])
    expect(h.machine.getState().status).toBe('ready')
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    expect(selectEngineBusy(h.machine.getState())).toBe(false)
  })

  it('幂等:起过底再 open 不再打 get', async () => {
    const h = await opened()
    await h.machine.open()
    expect(h.backend.named('get')).toHaveLength(1)
  })

  it('读不到(具名错误)→ error 态带后端那句原话', async () => {
    const h = harness('gone', {
      get: () => {
        throw Object.assign(new Error(), { code: 'SESSION_NOT_FOUND', message: '没有这个会话' })
      },
    })
    await h.machine.open()
    expect(h.machine.getState()).toMatchObject({ status: 'error', error: '没有这个会话' })
  })

  it('起底期间到的记录攒着,回来按 seq 排空', async () => {
    const { fold } = fixture('basic-turn')
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const h = harness('basic', { get: () => fold })
    ;(h.hooks.ensureSubscribed as ReturnType<typeof vi.fn>).mockImplementation(() => gate)
    const opening = h.machine.open()
    h.machine.handleRecord(record(10, 'message/user', { id: 'm2', branchId: 'main', content: '后来的', attachments: [], source: 'user' }))
    release()
    await opening
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!', 'user:后来的'])
  })
})

describe('chat-machine-next:增量', () => {
  it('正好接上就折、不大于 lastSeq 就丢;按帧推屏', async () => {
    const h = await opened()
    h.machine.handleRecord(record(10, 'message/user', { id: 'm2', branchId: 'main', content: '再问', attachments: [], source: 'user' }))
    h.machine.handleRecord(record(9, 'run/end', { runId: 'r1', outcome: 'completed' }))
    expect(texts(h.machine)).toHaveLength(2)
    h.flush()
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!', 'user:再问'])
  })

  it('跳号 → 整份 session.get 重来', async () => {
    const { fold } = fixture('basic-turn')
    const h = await opened()
    h.machine.handleRecord(record(12, 'message/user', { id: 'm9', branchId: 'main', content: '跳过来的', attachments: [], source: 'user' }))
    await settle()
    expect(h.backend.named('get')).toHaveLength(2)
    expect(h.machine.getState().messages.map((m) => m.id)).toEqual(fold.messages.map((m) => m.id))
  })

  it('part.chunk 进在飞表按帧长;activeMessageId 指着正在跑的那一轮;part/end 落账后不画两遍', async () => {
    const h = await opened()
    h.machine.handleRecord(record(10, 'message/user', { id: 'm2', branchId: 'main', content: 'hi', attachments: [], source: 'user' }))
    h.machine.handleRecord(runStart(11, 'r2', 'm2'))
    h.machine.handleChunk(chunk('r2', 'echo', 1))
    h.machine.handleChunk(chunk('r2', '(1)', 2))
    h.machine.handleChunk(chunk('r2', '(1)', 2))
    h.flush()
    let state = h.machine.getState()
    expect(state.activeMessageId).toBe('r2')
    expect(selectEngineBusy(state)).toBe(true)
    expect(state.messages.at(-1)).toMatchObject({ id: 'r2', content: 'echo(1)', isStreaming: true })
    expect(state.lastDeltaAt).toBe(42)

    h.machine.handleRecord(record(12, 'part/end', { runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', content: 'echo(1): hi', startedAt: 1, endedAt: 2 }))
    h.machine.handleRecord(record(13, 'run/end', { runId: 'r2', outcome: 'completed' }))
    h.flush()
    state = h.machine.getState()
    expect(h.hooks.announceRunEnded).toHaveBeenCalledWith('basic')
    expect(state.activeMessageId).toBeUndefined()
    expect(state.messages.at(-1)).toMatchObject({ id: 'r2', content: 'echo(1): hi' })
    expect(state.messages.at(-1)?.isStreaming).toBeUndefined()
  })

  it('别的会话的块不收', async () => {
    const h = await opened()
    h.machine.handleRecord(record(10, 'message/user', { id: 'm2', branchId: 'main', content: 'hi', attachments: [], source: 'user' }))
    h.machine.handleRecord(runStart(11, 'r2', 'm2'))
    h.machine.handleChunk(chunk('r2', '别人的', 1, 0, 'other'))
    h.flush()
    expect(h.machine.getState().messages.at(-1)?.content).toBe('')
  })

  it('又接上了:整份重来一次', async () => {
    const h = await opened()
    h.machine.handleReconnect()
    await settle()
    expect(h.backend.named('get')).toHaveLength(2)
  })
})

describe('chat-machine-next:发送与停止', () => {
  it('发送先铸 messageId 挂乐观条(sentTick +1),账本上出现那条用户消息就认领掉', async () => {
    const { fold } = fixture('basic-turn')
    const sent: Array<Record<string, unknown>> = []
    const h2 = harness('basic', {
      get: () => fold,
      send: (input) => {
        sent.push(input)
        return { messageId: input.messageId, runId: 'r2', steered: false, queued: false }
      },
    })
    await h2.machine.open()
    expect(h2.machine.getState().send('  hi  ')).toBe(true)
    const entry = h2.machine.getState().overlay[0]
    expect(entry).toMatchObject({ kind: 'pending', status: 'sending', text: 'hi' })
    expect(h2.machine.getState().sentTick).toBe(1)
    await settle()
    const messageId = (entry as { messageId: string }).messageId
    expect(sent).toEqual([{ sessionId: 'basic', text: 'hi', messageId }])
    h2.machine.handleRecord(record(10, 'message/user', { id: messageId, branchId: 'main', content: 'hi', attachments: [], source: 'user' }))
    h2.flush()
    expect(h2.machine.getState().overlay).toEqual([])
    expect(texts(h2.machine).at(-1)).toBe('user:hi')
  })

  it('空话不离开输入框', async () => {
    const h = await opened()
    expect(h.machine.getState().send('   ')).toBe(false)
    expect(h.machine.getState().overlay).toEqual([])
  })

  it('具名错误当场把那一条变失败(带后端原话);重试用同一个 messageId', async () => {
    const { fold } = fixture('basic-turn')
    let fail = true
    const h = harness('basic', {
      get: () => fold,
      send: (input) => {
        if (fail) throw Object.assign(new Error(), { code: 'SESSION_NOT_FOUND', message: '没有这个会话' })
        return { messageId: input.messageId, runId: 'r2', steered: false, queued: false }
      },
    })
    await h.machine.open()
    h.machine.getState().send('hi')
    await settle()
    const failed = h.machine.getState().overlay[0] as { id: string; status: string; error?: string; messageId: string }
    expect(failed).toMatchObject({ status: 'failed', error: '没有这个会话' })
    fail = false
    h.machine.getState().retry(failed.id)
    await settle()
    expect(h.backend.named('send').map((c) => c.input.messageId)).toEqual([failed.messageId, failed.messageId])
    expect(h.machine.getState().overlay[0]).toMatchObject({ status: 'sending' })
  })

  it('带文件的那一条当场失败(附件是笔 9),不发命令', async () => {
    const h = await opened()
    h.machine.getState().send('看图', 1, undefined, [new File(['x'], 'a.png', { type: 'image/png' })])
    await settle()
    expect(h.backend.named('send')).toEqual([])
    expect(h.machine.getState().overlay[0]).toMatchObject({ status: 'failed' })
  })

  it('停止:在跑才发 session.abort(停整条会话);闲着是恒等', async () => {
    const { fold } = fixture('basic-turn')
    const h = harness('basic', { get: () => fold, abort: () => ({ aborted: true }) })
    await h.machine.open()
    h.machine.getState().abort()
    await settle()
    expect(h.backend.named('abort')).toEqual([])
    h.machine.handleRecord(record(10, 'message/user', { id: 'm2', branchId: 'main', content: '!hang', attachments: [], source: 'user' }))
    h.machine.handleRecord(runStart(11, 'r2', 'm2'))
    h.flush()
    h.machine.getState().abort()
    await settle()
    expect(h.backend.named('abort')).toEqual([{ name: 'abort', input: { sessionId: 'basic' } }])
    h.machine.dispose()
  })
})

describe('chat-machine-next:这一笔交空的那几格', () => {
  it('权限、大结果是空表;上一页、重试恒 false;起底之后没有更早的', async () => {
    const h = await opened()
    const state = h.machine.getState()
    expect(state.permissions).toEqual({})
    expect(state.toolResults).toEqual({})
    expect(state.hasMoreBefore).toBe(false)
    expect(state.loadingOlder).toBe(false)
    expect(state.loadOlder()).toBe(false)
    expect(state.regenerate('r1')).toBe(false)
    expect(() => state.respondPermission('c1', 'allow-once' as never)).not.toThrow()
    expect(() => state.fetchToolResult({} as never)).not.toThrow()
  })

  it('dispose 之后到的记录与块一概不收', async () => {
    const h = await opened()
    h.machine.dispose()
    h.machine.handleRecord(record(10, 'message/user', { id: 'm2', branchId: 'main', content: 'x', attachments: [], source: 'user' }))
    h.flush()
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
  })
})
