import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Client } from '@onething/client-next/client-next-client'
import { Transport } from '@onething/client-next/client-next-transport'
import { modelCompareContract } from '@onething/contract/model-compare'
import { sessionContract } from '@onething/contract/session'
import { foldAll, type FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { pageOf } from '@onething/contract/session-turns'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toolResultReference } from '../../content/tools/result'
import { formatBytes } from '../../format/quantity'
import { t } from '../../i18n'
import { useNotifyStore } from '../../services/notify-store'
import type { ChatRegistryHooks } from '../chat-backend'
import { selectEngineBusy } from '../chat-backend'
import { resetSessionViewStates } from '../session-view-state'
import { pageResultKey } from '../page-results'
import { createNextChatMachine, NEXT_PAGE_LIMIT, type NextChatMachine } from './chat-machine-next'
import { foldedView } from './folded-view'


const FIXTURES = path.resolve(__dirname, '../../../../../packages/contract/__fixtures__/ledger-v1')

function fixture(name: string): { records: SealedSessionRecord[]; fold: FoldedSession } {
  const records = readFileSync(path.join(FIXTURES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as SealedSessionRecord)
  return { records, fold: foldAll(name, records) }
}

type Handler = (input: Record<string, unknown>) => unknown

function fakeBackend(given: Record<string, Handler>) {
  const handlers: Record<string, Handler> = { ...given }
  if (!handlers.page && handlers.get) {
    const whole = handlers.get
    handlers.page = async (input) => {
      const fold = (await whole({ sessionId: input.sessionId })) as FoldedSession
      const branchId = (input.branchId as string | undefined) ?? fold.currentBranchId
      if (!(branchId in fold.branches)) throw { code: 'BRANCH_NOT_FOUND', message: '这个会话里没有这条分支' }
      const page = pageOf(fold, branchId, {
        limit: input.limit as number,
        ...(typeof input.before === 'string' ? { before: input.before } : {}),
      })
      if (!page) throw { code: 'MESSAGE_NOT_FOUND', message: '这条消息不在这条分支的时间线上' }
      return page
    }
  }
  const calls: Array<{ name: string; input: Record<string, unknown> }> = []
  const inFlightNow = new Map<string, number>()
  const peak = new Map<string, number>()
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const name = String(url).replace(/^.*\/api\/session\//, '')
    const input = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    calls.push({ name, input })
    const handler = handlers[name]
    if (!handler) return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: `没有 ${name}` } }), { status: 404 })
    inFlightNow.set(name, (inFlightNow.get(name) ?? 0) + 1)
    peak.set(name, Math.max(peak.get(name) ?? 0, inFlightNow.get(name)!))
    try {
      return new Response(JSON.stringify(await handler(input)), { status: 200 })
    } catch (error) {
      const { code, message } = error as { code: string; message: string }
      return new Response(JSON.stringify({ error: { code, message } }), { status: 400 })
    } finally {
      inFlightNow.set(name, inFlightNow.get(name)! - 1)
    }
  }
  const client = new Client(new Transport({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch }))
  return {
    api: async () => client.of(sessionContract),
    calls,
    named: (name: string) => calls.filter((c) => c.name === name),
    peak: (name: string) => peak.get(name) ?? 0,
  }
}

function held<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>((resolve) => (release = resolve))
  return { promise, release }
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
  return { machine, backend, hooks, flush, pendingFrames: () => frames.length }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return
    await settle()
  }
  throw new Error(`等不到:${label}`)
}

function record(seq: number, type: string, data: Record<string, unknown>, time = 2000 + seq): SealedSessionRecord {
  return { seq, time, type, data } as SealedSessionRecord
}

function runStart(seq: number, runId: string, userMessageId: string, branchId = 'main'): SealedSessionRecord {
  return record(seq, 'run/start', {
    runId, branchId, userMessageId, origin: { sessionId: 'basic', messageId: userMessageId },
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
  it('先等推送接上、再取最新那一页(session.page,不打整份 get);状态 idle → loading → ready', async () => {
    const { fold } = fixture('basic-turn')
    const h = harness('basic', { get: () => fold })
    expect(h.machine.getState().status).toBe('idle')
    const opening = h.machine.open()
    expect(h.machine.getState().status).toBe('loading')
    await opening
    expect(h.hooks.ensureSubscribed).toHaveBeenCalledTimes(1)
    expect(h.backend.named('page')).toEqual([{ name: 'page', input: { sessionId: 'basic', limit: NEXT_PAGE_LIMIT } }])
    expect(h.backend.named('get')).toEqual([])
    expect(h.machine.getState().status).toBe('ready')
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    expect(selectEngineBusy(h.machine.getState())).toBe(false)
  })

  it('幂等:起过底再 open 不再打 get', async () => {
    const h = await opened()
    await h.machine.open()
    expect(h.backend.named('page')).toHaveLength(1)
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

})

describe('chat-machine-next:按 seq 补齐(笔 4)', () => {
  const user = (seq: number, id: string, content: string) =>
    record(seq, 'message/user', { id, branchId: 'main', content, attachments: [], source: 'user' })
  const partEnd = (seq: number, runId: string, content: string, partIndex = 0) =>
    record(seq, 'part/end', { runId, requestIndex: 0, partIndex, kind: 'text', content, startedAt: 1, endedAt: 2 })
  const lastContent = (machine: NextChatMachine) => machine.getState().messages.at(-1)?.content
  const inFlightPart = (text: string, seq: number, partIndex = 0) => ({ requestIndex: 0, partIndex, kind: 'text', text, seq })

  async function openedWith(handlers: Record<string, Handler>): Promise<ReturnType<typeof harness>> {
    const { fold } = fixture('basic-turn')
    const h = harness('basic', { get: () => fold, ...handlers })
    await h.machine.open()
    return h
  }

  function streamingRun(h: ReturnType<typeof harness>): void {
    h.machine.handleRecord(user(10, 'm2', 'hi'))
    h.machine.handleRecord(runStart(11, 'r2', 'm2'))
  }

  it('跳号 → 只补缺的那一段:ledger({after: lastSeq}),应答与跳过来的那条按序折进去,不重取那几页', async () => {
    const h = await openedWith({ ledger: () => ({ records: [user(10, 'm2', '二'), user(11, 'm3', '三'), user(12, 'm4', '四')] }) })
    h.machine.handleRecord(user(12, 'm4', '四'))
    await until(() => texts(h.machine).length === 5, '补齐上屏')
    expect(h.backend.named('ledger').map((c) => c.input)).toEqual([{ sessionId: 'basic', after: 9 }])
    expect(h.backend.named('page')).toHaveLength(1)
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!', 'user:二', 'user:三', 'user:四'])
  })

  it('补齐在飞期间到的记录攒着:回来与应答按 seq 排空,一条不重复、一条不丢;在飞期间屏幕不动', async () => {
    const answer = held<unknown>()
    const h = await openedWith({ ledger: () => answer.promise })
    h.machine.handleRecord(user(12, 'm4', '四'))
    await until(() => h.backend.named('ledger').length === 1, 'ledger 发出去')
    h.machine.handleRecord(user(13, 'm5', '五'))
    h.machine.handleRecord(user(11, 'm3', '三'))
    h.machine.handleRecord(user(14, 'm6', '六'))
    h.machine.handleRecord(user(13, 'm5', '五'))
    h.flush()
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    answer.release({ records: [user(10, 'm2', '二'), user(11, 'm3', '三'), user(12, 'm4', '四')] })
    await until(() => texts(h.machine).length > 2, '排空上屏')
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!', 'user:二', 'user:三', 'user:四', 'user:五', 'user:六'])
    expect(h.backend.named('ledger')).toHaveLength(1)
  })

  it('一发在飞时又跳号:不再多打;回来还剩缺口而这一发让 lastSeq 前进了,才补下一发(同时只有一发)', async () => {
    const answers = [held<unknown>(), held<unknown>()]
    let next = 0
    const h = await openedWith({ ledger: () => answers[next++]!.promise })
    h.machine.handleRecord(user(12, 'm4', '四'))
    await until(() => h.backend.named('ledger').length === 1, '第一发')
    h.machine.handleRecord(user(15, 'm7', '七'))
    h.machine.handleRecord(user(17, 'm9', '九'))
    await settle()
    expect(h.backend.named('ledger')).toHaveLength(1)
    answers[0]!.release({ records: [user(10, 'm2', '二'), user(11, 'm3', '三'), user(12, 'm4', '四')] })
    await until(() => h.backend.named('ledger').length === 2, '第二发')
    expect(h.backend.named('ledger').map((c) => c.input.after)).toEqual([9, 12])
    answers[1]!.release({ records: [user(13, 'm5', '五'), user(14, 'm6', '六'), user(15, 'm7', '七'), user(16, 'm8', '八'), user(17, 'm9', '九')] })
    await until(() => texts(h.machine).length === 10, '全部上屏')
    expect(texts(h.machine).slice(2)).toEqual(['user:二', 'user:三', 'user:四', 'user:五', 'user:六', 'user:七', 'user:八', 'user:九'])
    expect(h.backend.peak('ledger')).toBe(1)
    expect(h.backend.named('page')).toHaveLength(1)
  })

  it('补回来仍接不上(账本被别处改写,应答缺了开头)才重取那几页(最新那一页起;不打整份 get)', async () => {
    const base = fixture('basic-turn')
    const later = foldAll('basic-turn', [...base.records, user(10, 'm2', '二'), user(11, 'm3', '三'), user(12, 'm4', '四')])
    let gets = 0
    const h = harness('basic', {
      get: () => (gets++ === 0 ? base.fold : later),
      ledger: () => ({ records: [user(11, 'm3', '三'), user(12, 'm4', '四')] }),
    })
    await h.machine.open()
    h.machine.handleRecord(user(12, 'm4', '四'))
    await until(() => h.backend.named('page').length === 2, '重取那几页')
    expect(h.backend.named('ledger')).toHaveLength(1)
    expect(texts(h.machine).slice(2)).toEqual(['user:二', 'user:三', 'user:四'])
  })

  it('又接上了:补一发 ledger;有在飞回复就问 inFlight({branchId}),块的文字与 seq 换成后端那一份;之后的帧不大于已知就丢、接上就接、跳号再问', async () => {
    const answers = [
      { runId: 'r2', parts: [inFlightPart('echo(1): h', 4)] },
      { runId: 'r2', parts: [inFlightPart('echo(1): hi!!', 7)] },
    ]
    let asked = 0
    const h = await openedWith({ ledger: () => ({ records: [] }), inFlight: () => answers[asked++] })
    streamingRun(h)
    h.machine.handleChunk(chunk('r2', 'echo', 1))
    h.machine.handleChunk(chunk('r2', '(1)', 2))
    h.flush()
    expect(lastContent(h.machine)).toBe('echo(1)')

    await h.machine.handleReconnect()
    expect(h.backend.named('ledger').map((c) => c.input)).toEqual([{ sessionId: 'basic', after: 11 }])
    expect(h.backend.named('inFlight').map((c) => c.input)).toEqual([{ sessionId: 'basic', branchId: 'main' }])
    h.flush()
    expect(lastContent(h.machine)).toBe('echo(1): h')

    h.machine.handleChunk(chunk('r2', ': h', 4))
    h.machine.handleChunk(chunk('r2', 'i', 5))
    h.flush()
    expect(lastContent(h.machine)).toBe('echo(1): hi')
    expect(h.backend.named('inFlight')).toHaveLength(1)

    h.machine.handleChunk(chunk('r2', '!!', 7))
    await until(() => h.backend.named('inFlight').length === 2, '跳号再问')
    await settle()
    h.flush()
    expect(lastContent(h.machine)).toBe('echo(1): hi!!')
  })

  it('问 inFlight 期间到的帧攒着:不大于应答 seq 的丢、接得上的接,拼出来一个字不重、一个字不少', async () => {
    const answer = held<unknown>()
    const h = await openedWith({ inFlight: () => answer.promise })
    streamingRun(h)
    h.machine.handleChunk(chunk('r2', 'ab', 1))
    h.machine.handleChunk(chunk('r2', 'ef', 3))
    await until(() => h.backend.named('inFlight').length === 1, '跳号就问')
    h.machine.handleChunk(chunk('r2', 'gh', 4))
    h.machine.handleChunk(chunk('r2', 'cd', 2))
    h.machine.handleChunk(chunk('r2', 'ij', 5))
    h.flush()
    expect(lastContent(h.machine)).toBe('ab')
    answer.release({ runId: 'r2', parts: [inFlightPart('abcdefgh', 4)] })
    await until(() => (h.flush(), lastContent(h.machine) !== 'ab'), '排空')
    expect(lastContent(h.machine)).toBe('abcdefghij')
    expect(h.backend.named('inFlight')).toHaveLength(1)
  })

  it('块已从 inFlight 删掉、part/end 还没记的那几毫秒:补齐时手里那截字留着(不闪);part/end 到了换成账本那一份,不画两遍', async () => {
    const h = await openedWith({ ledger: () => ({ records: [] }), inFlight: () => ({ runId: 'r2', parts: [] }) })
    streamingRun(h)
    h.machine.handleChunk(chunk('r2', 'echo(1)', 1))
    h.machine.handleChunk(chunk('r2', ': hi', 2))
    h.flush()
    const seen: Array<string | undefined> = []
    const off = h.machine.store.subscribe((state) => seen.push(state.messages.at(-1)?.content))
    await h.machine.handleReconnect()
    h.flush()
    expect(lastContent(h.machine)).toBe('echo(1): hi')
    h.machine.handleRecord(partEnd(12, 'r2', 'echo(1): hi'))
    h.flush()
    off()
    expect(lastContent(h.machine)).toBe('echo(1): hi')
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((text) => text === 'echo(1): hi')).toBe(true)
  })

  it('落过账的块不复活:part/end 比一份更早读出来的 inFlight 应答先到,应答里的那一块不再摆回在飞表', async () => {
    const answer = held<unknown>()
    const h = await openedWith({ ledger: () => ({ records: [] }), inFlight: () => answer.promise })
    streamingRun(h)
    h.machine.handleChunk(chunk('r2', 'echo(1): hi', 1))
    h.flush()
    const reconnect = h.machine.handleReconnect()
    await until(() => h.backend.named('inFlight').length === 1, 'inFlight 在飞')
    h.machine.handleRecord(partEnd(12, 'r2', 'echo(1): hi'))
    answer.release({ runId: 'r2', parts: [inFlightPart('echo(1): hi', 1)] })
    await reconnect
    h.flush()
    expect(lastContent(h.machine)).toBe('echo(1): hi')
  })

  it('打开时这条会话正有一轮在跑:起底之后问一次 inFlight,半截回复当场上屏', async () => {
    const base = fixture('basic-turn')
    const running = foldAll('basic-turn', [...base.records, user(10, 'm2', 'hi'), runStart(11, 'r2', 'm2')])
    const h = harness('basic', { get: () => running, inFlight: () => ({ runId: 'r2', parts: [inFlightPart('echo(1): h', 3)] }) })
    await h.machine.open()
    await until(() => h.backend.named('inFlight').length === 1, '问 inFlight')
    await settle()
    h.flush()
    expect(lastContent(h.machine)).toBe('echo(1): h')
    expect(h.machine.getState().activeMessageId).toBe('r2')
  })

  it('停靠着又接上了:先只攒着、不发请求;排到它才补;排到之前被取回(open)就当场补,排到时不再补', async () => {
    const h = await openedWith({ ledger: () => ({ records: [user(10, 'm2', '二')] }) })
    expect(h.machine.deferCatchUp()).toBe(true)
    h.machine.handleRecord(user(11, 'm3', '三'))
    await settle()
    expect(h.backend.named('ledger')).toHaveLength(0)
    await h.machine.runDeferredCatchUp()
    expect(h.backend.named('ledger').map((c) => c.input.after)).toEqual([9])
    expect(texts(h.machine).slice(2)).toEqual(['user:二', 'user:三'])

    expect(h.machine.deferCatchUp()).toBe(true)
    await h.machine.open()
    await until(() => h.backend.named('ledger').length === 2, '取回来当场补')
    await h.machine.runDeferredCatchUp()
    await settle()
    expect(h.backend.named('ledger')).toHaveLength(2)
  })

  it('正在补的时候又接上了(停靠):并进这一次,不用排队;dispose 之后等着的人当场放行', async () => {
    const answer = held<unknown>()
    const h = await openedWith({ ledger: () => answer.promise })
    const first = h.machine.handleReconnect()
    await until(() => h.backend.named('ledger').length === 1, '在补')
    expect(h.machine.deferCatchUp()).toBe(false)
    h.machine.dispose()
    await first
    answer.release({ records: [] })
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
  it('没有在等的卡时权限车道是空表、取件表起手是空的;上一页恒 false;起底之后没有更早的;对不上的答卡、取件与切分支是恒等', async () => {
    const h = await opened()
    const state = h.machine.getState()
    expect(state.permissions).toEqual({})
    expect(state.toolResults).toEqual({})
    expect(state.hasMoreBefore).toBe(false)
    expect(state.loadingOlder).toBe(false)
    expect(state.loadOlder()).toBe(false)
    expect(() => state.showBranch?.('nope')).not.toThrow()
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


function withToolTurn(tool: { id: string; toolId: string; args: unknown }, result?: Record<string, unknown>, userContent: unknown = '跑一下'): FoldedSession {
  const base = fixture('basic-turn').records
  let seq = base.length
  const next = (type: string, data: Record<string, unknown>) => record((seq += 1), type, data)
  const extra = [
    next('message/user', { id: 'm2', branchId: 'main', content: userContent, attachments: [], source: 'user' }),
    runStart((seq += 1), 'r2', 'm2'),
    next('toolCall/call', { runId: 'r2', requestIndex: 0, ...tool }),
    ...(result ? [next('toolCall/result', { runId: 'r2', id: tool.id, ...result }), next('run/end', { runId: 'r2', outcome: 'completed' })] : []),
  ]
  return foldAll('basic', [...base, ...extra])
}

const lastCall = (machine: NextChatMachine) => machine.getState().messages.at(-1)!.toolCalls![0]!

describe('chat-machine-next:工具卡与大内容(笔 6a)', () => {
  it('tool.output 进尾巴表:在跑的那张卡挂上最后几行、按帧推屏、活性读数前进;别的会话的不收;结果落账后尾巴撤下,卡上是结果与退出码,迟到的批不再挂', async () => {
    const fold = withToolTurn({ id: 'b1', toolId: 'bash', args: { command: 'seq 1 3' } })
    const h = harness('basic', { get: () => fold })
    await h.machine.open()
    expect(lastCall(h.machine)).toMatchObject({ status: 'executing', arguments: { command: 'seq 1 3' } })
    h.machine.handleToolOutput({ sessionId: 'basic', runId: 'r2', toolCallId: 'b1', seq: 1, text: '1\r\n' })
    h.machine.handleToolOutput({ sessionId: 'other', runId: 'r2', toolCallId: 'b1', seq: 2, text: 'X\r\n' })
    h.flush()
    expect(lastCall(h.machine)).toMatchObject({ status: 'executing', progress: { outputTail: '1' }, liveAt: 42 })
    expect(h.machine.getState().lastActivityAt).toBe(42)
    h.machine.handleToolOutput({ sessionId: 'basic', runId: 'r2', toolCallId: 'b1', seq: 2, text: '2\r\n3\r\n' })
    h.flush()
    expect(lastCall(h.machine).progress).toEqual({ outputTail: '1\n2\n3' })

    h.machine.handleRecord(record(fold.lastSeq + 1, 'toolCall/result', { runId: 'r2', id: 'b1', result: { text: '1\n2\n3\n[exit 0]' }, ok: true, decision: 'allow' }))
    h.machine.handleToolOutput({ sessionId: 'basic', runId: 'r2', toolCallId: 'b1', seq: 3, text: 'late\r\n' })
    h.flush()
    expect(lastCall(h.machine)).toMatchObject({ status: 'completed', result: { output: '1\n2\n3\n[exit 0]', metadata: { exitCode: 0 } } })
    expect(lastCall(h.machine)).not.toHaveProperty('progress')
  })

  it('展开一张结果进了 blob 的卡:fetchToolResult 走 session.blob,取件那一格 loading → 撤掉,那条消息换成全文、别的消息原样;在飞与到手之后都不重发', async () => {
    const ref = { hash: 'd'.repeat(64), bytes: 700_000, mime: 'text/plain' }
    const fold = withToolTurn({ id: 'big', toolId: 'bash', args: { command: 'cat big' } }, { result: { text: { ref } }, ok: true, decision: 'allow' })
    const answer = held<unknown>()
    const h = harness('basic', { get: () => fold, blob: () => answer.promise })
    await h.machine.open()
    const before = h.machine.getState().messages
    const reference = toolResultReference(lastCall(h.machine))!
    expect(reference).toEqual({ toolCallId: 'big', slot: 'result', bytes: 700_000, hash: ref.hash })
    h.machine.getState().fetchToolResult(reference)
    expect(h.machine.getState().toolResults).toEqual({ big: 'loading' })
    h.machine.getState().fetchToolResult(reference)
    await until(() => h.backend.named('blob').length === 1, '发出 blob')
    expect(h.backend.named('blob')[0]?.input).toEqual({ sessionId: 'basic', hash: ref.hash })
    answer.release({ hash: ref.hash, bytes: 700_000, mime: 'text/plain', text: 'FULL\n[exit 0]' })
    await until(() => !('big' in h.machine.getState().toolResults), '取件那一格撤掉')
    expect(h.machine.getState().toolResults).toEqual({})
    expect(lastCall(h.machine).result).toEqual({ output: 'FULL\n[exit 0]', metadata: { exitCode: 0 } })
    expect(h.machine.getState().messages[0]).toBe(before[0])
    h.machine.getState().fetchToolResult(reference)
    await settle()
    expect(h.backend.named('blob')).toHaveLength(1)
  })

  it('取不到(具名错误)→ 取件那一格 failed、卡上还是引用;再展开再取一次,这次取到就换上', async () => {
    const ref = { hash: 'e'.repeat(64), bytes: 70_000, mime: 'text/plain' }
    const fold = withToolTurn({ id: 'big', toolId: 'read', args: { path: 'a' } }, { result: { text: { ref } }, ok: true, decision: 'allow' })
    let fail = true
    const h = harness('basic', {
      get: () => fold,
      blob: () => {
        if (fail) throw Object.assign(new Error(), { code: 'BLOB_NOT_FOUND', message: '没有引用过' })
        return { hash: ref.hash, bytes: 70_000, mime: 'text/plain', text: '文件内容' }
      },
    })
    await h.machine.open()
    const reference = toolResultReference(lastCall(h.machine))!
    h.machine.getState().fetchToolResult(reference)
    await until(() => h.machine.getState().toolResults.big === 'failed', 'failed')
    expect(toolResultReference(lastCall(h.machine))).toEqual(reference)
    fail = false
    h.machine.getState().fetchToolResult(reference)
    await until(() => !('big' in h.machine.getState().toolResults), '再取一次')
    expect(lastCall(h.machine).result).toEqual({ output: '文件内容' })
  })

  it('展开一张截过的卡:fetchToolResult 走 session.toolOutput({callId});答全文换上全文,答 cleared 换成截过的那份加一句「完整输出只在对话进行中保留」', async () => {
    const cut = { result: { text: '前 32KB', fullBytes: 90_000 }, ok: true, decision: 'allow' }
    const full = harness('basic', { get: () => withToolTurn({ id: 'q', toolId: 'mcp_query', args: { q: 1 } }, cut), toolOutput: () => ({ text: '完整的' }) })
    await full.machine.open()
    full.machine.getState().fetchToolResult(toolResultReference(lastCall(full.machine))!)
    await until(() => (lastCall(full.machine).result as { output?: string }).output === '完整的', '全文')
    expect(full.backend.named('toolOutput')[0]?.input).toEqual({ sessionId: 'basic', callId: 'q' })

    const cleared = harness('basic', { get: () => withToolTurn({ id: 'q', toolId: 'mcp_query', args: { q: 1 } }, cut), toolOutput: () => ({ cleared: true }) })
    await cleared.machine.open()
    cleared.machine.getState().fetchToolResult(toolResultReference(lastCall(cleared.machine))!)
    await until(() => toolResultReference(lastCall(cleared.machine)) === undefined, 'cleared')
    expect(lastCall(cleared.machine).result).toEqual({ output: `前 32KB\n\n${t('chat.tool.nextFullOutputCleared')}` })
    expect(cleared.machine.getState().toolResults).toEqual({})
  })

  it('超过 64KB 的正文不挡首屏:那一页回来先画带大小的占位,之后才逐份取 session.blob(同时一发),取到只换那一条', async () => {
    const userRef = { hash: 'f'.repeat(64), bytes: 80_000, mime: 'text/plain' }
    const fold = withToolTurn({ id: 'b1', toolId: 'bash', args: { command: 'x' } }, { result: { text: 'ok' }, ok: true, decision: 'allow' }, { ref: userRef })
    const answer = held<unknown>()
    const h = harness('basic', { get: () => fold, blob: () => answer.promise })
    await h.machine.open()
    const first = h.machine.getState().messages
    expect(first[2]?.content).toBe(t('chat.nextBlobPending', { size: formatBytes(80_000) }))
    expect(h.backend.named('blob')).toHaveLength(0)
    await until(() => h.backend.named('blob').length === 1, '排队取正文')
    expect(h.backend.calls.map((c) => c.name)).toEqual(['page', 'blob'])
    answer.release({ hash: userRef.hash, bytes: 80_000, mime: 'text/plain', text: '一段很长的问话' })
    await until(() => h.pendingFrames() > 0, '取到之后排了一帧推屏')
    h.flush()
    const after = h.machine.getState().messages
    expect(after[2]?.content).toBe('一段很长的问话')
    expect(after[0]).toBe(first[0])
    expect(after[3]).toBe(first[3])
    await settle()
    expect(h.backend.named('blob')).toHaveLength(1)
    expect(h.backend.peak('blob')).toBe(1)
  })
})

describe('chat-machine-next:折痕、通知、插话(笔 6b)', () => {
  it('插话:下一次请求一开,屏上在长的那一格换成 <runId>#<请求号>,活性读数照旧按 runId 对上;收场后 runId 那一段与续写段都在', async () => {
    const h = await opened()
    h.machine.handleRecord(record(10, 'message/user', { id: 'm2', branchId: 'main', content: '数到三', attachments: [], source: 'user' }))
    h.machine.handleRecord(runStart(11, 'r2', 'm2'))
    h.machine.handleRecord(record(12, 'request/recipe', { runId: 'r2', requestIndex: 0, providerId: 'fake', modelId: 'fake-1', systemHash: 's', messages: [], environmentHash: 'e' }))
    h.machine.handleChunk(chunk('r2', '1 2', 1))
    h.machine.handleRecord(record(13, 'message/user', { id: 'm3', branchId: 'main', content: '用中文', attachments: [], source: 'user' }))
    h.flush()
    let state = h.machine.getState()
    expect(state.messages.slice(-3).map((m) => m.id)).toEqual(['m2', 'r2', 'm3'])
    expect(state.activeMessageId).toBe('r2')
    expect(state.lastDeltaAt).toBe(42)

    h.machine.handleRecord(record(14, 'part/end', { runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', content: '1 2 3', startedAt: 1, endedAt: 2 }))
    h.machine.handleRecord(record(15, 'request/recipe', { runId: 'r2', requestIndex: 1, providerId: 'fake', modelId: 'fake-1', systemHash: 's', messages: [], environmentHash: 'e' }))
    h.machine.handleChunk({ ...chunk('r2', '一', 1), requestIndex: 1 })
    h.flush()
    state = h.machine.getState()
    expect(state.messages.slice(-4).map((m) => m.id)).toEqual(['m2', 'r2', 'm3', 'r2#1'])
    expect(state.activeMessageId).toBe('r2#1')
    expect(selectEngineBusy(state)).toBe(true)
    expect(state.lastDeltaAt).toBe(42)
    expect(state.messages.at(-1)).toMatchObject({ id: 'r2#1', content: '一', isStreaming: true })
    expect(state.messages.at(-3)).toMatchObject({ id: 'r2', content: '1 2 3' })

    h.machine.handleRecord(record(16, 'part/end', { runId: 'r2', requestIndex: 1, partIndex: 0, kind: 'text', content: '一 二 三', startedAt: 3, endedAt: 4 }))
    h.machine.handleRecord(record(17, 'run/end', { runId: 'r2', outcome: 'completed' }))
    h.flush()
    state = h.machine.getState()
    expect(state.activeMessageId).toBeUndefined()
    expect(state.messages.slice(-4).map((m) => [m.id, m.content])).toEqual([['m2', '数到三'], ['r2', '1 2 3'], ['m3', '用中文'], ['r2#1', '一 二 三']])
  })

  it('通知:别的会话推来的那一条进 ledgerNotices(排在哪条消息之前);没变就还是同一份,聊天区不为它重渲', async () => {
    const h = await opened()
    expect(h.machine.getState().ledgerNotices).toEqual([])
    h.machine.handleRecord(record(10, 'notice/posted', { id: 'n1', branchId: 'main', kind: 'reply', from: { sessionId: 'thread-t', runId: 'rt', by: 'core', title: 'T1' }, text: '查完了' }))
    h.flush()
    const first = h.machine.getState().ledgerNotices!
    expect(first).toEqual([{ id: 'n1', level: 'info', who: t('chat.ledgerNotice.reply', { from: 'T1' }), message: '查完了', openSessionId: 'thread-t' }])
    h.machine.handleRecord(record(11, 'session/renamed', { title: '改名', by: 'user' }))
    h.flush()
    expect(h.machine.getState().ledgerNotices).toBe(first)
    h.machine.handleRecord(record(12, 'message/user', { id: 'm2', branchId: 'main', content: '好', attachments: [], source: 'user' }))
    h.flush()
    expect(h.machine.getState().ledgerNotices).toEqual([{ ...first[0], beforeMessageId: 'm2' }])
  })

  it('压缩摘要是一枚引用:与正文一起排队取 session.blob,取到换上全文', async () => {
    const ref = { hash: 'e'.repeat(64), bytes: 90_000, mime: 'text/plain' }
    const { records } = fixture('basic-turn')
    const fold = foldAll('basic', [...records, record(20, 'session/compacted', { throughMessageId: 'r1', summary: { ref }, by: 'ext:history-compact' })])
    const h = harness('basic', { get: () => fold, blob: () => ({ hash: ref.hash, bytes: 90_000, mime: 'text/plain', text: '摘要全文' }) })
    await h.machine.open()
    const seam = () => h.machine.getState().messages.find((m) => m.role === 'system')
    expect(seam()?.content).toContain(formatBytes(90_000))
    await until(() => h.backend.named('blob').length === 1, '排队取摘要')
    expect(h.backend.named('blob')[0]?.input).toEqual({ sessionId: 'basic', hash: ref.hash })
    await until(() => h.pendingFrames() > 0, '取到之后排了一帧推屏')
    h.flush()
    expect(JSON.parse(seam()!.content).summary).toBe('摘要全文')
  })
})


function asking(): { fold: FoldedSession; rest: SealedSessionRecord[] } {
  const { records } = fixture('tool-and-permission')
  return { fold: foldAll('tool', records.slice(0, 6)), rest: records.slice(6) }
}

const ALWAYS = '`cat` 这类以后不问(本项目)'

function pendingCard(over: Record<string, unknown> = {}) {
  return { sessionId: 'tool', runId: 'r1', requestId: 'p1', toolCallId: 't1', title: '读取 a.ts', effects: ['fs_read'], alwaysLabel: ALWAYS, ...over }
}

async function askingOpened(handlers: Record<string, Handler> = {}, cards: unknown[] = [pendingCard()]) {
  const { fold, rest } = asking()
  const h = harness('tool', { get: () => fold, pendingPermissions: () => cards, ...handlers })
  await h.machine.open()
  await until(() => 't1' in h.machine.getState().permissions, '卡上车道')
  return { ...h, rest }
}

const lane = (machine: NextChatMachine) => machine.getState().permissions

describe('chat-machine-next:权限卡(笔 10)', () => {
  it('卡出现:折账里有一张在等 → 问一次 pendingPermissions,问回来之前不上车道;回来后卡挂在调用 t1 上,说法与「以后不问」的字是它答的', async () => {
    const { fold } = asking()
    const answer = held<unknown>()
    const h = harness('tool', { get: () => fold, pendingPermissions: () => answer.promise })
    await h.machine.open()
    await until(() => h.backend.named('pendingPermissions').length === 1, '问了一次')
    expect(h.backend.named('pendingPermissions')[0]?.input).toEqual({ sessionId: 'tool' })
    expect(lane(h.machine)).toEqual({})
    expect(lastCall(h.machine)).toMatchObject({ id: 't1', status: 'pending', requiresConfirmation: true })
    answer.release([pendingCard()])
    await until(() => 't1' in lane(h.machine), '卡上车道')
    expect(lane(h.machine).t1).toMatchObject({ permissionId: 'p1', title: '读取 a.ts', type: 'read', canRespond: true, toolAlways: { label: ALWAYS } })
    expect(lane(h.machine).t1?.answered).toBeUndefined()
    h.machine.dispose()
  })

  it('同一会话同时一发:在飞期间又到一张卡的记录只攒着,回来再问一次;两张都上车道', async () => {
    const { fold } = asking()
    const first = held<unknown>()
    const answers = [() => first.promise, () => [pendingCard(), pendingCard({ requestId: 'p2', toolCallId: 't2', title: '读取 b.ts' })]]
    const h = harness('tool', { get: () => fold, pendingPermissions: () => answers.shift()!() })
    await h.machine.open()
    await until(() => h.backend.named('pendingPermissions').length === 1, '第一发')
    h.machine.handleRecord(record(7, 'toolCall/call', { runId: 'r1', requestIndex: 0, id: 't2', toolId: 'read', args: { path: 'b.ts' } }))
    h.machine.handleRecord(record(8, 'permission/asked', { runId: 'r1', requestId: 'p2', toolCallId: 't2', title: '读取 b.ts', effects: ['fs_read'] }))
    h.flush()
    await settle()
    expect(h.backend.named('pendingPermissions')).toHaveLength(1)
    first.release([pendingCard()])
    await until(() => h.backend.named('pendingPermissions').length === 2, '回来再问一次')
    await until(() => 't2' in lane(h.machine), '第二张上车道')
    expect(Object.keys(lane(h.machine))).toEqual(['t1', 't2'])
    expect(h.backend.peak('pendingPermissions')).toBe(1)
    h.machine.dispose()
  })

  it('答掉:点下去那一帧卡就变「已允许」、键点不着;发的是 respondPermission({requestId, decision: allow});收尾归 permission/answered 记录', async () => {
    const h = await askingOpened({ respondPermission: () => ({ answered: true }) })
    const before = lane(h.machine).t1
    h.machine.getState().respondPermission('t1', 'once')
    expect(lane(h.machine).t1).toMatchObject({ answered: 'once', canRespond: false })
    h.machine.getState().respondPermission('t1', 'once')
    await until(() => h.backend.named('respondPermission').length === 1, '发了一发')
    await settle()
    expect(h.backend.named('respondPermission')).toEqual([{ name: 'respondPermission', input: { sessionId: 'tool', requestId: 'p1', decision: 'allow' } }])
    expect(lane(h.machine).t1).not.toBe(before)
    expect(lane(h.machine).t1?.answered).toBe('once')
    h.machine.handleRecord(h.rest[0]!)
    h.flush()
    expect(lane(h.machine)).toEqual({})
    h.machine.dispose()
  })

  it('别处答掉(渠道回 2、CLI 答、超时收):没点过一下,permission/answered 一到卡就收起', async () => {
    const h = await askingOpened()
    h.machine.handleRecord(record(7, 'permission/answered', { requestId: 'p1', decision: 'deny', by: 'ext:wechat' }))
    h.flush()
    expect(lane(h.machine)).toEqual({})
    expect(h.backend.named('respondPermission')).toEqual([])
    h.machine.dispose()
  })

  it('「以后不问」只在工具给了说法时能答(答 always);没给时那颗键不在,答它是恒等;旧后端那几档(本会话 / 本工作目录)也不发', async () => {
    const offered = await askingOpened({ respondPermission: () => ({ answered: true }) })
    offered.machine.getState().respondPermission('t1', 'always')
    expect(lane(offered.machine).t1).toMatchObject({ answered: 'always', canRespond: false })
    await until(() => offered.backend.named('respondPermission').length === 1, '发了 always')
    expect(offered.backend.named('respondPermission')[0]?.input).toMatchObject({ decision: 'always' })
    offered.machine.dispose()

    const bare = await askingOpened({ respondPermission: () => ({ answered: true }) }, [pendingCard({ alwaysLabel: null })])
    expect(lane(bare.machine).t1?.toolAlways).toEqual({ label: null })
    for (const decision of ['always', 'session', 'workdir'] as const) bare.machine.getState().respondPermission('t1', decision)
    await settle()
    expect(bare.backend.named('respondPermission')).toEqual([])
    expect(lane(bare.machine).t1).toMatchObject({ canRespond: true })
    bare.machine.getState().respondPermission('t1', 'reject')
    await until(() => bare.backend.named('respondPermission').length === 1, '发了 deny')
    expect(bare.backend.named('respondPermission')[0]?.input).toMatchObject({ decision: 'deny' })
    bare.machine.dispose()
  })

  it('答不出去(具名错误):卡退回能答、留在车道上,当场说一句人话(不是后端带 requestId 的原话)', async () => {
    useNotifyStore.setState({ items: [] })
    const h = await askingOpened({
      respondPermission: () => {
        throw { code: 'NO_PENDING_PERMISSION', message: '没有这张待答的卡:p1' }
      },
    })
    h.machine.getState().respondPermission('t1', 'once')
    expect(lane(h.machine).t1).toMatchObject({ answered: 'once' })
    await until(() => lane(h.machine).t1?.canRespond === true, '卡退回能答')
    expect(lane(h.machine).t1?.answered).toBeUndefined()
    const said = useNotifyStore.getState().items.find((item) => item.source === 'chat.permission')
    expect(said).toMatchObject({ level: 'error', title: t('notify.permissionFailed'), body: t('chat.nextPermissionGone') })
    h.machine.dispose()
  })

  it('问不到也照画(没有「以后不问」那一颗);又接上之后再问一次,补上那一颗', async () => {
    const { fold } = asking()
    let reachable = false
    const h = harness('tool', {
      get: () => fold,
      ledger: () => ({ records: [] }),
      inFlight: () => null,
      pendingPermissions: () => {
        if (!reachable) throw { code: 'INTERNAL', message: '后端忙' }
        return [pendingCard()]
      },
    })
    await h.machine.open()
    await until(() => 't1' in lane(h.machine), '问不到也上车道')
    expect(lane(h.machine).t1).toMatchObject({ title: '读取 a.ts', toolAlways: { label: null } })
    reachable = true
    await h.machine.handleReconnect()
    h.flush()
    await until(() => lane(h.machine).t1?.toolAlways?.label === ALWAYS, '补上「以后不问」')
    expect(h.backend.named('pendingPermissions')).toHaveLength(2)
    h.machine.dispose()
  })
})


function retryRecords(done = true): SealedSessionRecord[] {
  return [
    record(10, 'branch/created', { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'm1' }),
    record(11, 'run/start', { runId: 'r2', branchId: 'b1', userMessageId: 'm1', origin: { sessionId: 'basic', messageId: 'm1' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
    ...(done
      ? [
          record(12, 'part/end', { runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', content: '再答一次', startedAt: 2011, endedAt: 2012 }),
          record(13, 'run/end', { runId: 'r2', outcome: 'completed' }),
        ]
      : []),
  ]
}

function retriedFold(done = true): FoldedSession {
  return foldAll('basic', [...fixture('basic-turn').records, ...retryRecords(done)])
}

const branchesOn = (machine: NextChatMachine, id: string) => machine.getState().messages.find((m) => m.id === id)?.branches

describe('chat-machine-next:当前对话、旧版本与重试', () => {
  beforeEach(() => {
    resetSessionViewStates()
    localStorage.clear()
    useNotifyStore.setState({ items: [] })
  })

  const restored = (seq: number, branchId: string) => record(seq, 'branch/restored', { branchId })

  it('打开就是当前对话:只取一页、不点名分支;旁支再晚有动静也不去看它', async () => {
    const fresh = harness('basic', { get: () => retriedFold() })
    await fresh.machine.open()
    expect(texts(fresh.machine)).toEqual(['user:你好', 'assistant:再答一次'])
    expect(fresh.backend.named('page').map((c) => c.input)).toEqual([{ sessionId: 'basic', limit: NEXT_PAGE_LIMIT }])
    expect(branchesOn(fresh.machine, 'm1')).toEqual({ index: 1, ids: ['main', 'b1'], current: 1 })
    expect(fresh.machine.getState().oldVersion).toBeUndefined()
    fresh.machine.dispose()

    const aside = foldAll('basic', [...fixture('basic-turn').records, record(10, 'branch/created', { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'm1', title: 'fake/a', current: false }), ...retryRecords().slice(1)])
    const compared = harness('basic', { get: () => aside })
    await compared.machine.open()
    expect(texts(compared.machine)).toEqual(['user:你好', 'assistant:你好!'])
    expect(compared.machine.getState().oldVersion).toBeUndefined()
    compared.machine.dispose()
  })

  it('翻到旧版本:取它那一页、说正在看旧版本;上面不能发送、重试、改写;回到当前就又能接着聊,发送从不点名分支', async () => {
    const h = harness('basic', { get: () => retriedFold(), send: (input) => ({ messageId: input.messageId, runId: 'rx', steered: false, queued: false }) })
    await h.machine.open()
    h.machine.getState().showBranch?.('main')
    expect(h.machine.getState().oldVersion).toBeUndefined()
    await until(() => texts(h.machine)[1] === 'assistant:你好!', '取回来换上')
    expect(h.backend.named('page').at(-1)?.input).toEqual({ sessionId: 'basic', branchId: 'main', limit: NEXT_PAGE_LIMIT })
    expect(branchesOn(h.machine, 'm1')).toEqual({ index: 0, ids: ['main', 'b1'], current: 1 })
    expect(h.machine.getState().oldVersion).toEqual({ branchId: 'main', currentRunning: false })
    expect(h.machine.getState().send('发不出去')).toBe(false)
    expect(h.machine.getState().regenerate('r1')).toBe(false)
    expect(await h.machine.getState().editMessage!('m1', '改不了')).toBe(false)
    expect([...h.backend.named('send'), ...h.backend.named('retry'), ...h.backend.named('branch')]).toEqual([])
    const before = h.machine.getState().messages
    h.machine.getState().showBranch?.('nope')
    expect(h.machine.getState().messages).toBe(before)

    h.machine.getState().backToCurrent?.()
    await until(() => texts(h.machine)[1] === 'assistant:再答一次', '回到当前')
    expect(h.machine.getState().oldVersion).toBeUndefined()
    expect(h.machine.getState().send('接着聊')).toBe(true)
    await until(() => h.backend.named('send').length === 1, '发')
    expect(h.backend.named('send')[0]?.input).not.toHaveProperty('branchId')
    h.machine.dispose()
  })

  it('当前对话换了(这里或别的窗口重新生成),没在看旧版本就跟过去、不取页;正在看旧版本就留在旧版本,只说当前对话正在运行', async () => {
    const h = harness('basic', { get: () => fixture('basic-turn').fold })
    await h.machine.open()
    const pages = h.backend.named('page').length
    for (const item of retryRecords()) h.machine.handleRecord(item)
    h.flush()
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:再答一次'])
    h.machine.getState().showBranch?.('main')
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    h.machine.handleRecord(record(14, 'message/user', { id: 'm2', branchId: 'b1', content: '接着', attachments: [], source: 'timer:1' }))
    h.machine.handleRecord(runStart(15, 'r3', 'm2', 'b1'))
    h.flush()
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    expect(h.machine.getState().oldVersion).toEqual({ branchId: 'main', currentRunning: true })
    expect(h.backend.named('page')).toHaveLength(pages)
    h.machine.dispose()
  })

  it('恢复这一版:调 session.restore,记账之前还算旧版本,记账一到它就是当前对话;翻到「当前」那一格等于回到当前', async () => {
    const answer = held<unknown>()
    const h = harness('basic', { get: () => fixture('basic-turn').fold, restore: () => answer.promise })
    await h.machine.open()
    for (const item of retryRecords()) h.machine.handleRecord(item)
    h.flush()
    h.machine.getState().showBranch?.('main')
    const done = h.machine.getState().restoreBranch!('main')
    expect(h.machine.getState().restoring).toBe('main')
    expect(await h.machine.getState().restoreBranch!('main')).toBe(false)
    answer.release({ branchId: 'main' })
    expect(await done).toBe(true)
    expect(h.backend.named('restore').map((c) => c.input)).toEqual([{ sessionId: 'basic', branchId: 'main' }])
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    h.machine.handleRecord(restored(14, 'main'))
    h.flush()
    expect(h.machine.getState()).toMatchObject({ oldVersion: undefined, restoring: undefined })
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    expect(branchesOn(h.machine, 'm1')).toEqual({ index: 0, ids: ['main', 'b1'], current: 0 })
    h.machine.getState().showBranch?.('b1')
    expect(h.machine.getState().oldVersion?.branchId).toBe('b1')
    h.machine.getState().showBranch?.('main')
    expect(h.machine.getState().oldVersion).toBeUndefined()
    h.machine.dispose()
  })

  it('恢复被拒:当前对话还在跑说「先停止再恢复」,别的原因带原话;都留在旧版本', async () => {
    const failures = [{ code: 'SESSION_RUNNING', message: '后端原话' }, { code: 'SESSION_BROKEN', message: '账本坏了' }]
    const h = harness('basic', {
      get: () => retriedFold(),
      restore: () => {
        throw failures.shift()
      },
    })
    await h.machine.open()
    h.machine.getState().showBranch?.('main')
    await until(() => h.machine.getState().oldVersion !== undefined, '翻到旧版本')
    expect(await h.machine.getState().restoreBranch!('main')).toBe(false)
    expect(await h.machine.getState().restoreBranch!('main')).toBe(false)
    expect(useNotifyStore.getState().items.map((item) => item.title).sort()).toEqual([t('notify.restoreBusy'), t('notify.restoreFailed')].sort())
    expect(h.machine.getState()).toMatchObject({ oldVersion: { branchId: 'main', currentRunning: false }, restoring: undefined })
    h.machine.dispose()
  })

  it('发出去还没落账就翻去看旧版本:那一句落账后照样从待发里撤掉', async () => {
    const h = harness('basic', { get: () => fixture('basic-turn').fold, send: (input) => ({ messageId: input.messageId, runId: 'rx', steered: false, queued: false }) })
    await h.machine.open()
    for (const item of retryRecords()) h.machine.handleRecord(item)
    h.flush()
    h.machine.getState().send('在路上')
    await until(() => h.backend.named('send').length === 1, '发')
    h.machine.getState().showBranch?.('main')
    expect(h.machine.getState().overlay).toHaveLength(1)
    h.machine.handleRecord(record(14, 'message/user', { id: h.backend.named('send')[0]!.input.messageId, branchId: 'b1', content: '在路上', attachments: [], source: 'user' }))
    h.flush()
    expect(h.machine.getState().overlay).toEqual([])
    h.machine.dispose()
  })

  it('更深处又换过一次版本:从更早那一处翻回来,落在当前对话上而不是它的上一层', async () => {
    const nested = [
      ...retryRecords(),
      record(14, 'message/user', { id: 'm2', branchId: 'b1', content: '第二句', attachments: [], source: 'user' }),
      runStart(15, 'r3', 'm2', 'b1'),
      record(16, 'run/end', { runId: 'r3', outcome: 'completed' }),
      record(17, 'branch/created', { branchId: 'b2', parentBranchId: 'b1', fromMessageId: 'm2', current: true }),
      runStart(18, 'r4', 'm2', 'b2'),
      record(19, 'run/end', { runId: 'r4', outcome: 'completed' }),
    ]
    const h = harness('basic', { get: () => fixture('basic-turn').fold })
    await h.machine.open()
    for (const item of nested) h.machine.handleRecord(item)
    h.flush()
    expect(branchesOn(h.machine, 'm1')).toEqual({ index: 1, ids: ['main', 'b1'], current: 1 })
    expect(branchesOn(h.machine, 'm2')).toEqual({ index: 1, ids: ['b1', 'b2'], current: 1 })
    h.machine.getState().showBranch?.('main')
    expect(branchesOn(h.machine, 'm1')).toEqual({ index: 0, ids: ['main', 'b1'], current: 1 })
    h.machine.dispose()
  })

  it('重试:对那一轮的用户消息调 session.retry;应答比 branch/created 先到时先立 retryPending、照旧摆根分支,记录一到就换到新分支并撤闩', async () => {
    const answer = held<unknown>()
    const h = harness('basic', { get: () => fixture('basic-turn').fold, retry: () => answer.promise })
    await h.machine.open()
    expect(h.machine.getState().regenerate('r1')).toBe(true)
    expect(h.machine.getState().regenerate('r1')).toBe(false)
    await until(() => h.backend.named('retry').length === 1, '发了重试')
    expect(h.backend.named('retry')[0]?.input).toEqual({ sessionId: 'basic', messageId: 'm1' })
    answer.release({ branchId: 'b1', messageId: 'm1', runId: 'r2' })
    await until(() => h.machine.getState().retryPending !== undefined, '立闩')
    expect(h.machine.getState().retryPending?.messageId).toBe('r1')
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    for (const r of retryRecords(false)) h.machine.handleRecord(r)
    h.flush()
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:'])
    expect(h.machine.getState().activeMessageId).toBe('r2')
    expect(h.machine.getState().retryPending).toBeUndefined()
    expect(branchesOn(h.machine, 'm1')).toEqual({ index: 1, ids: ['main', 'b1'], current: 1 })
    h.machine.dispose()
  })

  it('重试:记录比应答先到就先换到新的那一版,应答到了不立闩;续写段 <runId>#<请求号> 先映射回 runId', async () => {
    const answer = held<unknown>()
    const h = harness('basic', { get: () => fixture('basic-turn').fold, retry: () => answer.promise })
    await h.machine.open()
    expect(h.machine.getState().regenerate('r1#1')).toBe(true)
    await until(() => h.backend.named('retry').length === 1, '发了重试')
    expect(h.backend.named('retry')[0]?.input).toEqual({ sessionId: 'basic', messageId: 'm1' })
    for (const r of retryRecords(false)) h.machine.handleRecord(r)
    h.flush()
    expect(h.machine.getState().activeMessageId).toBe('r2')
    answer.release({ branchId: 'b1', messageId: 'm1', runId: 'r2' })
    await settle()
    expect(h.machine.getState().retryPending).toBeUndefined()
    h.machine.dispose()
  })

  it('重试被拒:这条分支还有一轮在跑 → 说「先停止再重试」;带渠道的会话 → 说不能重试;都不换分支、不立闩', async () => {
    const codes = ['SESSION_RUNNING', 'CHANNEL_NO_BRANCH']
    const h = harness('basic', {
      get: () => fixture('basic-turn').fold,
      retry: () => {
        throw { code: codes.shift(), message: '后端原话' }
      },
    })
    await h.machine.open()
    h.machine.getState().regenerate('r1')
    await until(() => useNotifyStore.getState().items.length === 1, '说了第一句')
    h.machine.getState().regenerate('r1')
    await until(() => useNotifyStore.getState().items.length === 2, '说了第二句')
    expect(useNotifyStore.getState().items.map((item) => item.title).sort()).toEqual([t('chat.nextRetryChannel'), t('notify.retryBusy')].sort())
    expect(h.machine.getState().retryPending).toBeUndefined()
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    h.machine.dispose()
  })

  it('带渠道的会话:retryHidden 为真(动作行不画重试),regenerate 是恒等、不发命令', async () => {
    const records = fixture('basic-turn').records.map((r) =>
      r.type === 'session/created' ? ({ ...r, data: { ...(r.data as object), channel: { id: 'wechat', peer: { kind: 'user', id: 'u1' } } } } as SealedSessionRecord) : r,
    )
    const h = harness('basic', { get: () => foldAll('basic', records), retry: () => ({ branchId: 'b1', messageId: 'm1', runId: 'r2' }) })
    await h.machine.open()
    expect(h.machine.getState().retryHidden).toBe(true)
    expect(h.machine.getState().regenerate('r1')).toBe(false)
    await settle()
    expect(h.backend.named('retry')).toEqual([])
    h.machine.dispose()
  })

  it('权限卡只画看着的那一版上的轮:看旧版本时当前对话那一轮在等的卡不在车道上,回到当前就在', async () => {
    const asked = record(12, 'permission/asked', { runId: 'r2', requestId: 'p9', toolCallId: 't9', title: '要跑一下', effects: ['shell_exec'] })
    const session = foldAll('basic', [...fixture('basic-turn').records, ...retryRecords(false), asked])
    const h = harness('basic', { get: () => session, pendingPermissions: () => [{ sessionId: 'basic', runId: 'r2', requestId: 'p9', toolCallId: 't9', title: '要跑一下', effects: ['shell_exec'], alwaysLabel: null }] })
    await h.machine.open()
    await until(() => Object.keys(h.machine.getState().permissions).length === 1, '当前对话的卡')
    h.machine.getState().showBranch?.('main')
    await until(() => h.machine.getState().oldVersion !== undefined, '翻到旧版本')
    expect(h.machine.getState().permissions).toEqual({})
    h.machine.getState().backToCurrent?.()
    await until(() => Object.keys(h.machine.getState().permissions).length === 1, '回到当前')
    expect(Object.keys(h.machine.getState().permissions)).toEqual(['t9'])
    h.machine.dispose()
  })
})


describe('chat-machine-next:附件(笔 9)', () => {
  const pngOnDisk = () => new File(['png'], 'shot.png', { type: 'image/png' })
  const firstStatus = (machine: NextChatMachine) => (machine.getState().overlay[0] as { status?: string } | undefined)?.status

  async function attachmentHarness(handlers: Record<string, Handler>, paths: Map<File, string>, inputs: { image: boolean; document: boolean } | undefined) {
    const { fold } = fixture('basic-turn')
    const backend = fakeBackend({ get: () => fold, ...handlers })
    const listed: unknown[] = []
    const described: unknown[] = []
    const models = async () =>
      ({
        queries: {
          list: async (input: unknown) => {
            listed.push(input)
            if (!inputs) throw new Error('连不上')
            return { providers: [], models: [{ providerId: 'fake', id: 'fake-1', inputs }] }
          },
        },
      }) as never
    const machine = createNextChatMachine('basic', registry(), {
      api: backend.api,
      raf: (run) => run(),
      now: () => 42,
      models,
      tasks: async () => ({ queries: { describe: async (input: unknown) => (described.push(input), { row: { spaceId: 'default' }, settings: { providerId: 'fake', modelId: 'fake-1' } }) } }) as never,
      attachmentIo: {
        pathOf: (file) => paths.get(file),
        mimeOf: (file) => file.type || 'application/octet-stream',
        readBase64: async (file) => `b64:${file.name}`,
      },
    })
    await machine.open()
    return { machine, backend, listed, described }
  }

  const mention = (path: string) => ({ kindId: 'file', value: { kind: 'fileRef', path } })

  it('真发:@ 出来的文件与本机有路径的文件按 {path} 引用,粘贴的截图交字节;只有文本时不问模型卡', async () => {
    const onDisk = pngOnDisk()
    const pasted = new File(['png'], 'clip.png', { type: 'image/png' })
    const h = await attachmentHarness(
      { send: (input) => ({ messageId: input.messageId, runId: 'r9', steered: false, queued: false }) },
      new Map([[onDisk, '/Users/me/shot.png']]),
      { image: true, document: true },
    )
    h.machine.getState().send('看看 @/w/a.ts', 2, [mention('/w/a.ts')], [onDisk, pasted])
    await until(() => h.backend.named('send').length === 1, '发了')
    expect(h.backend.named('send')[0]?.input.attachments).toEqual([
      { path: '/w/a.ts' },
      { path: '/Users/me/shot.png' },
      { name: 'clip.png', mime: 'image/png', data: 'b64:clip.png' },
    ])
    expect(h.described).toEqual([{ id: 'basic' }])
    expect(h.listed).toEqual([{ providerId: 'fake', spaceId: 'default' }])
    expect(h.machine.getState().overlay[0]).toMatchObject({ status: 'sending' })

    h.machine.getState().send('只有代码 @/w/b.ts', 0, [mention('/w/b.ts')])
    await until(() => h.backend.named('send').length === 2, '又发了')
    expect(h.backend.named('send')[1]?.input.attachments).toEqual([{ path: '/w/b.ts' }])
    expect(h.described).toHaveLength(1)
    h.machine.dispose()
  })

  it('模型卡说收不了图:当场失败、说一句人话、不发;问不到模型卡就照发,让后端判', async () => {
    const onDisk = pngOnDisk()
    const refusing = await attachmentHarness({ send: () => ({}) }, new Map([[onDisk, '/Users/me/shot.png']]), { image: false, document: true })
    refusing.machine.getState().send('看图', 1, undefined, [onDisk])
    await until(() => firstStatus(refusing.machine) === 'failed', '失败')
    expect(refusing.backend.named('send')).toEqual([])
    expect(refusing.machine.getState().overlay[0]).toMatchObject({ error: t('chat.nextAttachmentRefused', { name: 'shot.png' }) })
    refusing.machine.dispose()

    const unknown = await attachmentHarness({ send: (input) => ({ messageId: input.messageId, runId: 'r9', steered: false, queued: false }) }, new Map([[onDisk, '/Users/me/shot.png']]), undefined)
    unknown.machine.getState().send('看图', 1, undefined, [onDisk])
    await until(() => unknown.backend.named('send').length === 1, '照发')
    unknown.machine.dispose()
  })

  it('后端拒了附件(具名错误):那一条变失败,说的是人话不是后端带路径的原话;重试照样带着附件', async () => {
    let refuse = true
    const h = await attachmentHarness(
      {
        send: (input) => {
          if (refuse) throw { code: 'ATTACHMENT_TOO_LARGE', message: '附件超过 32MB:/Users/me/big.bin' }
          return { messageId: input.messageId, runId: 'r9', steered: false, queued: false }
        },
      },
      new Map(),
      { image: true, document: true },
    )
    h.machine.getState().send('看 @/w/big.bin', 0, [mention('/w/big.bin')])
    await until(() => firstStatus(h.machine) === 'failed', '失败')
    const failed = h.machine.getState().overlay[0]!
    expect(failed).toMatchObject({ error: t('chat.nextAttachmentTooLarge') })
    refuse = false
    h.machine.getState().retry(failed.id)
    await until(() => h.backend.named('send').length === 2, '重试')
    expect(h.backend.named('send')[1]?.input.attachments).toEqual([{ path: '/w/big.bin' }])
    h.machine.dispose()
  })

  it('用户消息上的附件摆成气泡认的那一形:名字、路径、mime、大小,外加它是哪条消息的第几个(预览按它问)', async () => {
    const records = [
      ...fixture('basic-turn').records,
      record(10, 'message/user', {
        id: 'm2', branchId: 'main', content: '看图', source: 'user',
        attachments: [{ path: '/Users/me/shot.png', name: 'shot.png', mime: 'image/png', bytes: 3, sha256: 'a'.repeat(64) }],
      }),
    ]
    const h = harness('basic', { get: () => foldAll('basic', records) })
    await h.machine.open()
    const m2 = h.machine.getState().messages.find((m) => m.id === 'm2')
    expect(m2?.attachments).toEqual([
      { id: 'm2:attachment:0', fileName: 'shot.png', filePath: '/Users/me/shot.png', mimeType: 'image/png', size: 3, slot: { messageId: 'm2', index: 0 } },
    ])
    h.machine.dispose()
  })
})


function longRecords(turns: number, toolAt?: number): SealedSessionRecord[] {
  const records: SealedSessionRecord[] = [
    record(1, 'ledger/opened', { ledger: 'session', version: 1, id: 'basic' }),
    record(2, 'session/created', { kind: 'chat', title: '长会话' }),
  ]
  const next = (type: string, data: Record<string, unknown>) => record(records.length + 1, type, data)
  for (let i = 0; i < turns; i += 1) {
    records.push(next('message/user', { id: `u${i}`, branchId: 'main', content: `问 ${i}`, attachments: [], source: 'user' }))
    records.push(runStart(records.length + 1, `a${i}`, `u${i}`))
    if (i === toolAt) {
      records.push(next('toolCall/call', { runId: `a${i}`, requestIndex: 0, id: `call-${i}`, toolId: 'mcp_query', args: { q: i } }))
      records.push(next('toolCall/result', { runId: `a${i}`, id: `call-${i}`, result: { text: '前 32KB', fullBytes: 90_000 }, ok: true, decision: 'allow' }))
    }
    records.push(next('part/end', { runId: `a${i}`, requestIndex: 0, partIndex: 0, kind: 'text', content: `答 ${i}`, startedAt: 1, endedAt: 2 }))
    records.push(next('run/end', { runId: `a${i}`, outcome: 'completed' }))
  }
  return records
}

const longSession = (turns: number, toolAt?: number): FoldedSession => foldAll('basic', longRecords(turns, toolAt))

describe('chat-machine-next:按页取(笔 11)', () => {
  beforeEach(() => {
    resetSessionViewStates()
    localStorage.clear()
  })

  it('冷载只取最新那一页、还有更早的;loadOlder 按游标取前一页拼到前面(olderTick +1、loadingOlder 先真后假),在飞时再翻是恒等;翻到头之后 loadOlder 答 false', async () => {
    const whole = longSession(40)
    const h = harness('basic', { get: () => whole })
    await h.machine.open()
    expect(h.machine.getState().messages).toHaveLength(NEXT_PAGE_LIMIT)
    expect(texts(h.machine).at(-1)).toBe('assistant:答 39')
    expect(h.machine.getState()).toMatchObject({ hasMoreBefore: true, loadingOlder: false, olderTick: 0 })

    expect(h.machine.getState().loadOlder()).toBe(true)
    expect(h.machine.getState().loadingOlder).toBe(true)
    expect(h.machine.getState().loadOlder()).toBe(false)
    await until(() => h.machine.getState().olderTick === 1, '前一页拼上')
    expect(h.backend.named('page')[1]?.input).toEqual({ sessionId: 'basic', branchId: 'main', before: 'u28', limit: NEXT_PAGE_LIMIT })
    expect(h.machine.getState().messages).toHaveLength(2 * NEXT_PAGE_LIMIT)
    expect(h.machine.getState().loadingOlder).toBe(false)
    const tail = h.machine.getState().messages.at(-1)

    while (h.machine.getState().hasMoreBefore) {
      const tick = h.machine.getState().olderTick
      expect(h.machine.getState().loadOlder()).toBe(true)
      await until(() => h.machine.getState().olderTick === tick + 1, '再翻一页')
    }
    expect(texts(h.machine)).toEqual(foldedView(whole).messages.map((m) => `${m.role}:${m.content}`))
    expect(h.machine.getState().messages.at(-1)).toBe(tail)
    expect(h.machine.getState().loadOlder()).toBe(false)
    h.machine.dispose()
  })

  it('取不到前一页:一格不动(手里那几页照旧、还有更早的),再翻就是再发一次', async () => {
    const whole = longSession(30)
    let fail = true
    const h = harness('basic', {
      get: () => whole,
      page: (input) => {
        if (input.before && fail) throw { code: 'SESSION_NOT_FOUND', message: '后端那一下没答上' }
        return pageOf(whole, 'main', { limit: input.limit as number, ...(typeof input.before === 'string' ? { before: input.before } : {}) })
      },
    })
    await h.machine.open()
    const before = h.machine.getState().messages
    h.machine.getState().loadOlder()
    await until(() => !h.machine.getState().loadingOlder, '那一发回来')
    expect(h.machine.getState().messages).toBe(before)
    expect(h.machine.getState()).toMatchObject({ hasMoreBefore: true, olderTick: 0, status: 'ready' })
    fail = false
    expect(h.machine.getState().loadOlder()).toBe(true)
    await until(() => h.machine.getState().olderTick === 1, '再翻一次')
    h.machine.dispose()
  })

  it('展开一张卡,那次调用所在的消息不在手里(机器重建过,只有最新那一页):先往上翻到它那一页,再取全文', async () => {
    const whole = longSession(40, 3)
    const reference = toolResultReference(foldedView(whole).messages.find((m) => m.id === 'a3')!.toolCalls![0]!)!
    const h = harness('basic', { get: () => whole, toolOutput: () => ({ text: '完整的' }) })
    await h.machine.open()
    expect(h.machine.getState().messages.some((m) => m.id === 'a3')).toBe(false)
    h.machine.getState().fetchToolResult(reference)
    expect(h.machine.getState().toolResults).toEqual({ [pageResultKey(reference)]: 'loading' })
    await until(() => h.backend.named('toolOutput').length === 1, '翻到那一页再取')
    expect(h.backend.named('toolOutput')[0]?.input).toEqual({ sessionId: 'basic', callId: 'call-3' })
    expect(h.backend.named('page').length).toBeGreaterThan(1)
    await until(() => (h.machine.getState().messages.find((m) => m.id === 'a3')?.toolCalls?.[0]?.result as { output?: string } | undefined)?.output === '完整的', '全文换上')
    expect(h.machine.getState().toolResults).toEqual({})
    h.machine.dispose()
  })

  it('补齐接不上时重取那几页:最新那一页起往上翻到盖住手里最早那一条,屏上那一截不缩', async () => {
    const records = longRecords(40)
    let whole = foldAll('basic', records)
    const h = harness('basic', {
      get: () => whole,
      ledger: () => ({ records: [record(whole.lastSeq + 3, 'message/user', { id: 'late', branchId: 'main', content: '后来的', attachments: [], source: 'user' })] }),
    })
    await h.machine.open()
    h.machine.getState().loadOlder()
    await until(() => h.machine.getState().olderTick === 1, '翻上一页')
    const held = h.machine.getState().messages.length
    const oldest = h.machine.getState().messages[0]!.id
    whole = foldAll('basic', [...records, record(whole.lastSeq + 1, 'message/user', { id: 'late', branchId: 'main', content: '后来的', attachments: [], source: 'user' })])
    h.machine.handleRecord(record(whole.lastSeq + 5, 'message/user', { id: 'later', branchId: 'main', content: '更后来的', attachments: [], source: 'user' }))
    await until(() => texts(h.machine).at(-1) === 'user:后来的', '重取那几页')
    expect(h.backend.named('ledger')).toHaveLength(1)
    expect(h.machine.getState().messages[0]!.id).toBe(oldest)
    expect(h.machine.getState().messages.length).toBe(held + 1)
    h.machine.dispose()
  })
})


function twoTurnRecords(): SealedSessionRecord[] {
  return [
    ...fixture('basic-turn').records,
    record(10, 'message/user', { id: 'm2', branchId: 'main', content: '第二句', attachments: [{ path: '/tmp/a.txt', name: 'a.txt', mime: 'text/plain', bytes: 3, sha256: 'x' }], source: 'user' }),
    runStart(11, 'r2', 'm2'),
    record(12, 'part/end', { runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', content: '第二答', startedAt: 2011, endedAt: 2012 }),
    record(13, 'run/end', { runId: 'r2', outcome: 'completed' }),
  ]
}

function fakeCompare(answer: () => unknown) {
  const starts: Array<Record<string, unknown>> = []
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    const input = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    starts.push(input)
    try {
      return new Response(JSON.stringify(answer()), { status: 200 })
    } catch (error) {
      const { code, message } = error as { code: string; message: string }
      return new Response(JSON.stringify({ error: { code, message } }), { status: 400 })
    }
  }
  const client = new Client(new Transport({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch }))
  return { api: async () => client.of(modelCompareContract), starts }
}

describe('chat-machine-next:改了再发(10-26)', () => {
  it('改第二句:从它之前那条回答往后换成新的,新的折进来才换过去;改过的话作为 overlay 发进当前对话,原来那句的附件按路径带上;原来那一版留着', async () => {
    const h = harness('basic', {
      get: () => foldAll('basic', twoTurnRecords()),
      branch: () => ({ branchId: 'e1' }),
      send: (input) => ({ messageId: input.messageId, runId: 'r3', steered: false, queued: false }),
    })
    await h.machine.open()
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!', 'user:第二句', 'assistant:第二答'])
    const editing = h.machine.getState().editMessage!('m2', '第二句改')
    await until(() => h.backend.named('branch').length === 1, '开了分支')
    expect(h.backend.named('branch')[0]?.input).toEqual({ sessionId: 'basic', fromMessageId: 'r1' })
    await settle()
    expect(h.machine.getState().overlay).toEqual([])
    h.machine.handleRecord(record(14, 'branch/created', { branchId: 'e1', parentBranchId: 'main', fromMessageId: 'r1', current: true }))
    h.flush()
    expect(await editing).toBe(true)
    expect(texts(h.machine)).toEqual(['user:你好', 'assistant:你好!'])
    expect(h.machine.getState().overlay.map((entry) => (entry.kind === 'pending' ? entry.text : null))).toEqual(['第二句改'])
    await until(() => h.backend.named('send').length === 1, '发进新分支')
    expect(h.backend.named('send')[0]?.input).toMatchObject({ sessionId: 'basic', text: '第二句改', attachments: [{ path: '/tmp/a.txt' }] })
    expect(h.backend.named('send')[0]?.input).not.toHaveProperty('branchId')
    expect(h.machine.getState().oldVersion).toBeUndefined()
    h.machine.dispose()
  })

  it('改第一句:分叉点是会话开头(fromMessageId null);这条分支在跑时不开分支、说一句;后端拒了说一句、答 false', async () => {
    const h = harness('basic', {
      get: () => fixture('basic-turn').fold,
      branch: () => {
        throw { code: 'SESSION_RUNNING', message: '后端原话' }
      },
    })
    await h.machine.open()
    expect(await h.machine.getState().editMessage!('m1', '你好呀')).toBe(false)
    expect(h.backend.named('branch')[0]?.input).toEqual({ sessionId: 'basic', fromMessageId: null })
    expect(useNotifyStore.getState().items.map((item) => item.title)).toContain(t('chat.edit.busy'))
    h.machine.handleRecord(record(10, 'message/user', { id: 'm9', branchId: 'main', content: '再说', attachments: [], source: 'user' }))
    h.machine.handleRecord(runStart(11, 'r9', 'm9'))
    h.flush()
    expect(selectEngineBusy(h.machine.getState())).toBe(true)
    expect(await h.machine.getState().editMessage!('m1', '你好呀')).toBe(false)
    expect(h.backend.named('branch')).toHaveLength(1)
    h.machine.dispose()
  })
})

describe('chat-machine-next:换几个模型对比(10-26)', () => {
  it('这一句的原话交给 modelCompare.start,分叉点是它之前那条(第二句是 r1);起成了屏幕不动;少于两个模型不发', async () => {
    const compare = fakeCompare(() => ({ jobId: 'j1' }))
    const backend = fakeBackend({ get: () => foldAll('basic', twoTurnRecords()) })
    const frames: Array<() => void> = []
    const machine = createNextChatMachine('basic', registry(), { api: backend.api, compare: compare.api, raf: (run) => frames.push(run), now: () => 42 })
    await machine.open()
    const models = [{ providerId: 'fake', modelId: 'fake-1' }, { providerId: 'fake', modelId: 'fake-counted' }]
    expect(await machine.getState().compareModels!('m2', models.slice(0, 1))).toBe(false)
    expect(compare.starts).toEqual([])
    expect(await machine.getState().compareModels!('m2', models)).toBe(true)
    expect(compare.starts).toEqual([{ sessionId: 'basic', prompt: '第二句', models, fromMessageId: 'r1' }])
    expect(texts(machine)).toEqual(['user:你好', 'assistant:你好!', 'user:第二句', 'assistant:第二答'])
    machine.dispose()
  })
})
