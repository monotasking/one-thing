import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SESSION_EVENT_TYPES } from '@shared/events/session-events'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import type { SessionStreamPayload } from '@shared/events/envelope'
import type { PermissionInfo } from '@shared/ipc/permissions'
import type { SessionMeta } from '@shared/ipc/chat'
import type { SessionLifecycleEvent } from '@onething/backend-client/events/session-lifecycle'
import { configureChatPort, type ChatPort } from './chat-port'
import { configureSessionsPort } from './sessions-port'
import { configureSpacesPort } from './spaces-port'
import { useSessionsSource } from './sessions-source'
import { useWorkspaceStore } from '../workspace/store'
import { DEFAULT_SPACE_ID } from '../workspace/types'
import { useNotifyStore } from '../services/notify-store'
import {
  chatSources,
  CHAT_SOURCE_DOCK_LIMIT,
  selectEngineBusy,
  useChatSource,
} from './chat-source'
/* 机器的几个时长 / 页数参数随机器搬进了旧实现(S4-b 笔 1),从它那里读。 */
import {
  ABORT_SETTLE_MS,
  CHAT_PAGE_HUNT_LIMIT,
  REFOLD_THROTTLE_MS,
  RETRY_SETTLE_MS,
} from './chat-machine-legacy'
import { resetSessionViewStates, saveSessionScrollAnchor } from './session-view-state'
import { t } from '../i18n'
import { anchorMessage } from '../content/assemble/anchor'
import { dumpPerf } from '../services/perf'

/**
 * 聊天数据源的判据 —— 全是纯逻辑,所以这里一台 core 都不起:端口换成假的,
 * 喂进去的是真词汇的账本行(与 `events.jsonl` 逐字同形)。
 *
 * 钉住的四件事:起底、增量折、缺号重折(节流)、活尾巴的接管与丢弃。
 */

const T0 = 1_700_000_000_000
const SESSION = 's1'

type Ledger = { seq: number; time: number; type: string; data: unknown }

const created = (seq: number): Ledger => ({
  seq,
  time: T0,
  type: 'session/created',
  data: { sessionId: SESSION },
})

const userMessage = (seq: number, id: string, content: string): Ledger => ({
  seq,
  time: T0,
  type: 'user/message',
  data: { message: { id, role: 'user', content, timestamp: T0 } },
})

const runStart = (seq: number, runId: string, assistantMessageId: string): Ledger => ({
  seq,
  time: T0,
  type: 'run/start',
  data: { runId, kind: 'chat', assistantMessageId, timestamp: T0 },
})

/** 打包行 —— 消费侧不自己 decode,归约器里的解码器负责展开(定律二)。 */
/**
 * R2:一条**盖过章**的裸 delta(R1 的身份章)。
 *
 * 新路只认盖过章的 delta —— 没章的那种是「没走过引擎铸章机」的旁路正文,
 * 由账本负责(见 `chat-source` 的 onStream)。测试因此照真机的样子盖章。
 */
const stamped = (
  messageId: string,
  charOffset: number,
  text: string,
  over: { partIndex?: number; kind?: 'text' | 'reasoning'; placement?: 'top' | 'inline' } = {},
) => ({
  type: over.kind === 'reasoning' ? 'reasoning-delta' : 'text-delta',
  ...(over.kind === 'reasoning' ? { reasoning: text } : { text }),
  messageId,
  ...(over.placement ? { placement: over.placement } : {}),
  stamp: {
    messageId,
    runId: 'r1',
    requestIndex: 0,
    partIndex: over.partIndex ?? 0,
    kind: over.kind ?? 'text',
    charOffset,
    gen: 0,
  },
})

const chunks = (seq: number, runId: string, messageId: string, text: string[]): Ledger => ({
  seq,
  time: T0,
  type: 'assistant/chunks',
  data: {
    runId,
    requestIndex: 0,
    messageId,
    partIndex: 0,
    kind: 'text',
    time0: T0,
    dt: text.map((_, index) => index),
    text,
  },
})

const runEnd = (seq: number, runId: string): Ledger => ({
  seq,
  time: T0,
  type: 'run/end',
  data: { runId, outcome: 'completed' },
})

interface Harness {
  port: ChatPort
  listRawCalls: number
  ledger: Ledger[]
  sent: string[]
  /**
   * 端口收到的每一次发送的**整条**载荷 —— `sent` 只记正文,而 09-13 之后
   * 「壳有没有把预铸的 id 带出去」是这条链的判据,它只在这一格里看得见。
   */
  sentCommands: { content: string; messageId?: string; files?: readonly File[] }[]
  /** 端口收到的每一次 abort 的 sessionId —— 「打空的 abort 一次都不许发」靠它钉。 */
  aborted: string[]
  /** 端口收到的每一次重跑的 messageId。 */
  retried: string[]
  sendResult: () => Promise<{ success: boolean; error?: string }>
  abortResult: () => Promise<{ success: boolean; error?: string }>
  retryResult: () => Promise<{ success: boolean; error?: string }>
  /** `permission.getPending` 交回去的那一份(对账口的夹具)。 */
  pending: PermissionInfo[]
  /** 对账口被问过几次 —— 「起底之后对一次账」靠它钉。 */
  pendingCalls: number
  /** 端口收到的每一次应答的载荷。**「无新字段」那条反证读的就是它。** */
  responded: { toolCallId: string; decision: string }[]
  respondResult: () => Promise<{ success: boolean; error?: string }>
  emitEvent(envelope: SessionEventEnvelope): void
  emitLedger(record: Ledger): void
  emitStream(payload: SessionStreamPayload): void
  reconnect(): void
}

function harness(initial: Ledger[]): Harness {
  const eventSubs: ((envelope: SessionEventEnvelope) => void)[] = []
  const streamSubs: ((payload: SessionStreamPayload) => void)[] = []
  const reconnectSubs: (() => void)[] = []
  const h: Harness = {
    listRawCalls: 0,
    ledger: [...initial],
    sent: [],
    sentCommands: [],
    aborted: [],
    retried: [],
    sendResult: async () => ({ success: true }),
    abortResult: async () => ({ success: true }),
    retryResult: async () => ({ success: true }),
    pending: [],
    pendingCalls: 0,
    responded: [],
    respondResult: async () => ({ success: true }),
    port: {
      ready: async () => undefined,
      /*
       * 页那条路在这只假端口上**说不**(工单 5 ③)—— 于是这一台退回整份账本,
       * 也就是这些用例本来就在测的那条路。假端口给一份空页会把树画成空的,
       * 那是造事实;说不才是它此刻的真话。
       */
      readPage: () => Promise.reject(new Error('no page in this fake port')),
      readToolResult: () => Promise.resolve(undefined),
      listRaw: async () => {
        h.listRawCalls += 1
        return { events: [...h.ledger] as never }
      },
      readBlob: async () => ({}),
      onSessionEvent: (callback) => {
        eventSubs.push(callback)
        return () => void eventSubs.splice(eventSubs.indexOf(callback), 1)
      },
      onSessionStream: (callback) => {
        streamSubs.push(callback)
        return () => void streamSubs.splice(streamSubs.indexOf(callback), 1)
      },
      onReconnect: (callback: () => void) => {
        reconnectSubs.push(callback)
        return () => void reconnectSubs.splice(reconnectSubs.indexOf(callback), 1)
      },
      sendMessage: async (_sessionId, content, messageId, files) => {
        h.sent.push(content)
        h.sentCommands.push({ content, messageId, ...(files ? { files } : {}) })
        return h.sendResult()
      },
      abort: async (sessionId) => {
        h.aborted.push(sessionId)
        return h.abortResult()
      },
      retryMessage: async (_sessionId, messageId) => {
        h.retried.push(messageId)
        return h.retryResult()
      },
      listPendingPermissions: async () => {
        h.pendingCalls += 1
        return { success: true, pending: [...h.pending] }
      },
      respondPermission: async (_sessionId, toolCallId, decision) => {
        h.responded.push({ toolCallId, decision })
        return h.respondResult()
      },
    },
    emitEvent: (envelope) => eventSubs.forEach((fn) => fn(envelope)),
    emitLedger: (record) =>
      h.emitEvent({
        sessionId: SESSION,
        sequence: record.seq,
        timestamp: T0,
        event: { type: SESSION_EVENT_TYPES.SESSION_LEDGER_EVENT, record } as never,
      }),
    emitStream: (payload) => streamSubs.forEach((fn) => fn(payload)),
    reconnect: () => reconnectSubs.forEach(fn => fn()),
  }
  return h
}

/** 推屏按帧合并 —— 断言前把那一帧等掉。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

const state = () => useChatSource.getState()
const ids = () => state().messages.map((message) => message.id)

beforeEach(() => {
  useChatSource.getState().reset()
})

afterEach(() => {
  useChatSource.getState().reset()
  configureChatPort(undefined)
  vi.useRealTimers()
})

describe('起底:进会话 = listRaw 全量折', () => {
  it('折出来的就是 core 归约器的输出,渲染层零拼装', async () => {
    const h = harness([
      created(1),
      userMessage(2, 'm1', '你好'),
      runStart(3, 'r1', 'a1'),
      chunks(4, 'r1', 'a1', ['你', '好']),
      runEnd(5, 'r1'),
    ])
    configureChatPort(h.port)

    await state().open(SESSION)
    await settle()

    expect(state().status).toBe('ready')
    expect(ids()).toEqual(['m1', 'a1'])
    expect(state().messages[1].content).toBe('你好')
    // run 收了 = 没有在跑的那一条。
    expect(state().activeMessageId).toBeUndefined()
  })

  it('空账本是一棵空树,不是错误', async () => {
    const h = harness([])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    expect(state().status).toBe('ready')
    expect(state().messages).toEqual([])
  })

  it('没有当前会话时归零,不把上一条会话的树留在屏幕上', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '你好')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    expect(ids()).toEqual(['m1'])

    await state().open('')
    expect(state().status).toBe('idle')
    expect(state().messages).toEqual([])
  })
})

describe('增量:账本活事件一条一条折', () => {
  it('seq 接得上就当场折进去,不再拉 listRaw', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '第一句')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    expect(h.listRawCalls).toBe(1)

    h.emitLedger(userMessage(3, 'm2', '第二句'))
    await settle()

    expect(ids()).toEqual(['m1', 'm2'])
    expect(h.listRawCalls).toBe(1)
  })

  it('旧行是重折之后的回声,丢掉(幂等)', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '第一句')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitLedger(userMessage(2, 'm1', '第一句'))
    await settle()
    expect(ids()).toEqual(['m1'])
  })

  it('别的会话的信封一律不看', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '第一句')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitEvent({
      sessionId: 'another',
      sequence: 3,
      timestamp: T0,
      event: {
        type: SESSION_EVENT_TYPES.SESSION_LEDGER_EVENT,
        record: userMessage(3, 'mX', '别人的'),
      } as never,
    })
    await settle()
    expect(ids()).toEqual(['m1'])
  })

  it('run 开着的时候 activeMessageId 指向那条助手消息', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '你好')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitLedger(runStart(3, 'r1', 'a1'))
    await settle()
    expect(state().activeMessageId).toBe('a1')

    h.emitLedger(runEnd(4, 'r1'))
    await settle()
    expect(state().activeMessageId).toBeUndefined()
  })
})

describe('缺号:不补拼,整会话重折(节流合并)', () => {
  it('结束事件在断线期间丢失:重连后即使没有下一条事件也会退出生成', async () => {
    const h = harness([created(1), runStart(2, 'r1', 'a1'), chunks(3, 'r1', 'a1', ['已经写完'])])
    configureChatPort(h.port)
    await state().open(SESSION)
    expect(state().activeMessageId).toBe('a1')
    const visible = state().messages
    h.ledger.push(runEnd(4, 'r1')) // 已落账,但推送断了;不 emitLedger。
    vi.useFakeTimers()
    h.reconnect()
    expect(state().messages).toBe(visible)
    await vi.advanceTimersByTimeAsync(REFOLD_THROTTLE_MS + 100)
    expect(state().activeMessageId).toBeUndefined()
    expect(state().messages.find(m => m.id === 'a1')?.content).toBe('已经写完')
    expect(h.listRawCalls).toBe(2)
    vi.useRealTimers()
  })

  it('重连时仍在执行:核对后继续生成,不能用断线或静默时间判完成', async () => {
    const h = harness([created(1), runStart(2, 'r1', 'a1'), chunks(3, 'r1', 'a1', ['还在思考'])])
    configureChatPort(h.port)
    await state().open(SESSION)
    vi.useFakeTimers()
    h.reconnect()
    h.reconnect()
    await vi.advanceTimersByTimeAsync(REFOLD_THROTTLE_MS + 100)
    expect(state().activeMessageId).toBe('a1')
    expect(h.listRawCalls).toBe(2)
    vi.useRealTimers()
  })

  it('核对请求在飞时又重连:旧快照返回后再核对,不能漏掉刚完成的状态', async () => {
    const h = harness([created(1), runStart(2, 'r1', 'a1'), chunks(3, 'r1', 'a1', ['写完'])])
    configureChatPort(h.port)
    await state().open(SESSION)
    const old = [...h.ledger]
    const read = h.port.listRaw
    let release!: () => void
    h.port.listRaw = vi.fn().mockImplementationOnce(() => new Promise(resolve => {
      release = () => resolve({ events: old })
    })).mockImplementation(read)
    vi.useFakeTimers()
    h.reconnect()
    await vi.advanceTimersByTimeAsync(REFOLD_THROTTLE_MS + 100)
    h.ledger.push(runEnd(4, 'r1'))
    h.reconnect()
    release()
    await vi.advanceTimersByTimeAsync(REFOLD_THROTTLE_MS + 100)
    expect(h.port.listRaw).toHaveBeenCalledTimes(2)
    expect(state().activeMessageId).toBeUndefined()
    vi.useRealTimers()
  })

  it('缺号触发一次 listRaw 重折,窗口内的多次缺号塌成一次', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '第一句')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    expect(h.listRawCalls).toBe(1)

    vi.useFakeTimers()
    // 断线重连补发时的样子:seq 4 先到,3 缺着 —— 不许拿 4 拼一棵半树。
    h.ledger.push(userMessage(3, 'm2', '第二句'), userMessage(4, 'm3', '第三句'))
    h.emitLedger(userMessage(4, 'm3', '第三句'))
    h.emitLedger(userMessage(5, 'm4', '第四句'))
    expect(h.listRawCalls).toBe(1)

    await vi.advanceTimersByTimeAsync(REFOLD_THROTTLE_MS + 100)
    vi.useRealTimers()
    await settle()

    expect(h.listRawCalls).toBe(2)
    // 重折读的是**此刻整份账本**,缺的那条自己补上了;重折在飞时到达的 seq 5
    // **攒着不丢**(广播的事件必然已落盘,快照只是比它旧),排空回放后也在 ——
    // 从前这里丢掉它,重折一完成又缺号,3s 一轮永远追不上活流。
    expect(ids()).toEqual(['m1', 'm2', 'm3', 'm4'])
  })
})

/**
 * R2:这一组的名字从「活尾巴」改成「活水位」—— 机器换了,**要证的事一个字没变**:
 * 裸 delta 当场上屏、打包行到达不重影不回缩、收尾之后由账本接管。
 * 新路的实现是「每 part 取 max(账本可画长, 活水位)」,所以这几条从结构上恒成立;
 * 用例留着,是因为「结构上恒成立」这句话也得有人替屏幕验一次。
 */
describe('活水位:平滑上屏,打包行一到就清格', () => {
  it('没有身份章的正文留下丢弃原因,同时刷新收到内容的时间', async () => {
    const h = harness([created(1), runStart(2, 'r1', 'a1')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    const receivedAfter = Date.now()
    h.emitStream({ sessionId: SESSION, chunk: { type: 'text-delta', messageId: 'a1', text: '未盖章内容' } as never })
    await settle()
    expect(state().lastDeltaAt).toBeGreaterThanOrEqual(receivedAfter)
    expect(state().messages.find(message => message.id === 'a1')?.content).not.toContain('未盖章内容')
    expect(dumpPerf().some(entry => entry.name === 'stream.water.drop'
      && entry.detail?.includes('reason=missing-stamp')
      && !entry.detail?.includes('未盖章内容'))).toBe(true)
  })

  it('裸 delta 当场追加到正文上(不等 2s 的打包行)', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '你好'), runStart(3, 'r1', 'a1')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitStream({ sessionId: SESSION, chunk: stamped('a1', 0, '好') as never })
    h.emitStream({ sessionId: SESSION, chunk: stamped('a1', 1, '的') as never })
    await settle()

    expect(state().messages.find((message) => message.id === 'a1')?.content).toBe('好的')
  })

  it('打包行一到,它那一截离开尾巴 —— 不重影', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '你好'), runStart(3, 'r1', 'a1')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitStream({ sessionId: SESSION, chunk: stamped('a1', 0, '好的') as never })
    await settle()
    h.emitLedger(chunks(4, 'r1', 'a1', ['好的']))
    await settle()

    // 账本那份接管;两者逐字节相同(decode∘encode ≡ id),所以屏幕上还是「好的」。
    expect(state().messages.find((message) => message.id === 'a1')?.content).toBe('好的')
  })

  it('尾巴里已经攒着打包窗之后的 delta:打包行只带走自己那截,不整段丢 —— 不回缩', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '你好'), runStart(3, 'r1', 'a1')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitStream({ sessionId: SESSION, chunk: stamped('a1', 0, '好的') as never })
    h.emitStream({ sessionId: SESSION, chunk: stamped('a1', 2, ',继续') as never })
    await settle()
    // 打包行只装了「好的」—— 从前这里整段丢尾巴,「,继续」要等下一条打包行才回来。
    h.emitLedger(chunks(4, 'r1', 'a1', ['好的']))
    await settle()

    expect(state().messages.find((message) => message.id === 'a1')?.content).toBe('好的,继续')
  })

  it('收尾事件把尾巴丢掉(这一轮完了,尾巴不再有主)', async () => {
    const h = harness([created(1), userMessage(2, 'm1', '你好'), runStart(3, 'r1', 'a1')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitStream({ sessionId: SESSION, chunk: stamped('a1', 0, '半句') as never })
    await settle()
    expect(state().messages.find((message) => message.id === 'a1')?.content).toBe('半句')

    h.emitEvent({
      sessionId: SESSION,
      sequence: 9,
      timestamp: T0,
      event: { type: SESSION_EVENT_TYPES.STREAM_COMPLETE, data: {} } as never,
    })
    await settle()
    expect(state().messages.find((message) => message.id === 'a1')?.content).toBe('')
  })

  it('UI 事件流那几条不进尾巴 —— 它们与账本行同形,归折叠', async () => {
    const h = harness([created(1), runStart(2, 'r1', 'a1')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitStream({
      sessionId: SESSION,
      chunk: { type: 'assistant/delta', text: '不该上屏', messageId: 'a1' } as never,
    })
    await settle()
    expect(state().messages.find((message) => message.id === 'a1')?.content).toBe('')
  })
})

describe('发送:pending 立刻上屏,账本认领之后丢掉', () => {
  it('只有文件也发出;读取失败后重试仍携带相同文件和消息 id', async () => {
    const h = harness([created(1)])
    h.sendResult = async () => { throw new Error('无法读取附件「note.txt」') }
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    const file = new File(['附件正文'], 'note.txt', { type: 'text/plain' })
    expect(state().send('', 1, undefined, [file])).toBe(true)
    await settle()
    const failed = state().overlay[0]
    expect(failed).toMatchObject({ status: 'failed', files: [file], attachments: 1 })
    expect(h.sentCommands[0].files?.[0]).toBe(file)

    h.sendResult = async () => ({ success: true })
    state().retry(failed.id)
    await settle()
    expect(h.sentCommands).toHaveLength(2)
    expect(h.sentCommands[1]).toEqual(h.sentCommands[0])
    expect(h.sentCommands[1].files?.[0]).toBe(file)
  })

  it('空话不发;没有当前会话也不发', async () => {
    const h = harness([])
    configureChatPort(h.port)
    expect(state().send('   ')).toBe(false)
    expect(state().send('有话')).toBe(false)
    expect(h.sent).toEqual([])
  })

  it('发出去 = 一格 pending,账本长出那条用户消息就换装', async () => {
    const h = harness([created(1)])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    expect(state().send('真发一条')).toBe(true)
    expect(state().overlay).toHaveLength(1)
    await settle()
    expect(h.sent).toEqual(['真发一条'])

    h.emitLedger(userMessage(2, 'm1', '真发一条'))
    await settle()

    expect(ids()).toEqual(['m1'])
    expect(state().overlay).toEqual([])
  })

  /**
   * **病 ① 的端到端形**(09-12 真机:@ 一个文件发出去,屏幕上留下两条用户气泡)。
   *
   * 这一层钉的是**同一串字节走完整条路**:输入面交出来的已经是 `@<绝对路径>`
   * (展开在草稿的出口),端口一个字不改,账本回来的也是它 —— 那一格 pending
   * 于是认领得上,overlay 清空。
   *
   * **反证**:把 `ComposerInput.readDraft` 那句 `expandFileTokens` 拆掉 → 发出去的
   * 与账本回来的不再是同一句(账本上的那句由引擎照收),overlay 那一格永远留着。
   */
  it('@ 一个文件:发出去的与账本回来的是同一串字节,pending 认领得上', async () => {
    const h = harness([created(1)])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    // 输入面交出来的那句话(chip 已经在草稿出口展成了绝对路径)。
    expect(state().send('看看 @/abs/x.ts')).toBe(true)
    expect(state().overlay).toHaveLength(1)
    await settle()
    // 端口这一口不改正文 —— 没有第二处展开。
    expect(h.sent).toEqual(['看看 @/abs/x.ts'])

    h.emitLedger(userMessage(2, 'm1', '看看 @/abs/x.ts'))
    await settle()

    expect(ids()).toEqual(['m1'])
    expect(state().overlay).toEqual([])
  })

  /**
   * **病 ② 的端到端形**(09-13 真机第二次报障)。上一条治的是壳这一侧的两句话,
   * 这一条治的是**引擎那一侧**:它在落库之前就把正文换掉了 —— `@/abs/x.lua`
   * 展成一整份 34KB 的 `<file>` 块(`packages/backend/core/engine/file-mentions.ts`),
   * 于是「同一串字节」这条判据在这条路上结构上不成立。
   *
   * 今天认领靠**身份**:壳发送前铸好 id 随命令带过去,引擎照用。
   *
   * **反证**:`reconcileOverlay` 去掉 id 那一支 → 这一条红(账本回来的
   * `content` 是那份 34KB,与发出去的 55 个字比不上);引擎不接 `messageId`
   * (账本上的 id 换成别的)→ 也红。
   */
  it('@ 一个文件:引擎把正文换成 <file> 块,靠 messageId 认领,overlay 清空', async () => {
    const h = harness([created(1)])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    expect(state().send('@/abs/x.lua')).toBe(true)
    expect(state().overlay).toHaveLength(1)
    await settle()

    // 壳铸好了 id 并且真的带出去了。
    const minted = h.sentCommands[0].messageId
    expect(minted).toMatch(/^[0-9a-zA-Z_-]{8,64}$/)

    // 账本回来的是**模型版**:正文已经不是发出去那句话了,id 才是同一个。
    h.emitLedger({
      seq: 2,
      time: T0,
      type: 'user/message',
      data: {
        message: {
          id: minted,
          role: 'user',
          content: `<file path="/abs/x.lua" lines="1995" shown="1-773">\n${'-- lua\n'.repeat(2000)}\n</file>`,
          contentParts: [{ type: 'text', content: '@/abs/x.lua' }],
          timestamp: T0,
        },
      },
    })
    await settle()

    expect(ids()).toEqual([minted])
    expect(state().overlay).toEqual([])
  })

  it('重试递的是同一个 messageId —— 上一次没到账本,那个位置还空着', async () => {
    const h = harness([created(1)])
    h.sendResult = async () => ({ success: false, error: '引擎没接住' })
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    state().send('会失败的一条')
    await settle()
    h.sendResult = async () => ({ success: true })
    state().retry(state().overlay[0].id)
    await settle()

    expect(h.sentCommands).toHaveLength(2)
    expect(h.sentCommands[1].messageId).toBe(h.sentCommands[0].messageId)
  })

  it('发不出去 = 那一格转 failed 并带上后端说的那句话,重试再发一次', async () => {
    const h = harness([created(1)])
    h.sendResult = async () => ({ success: false, error: '引擎没接住' })
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    state().send('会失败的一条')
    await settle()
    const failed = state().overlay[0]
    expect(failed).toMatchObject({ kind: 'pending', status: 'failed', error: '引擎没接住' })

    h.sendResult = async () => ({ success: true })
    state().retry(failed.id)
    await settle()
    expect(h.sent).toEqual(['会失败的一条', '会失败的一条'])
    expect(state().overlay[0]).toMatchObject({ status: 'sending' })
  })

  /*
   * 08-30 通知系统批:发失败**同时**报一条 error 通知 —— 兜底,不抢气泡里那条
   * 就地重试条的活(那条一格没动,上面那个用例仍然在断言它)。
   * 它管的是另一种情形:失败的那一刻用户已经滚到别处或切走了会话。
   */
  it('发不出去还兜底报一条 error 通知(气泡里的重试条一格不动)', async () => {
    useNotifyStore.setState({ items: [] })
    const h = harness([created(1)])
    h.sendResult = async () => ({ success: false, error: '引擎没接住' })
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    state().send('会失败的一条')
    await settle()

    expect(
      useNotifyStore.getState().items.map((x) => [x.level, x.source, x.body]),
    ).toEqual([['error', 'chat.send', '引擎没接住']])
    // 那一格仍然是 failed —— 通知是**加**了一处,不是把重试条换掉了
    expect(state().overlay[0]).toMatchObject({ status: 'failed', error: '引擎没接住' })
  })

  it('本地提示进 overlay 车道,账本上永远没有它', async () => {
    const h = harness([created(1)])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    state().notice('ask-rejected')
    h.emitLedger(userMessage(2, 'm1', '别的话'))
    await settle()

    expect(state().overlay).toHaveLength(1)
    expect(state().overlay[0]).toMatchObject({ kind: 'notice', notice: 'ask-rejected' })
  })

  it('换会话把 overlay 清空 —— 那几条属于上一条会话的屏幕', async () => {
    const h = harness([created(1)])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    state().send('上一条会话的话')
    expect(state().overlay).toHaveLength(1)

    await state().open('s2')
    await settle()
    expect(state().overlay).toEqual([])
  })
})

describe('停止:忙判据只有一个产地,发出去之后壳不动屏幕', () => {
  /** 起底 + 开一轮 run —— 「引擎在跑」在账本上就是 run/start 立了牌。 */
  async function busySession() {
    const h = harness([created(1), userMessage(2, 'm1', '跑一个')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    h.emitLedger(runStart(3, 'r1', 'a1'))
    await settle()
    return h
  }

  it('run/start 立牌即忙,run/end 撤牌即闲', async () => {
    const h = await busySession()
    expect(selectEngineBusy(state())).toBe(true)

    h.emitLedger(runEnd(4, 'r1'))
    await settle()
    expect(selectEngineBusy(state())).toBe(false)
  })

  it('没在跑时按停止 = 恒等:一发打空的 abort 都不许上账本', async () => {
    const h = harness([created(1)])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    state().abort()
    await settle()
    expect(h.aborted).toEqual([])
  })

  it('在跑时按停止 → 命令带着这条会话的 id 发出去', async () => {
    const h = await busySession()
    state().abort()
    await settle()

    expect(h.aborted).toEqual([SESSION])
  })

  it('壳不做乐观收尾:命令发出去之后那棵树与那格 activeMessageId 一动不动', async () => {
    const h = await busySession()
    const before = ids()
    state().abort()
    await settle()

    expect(ids()).toEqual(before)
    expect(selectEngineBusy(state())).toBe(true)
    // 收尾归账本:run/end 一到,忙态才落下。
    h.emitLedger(runEnd(4, 'r1'))
    await settle()
    expect(selectEngineBusy(state())).toBe(false)
  })

  it('命令发不出去 = error 档(它不自动飘走,人回头还看得见)', async () => {
    const h = await busySession()
    h.abortResult = async () => ({ success: false, error: '引擎没接住' })
    useNotifyStore.getState().clear()

    state().abort()
    await settle()

    const record = useNotifyStore.getState().items.find((r) => r.source === 'chat.abort')
    expect(record?.level).toBe('error')
    expect(record?.body).toBe('引擎没接住')
  })

  it('过了宽限还没收尾 → 只说一句 warn,**不重发**', async () => {
    const h = await busySession()
    useNotifyStore.getState().clear()
    state().abort()
    await settle()
    expect(useNotifyStore.getState().items).toHaveLength(0)

    await new Promise((resolve) => setTimeout(resolve, ABORT_SETTLE_MS + 20))

    const record = useNotifyStore.getState().items.find((r) => r.source === 'chat.abort')
    expect(record?.level).toBe('warn')
    expect(h.aborted).toEqual([SESSION])
  })

  it('宽限内收尾了就一声不吭', async () => {
    const h = await busySession()
    useNotifyStore.getState().clear()
    state().abort()
    await settle()
    h.emitLedger(runEnd(4, 'r1'))
    await settle()

    await new Promise((resolve) => setTimeout(resolve, ABORT_SETTLE_MS + 20))
    expect(useNotifyStore.getState().items).toEqual([])
  })
})

/**
 * 重试:两道闸 + 三条清闩路(2026-09-08 事故 ef079fd7)。
 *
 * 事故的形状:一条请求 129 秒零回包,用户连点十几下重试,每一下 core 都答
 * `success`,引擎只回一条 `stream:error` —— 屏幕上零反馈。所以这里钉的是
 * 「什么时候一个字节都不发」与「发出去之后那格闩怎么落、怎么清」。
 */
describe('重试:两道闸与三条清闩路', () => {
  /** 一轮跑完了的会话 —— 引擎闲着,重试该走得通。 */
  async function idleSession() {
    const h = harness([
      created(1),
      userMessage(2, 'm1', '你好'),
      runStart(3, 'r1', 'a1'),
      chunks(4, 'r1', 'a1', ['好的']),
      runEnd(5, 'r1'),
    ])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    return h
  }

  /** 一轮**还在跑**的会话(run/start 立着、run/end 没来)。 */
  async function busySession() {
    const h = harness([created(1), userMessage(2, 'm1', '跑一个')])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    h.emitLedger(runStart(3, 'r1', 'a1'))
    await settle()
    return h
  }

  const streamError = (error: string): SessionEventEnvelope => ({
    sessionId: SESSION,
    sequence: 99,
    timestamp: T0,
    event: { type: SESSION_EVENT_TYPES.STREAM_ERROR, data: { error } } as never,
  })

  it('闸 a:引擎在跑 → 一个字节都不发,只说一句 warn', async () => {
    const h = await busySession()
    useNotifyStore.getState().clear()

    expect(state().regenerate('a1')).toBe(false)
    await settle()

    expect(h.retried).toEqual([])
    const record = useNotifyStore.getState().items.find((r) => r.source === 'chat.retry')
    expect(record?.level).toBe('warn')
    expect(record?.title).toBe(t('notify.retryBusy'))
    expect(record?.body).toBe(t('notify.retryBusyHint'))
  })

  it('闸 b:上一条还没见回音 → 第二下返回 false,命令只发出去一次且不再飞通知', async () => {
    const h = await idleSession()
    expect(state().regenerate('a1')).toBe(true)
    await settle()
    expect(state().retryPending?.messageId).toBe('a1')
    useNotifyStore.getState().clear()

    expect(state().regenerate('a1')).toBe(false)
    await settle()

    expect(h.retried).toEqual(['a1'])
    // 钮那边已经禁灰了,这道闸只挡命令 —— 再飞一条 toast 就是噪音。
    expect(useNotifyStore.getState().items).toEqual([])
  })

  it('清闩路 ①:账本开了新一轮(活牌从无到有)→ 闩当场清掉', async () => {
    const h = await idleSession()
    state().regenerate('a1')
    await settle()
    expect(state().retryPending).toBeDefined()

    h.emitLedger(runStart(6, 'r2', 'a2'))
    await settle()

    expect(selectEngineBusy(state())).toBe(true)
    expect(state().retryPending).toBeUndefined()
  })

  it('清闩路 ②:闩在时收到 stream:error → 那条就是回音,error 档带上引擎那句话', async () => {
    const h = await idleSession()
    state().regenerate('a1')
    await settle()
    useNotifyStore.getState().clear()

    h.emitEvent(streamError('Message not found'))
    await settle()

    expect(state().retryPending).toBeUndefined()
    const record = useNotifyStore.getState().items.find((r) => r.source === 'chat.retry')
    expect(record?.level).toBe('error')
    expect(record?.title).toBe(t('notify.retryRejected'))
    expect(record?.body).toBe('Message not found')

    // 回音已经到了,那只保险丝不许再响一次。
    useNotifyStore.getState().clear()
    await new Promise((resolve) => setTimeout(resolve, RETRY_SETTLE_MS + 20))
    expect(useNotifyStore.getState().items).toEqual([])
  })

  it('闩不在时的 stream:error 一字不改:不飞通知(账本上那条 run 自己会说)', async () => {
    const h = await idleSession()
    useNotifyStore.getState().clear()

    h.emitEvent(streamError('provider 超时'))
    await settle()

    expect(useNotifyStore.getState().items).toEqual([])
  })

  it('清闩路 ③:过了宽限两条回音都没来 → 清闩 + 一句 warn,**不重发**', async () => {
    const h = await idleSession()
    state().regenerate('a1')
    await settle()
    useNotifyStore.getState().clear()
    expect(useNotifyStore.getState().items).toEqual([])

    await new Promise((resolve) => setTimeout(resolve, RETRY_SETTLE_MS + 20))

    expect(state().retryPending).toBeUndefined()
    const record = useNotifyStore.getState().items.find((r) => r.source === 'chat.retry')
    expect(record?.level).toBe('warn')
    expect(record?.title).toBe(t('notify.retryStuck'))
    expect(record?.body).toBe(t('notify.retryStuckHint'))
    // 只说不做:超时不许再送一条命令上账本。
    expect(h.retried).toEqual(['a1'])
  })

  it('闩清掉之后重试重新走得通(闸 b 不是一次性的门)', async () => {
    const h = await idleSession()
    state().regenerate('a1')
    await settle()
    h.emitEvent(streamError('Message not found'))
    await settle()

    expect(state().regenerate('a1')).toBe(true)
    await settle()
    expect(h.retried).toEqual(['a1', 'a1'])
  })
})


/**
 * C2-b:**工具进度活流**在两条车道之前分流。
 *
 * 要证的只有一件事:一条 `tool-progress` chunk 从推送口进来,最后盖在**账本那次
 * 调用**上(而不是新画一张卡、也不是被 messageId 闸 / R2 的身份章闸吃掉)。
 */
describe('工具进度活流(C2-b)', () => {
  const partEnd = (seq: number, runId: string, messageId: string, callId: string): Ledger => ({
    seq,
    time: T0,
    type: 'assistant/part-end',
    data: {
      runId,
      requestIndex: 0,
      messageId,
      partIndex: 0,
      kind: 'tool-input',
      toolCallId: callId,
      toolName: 'bash',
      len: 22,
      hash: 'h',
    },
  })

  const toolCall = (seq: number, runId: string, messageId: string, callId: string): Ledger => ({
    seq,
    time: T0,
    type: 'tool/call',
    data: { callId, name: 'bash', argumentsRaw: '{"command":"seq 1 20"}', messageId, runId },
  })

  const callOf = (messageId: string) =>
    (state().messages.find(m => m.id === messageId)?.toolCalls ?? [])[0] as
      | { id: string; progress?: { outputTail?: string; ratio?: number } }
      | undefined

  const ledger = (): Ledger[] => [
    created(1),
    userMessage(2, 'm1', '跑一下'),
    runStart(3, 'r1', 'a1'),
    partEnd(4, 'r1', 'a1', 'c1'),
    toolCall(5, 'r1', 'a1', 'c1'),
  ]

  it('一条进度盖到账本那次调用上(**不带身份章**也照样收 —— 它不是正文)', async () => {
    const h = harness(ledger())
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitStream({
      sessionId: SESSION,
      chunk: {
        type: 'tool-progress',
        toolCallId: 'c1',
        messageId: 'a1',
        outputTail: '18\n19\n20',
        ratio: 0.95,
      } as never,
    })
    await settle()

    expect(callOf('a1')?.progress).toEqual({ outputTail: '18\n19\n20', ratio: 0.95 })
  })

  it('快照:后一条整条替换前一条', async () => {
    const h = harness(ledger())
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    for (const tail of ['1\n2', '9\n10', '19\n20']) {
      h.emitStream({
        sessionId: SESSION,
        chunk: { type: 'tool-progress', toolCallId: 'c1', messageId: 'a1', outputTail: tail } as never,
      })
    }
    await settle()
    expect(callOf('a1')?.progress?.outputTail).toBe('19\n20')
  })

  it('没有 messageId 的一条被闸吃掉(合批器直送那一支负责盖上它)', async () => {
    const h = harness(ledger())
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitStream({
      sessionId: SESSION,
      chunk: { type: 'tool-progress', toolCallId: 'c1', outputTail: 'x' } as never,
    })
    await settle()
    expect(callOf('a1')?.progress).toBeUndefined()
  })

  it('这一轮收尾:进度随尾巴 / 水位一起丢(重开会话只见结局)', async () => {
    const h = harness(ledger())
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()

    h.emitStream({
      sessionId: SESSION,
      chunk: { type: 'tool-progress', toolCallId: 'c1', messageId: 'a1', outputTail: '20' } as never,
    })
    await settle()
    expect(callOf('a1')?.progress?.outputTail).toBe('20')

    h.emitEvent({
      sessionId: SESSION,
      sequence: 9,
      timestamp: T0,
      event: { type: SESSION_EVENT_TYPES.STREAM_COMPLETE, messageId: 'a1', data: {} } as never,
    })
    await settle()
    expect(callOf('a1')?.progress).toBeUndefined()
  })
})

/**
 * **活性与「模型又吐了一段」是两格事实**(2026-09-09 用户裁定:工具进度计入活性)。
 *
 * 事故:真店 fe5261d9 那一轮模型不到 1 秒就发了工具调用,bash 跑了 7 秒、卡片一直
 * 在刷输出,读数行却说「已 7.0s 没有新内容」—— 活性只认三种文字 delta。
 *
 * 这一组钉的正是分家之后的三件事:工具那几类事实推得动 `lastActivityAt`、推不动
 * `lastDeltaAt`;不属于活 run 的账本行两格都推不动。
 */
describe('活性读数:工具进度算活着,但不算「模型又吐了一段」', () => {
  const toolCall = (seq: number, runId: string, messageId: string, callId: string): Ledger => ({
    seq,
    time: T0,
    type: 'tool/call',
    data: { callId, name: 'bash', argumentsRaw: '{"command":"seq 1 20"}', messageId, runId },
  })

  const annotate = (seq: number, runId: string, callId: string): Ledger => ({
    seq,
    time: T0,
    type: 'tool/annotate',
    // **只有 callId + runId,没有 messageId** —— 这正是活性的判据必须用 runId 的原因。
    data: { callId, runId, title: '跑着' },
  })

  /** 一轮**还在跑**的对话:run/start 有、run/end 没有,所以 `activeRun` 立着。 */
  const ledger = (): Ledger[] => [
    created(1),
    userMessage(2, 'm1', '跑一下'),
    runStart(3, 'r1', 'a1'),
    toolCall(4, 'r1', 'a1', 'c1'),
  ]

  /**
   * 墙钟由我们说了算 —— 两格记的都是 `Date.now()`,真跑的话同一毫秒里两次调用会
   * 记出相同的数,「推动了没有」就断不出来。只 stub `Date.now`:`settle()` 那 20ms
   * 走的是真的 setTimeout,不受影响。
   */
  let clock = T0
  const tick = (ms: number) => {
    clock += ms
  }

  beforeEach(() => {
    clock = T0
    vi.spyOn(Date, 'now').mockImplementation(() => clock)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** 先喂一条裸 delta,把 `lastDeltaAt` 立起来(否则「没被推动」无从断起)。 */
  async function withFirstDelta(h: Harness) {
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    h.emitStream({ sessionId: SESSION, chunk: stamped('a1', 0, '好') as never })
    await settle()
    const at = state().lastDeltaAt
    expect(at).toBe(T0)
    return at as number
  }

  it('工具进度到了:活性推到此刻,而「吐字」那一格一动不动', async () => {
    const h = harness(ledger())
    const deltaAt = await withFirstDelta(h)

    tick(7_000)
    h.emitStream({
      sessionId: SESSION,
      chunk: { type: 'tool-progress', toolCallId: 'c1', messageId: 'a1', outputTail: '19\n20' } as never,
    })
    await settle()

    expect(state().lastActivityAt).toBe(deltaAt + 7_000)
    expect(state().lastDeltaAt).toBe(deltaAt)
  })

  it('账本 `tool/annotate`(活 run):同上 —— 它只带 callId + runId,按 messageId 认会整类漏掉', async () => {
    const h = harness(ledger())
    const deltaAt = await withFirstDelta(h)

    tick(3_000)
    h.emitLedger(annotate(5, 'r1', 'c1'))
    await settle()

    expect(state().lastActivityAt).toBe(deltaAt + 3_000)
    expect(state().lastDeltaAt).toBe(deltaAt)
  })

  it('不是活 run 的那一条账本行:两格都不动(别人那一轮的回声不算这一轮活着)', async () => {
    const h = harness(ledger())
    const deltaAt = await withFirstDelta(h)

    tick(3_000)
    h.emitLedger(annotate(5, 'r-other', 'c1'))
    await settle()

    expect(state().lastActivityAt).toBe(deltaAt)
    expect(state().lastDeltaAt).toBe(deltaAt)
  })

  it('`tool:input-start` 也算活着(它比账本上的 tool/call 早几百毫秒)', async () => {
    const h = harness(ledger())
    const deltaAt = await withFirstDelta(h)

    tick(500)
    h.emitEvent({
      sessionId: SESSION,
      sequence: 5,
      timestamp: T0,
      event: {
        type: SESSION_EVENT_TYPES.TOOL_INPUT_START,
        messageId: 'a1',
        toolCallId: 'c2',
        toolName: 'bash',
      } as never,
    })
    await settle()

    expect(state().lastActivityAt).toBe(deltaAt + 500)
    expect(state().lastDeltaAt).toBe(deltaAt)
  })

  it('裸 delta 两格一起推(它既是 delta 也是一次活动)', async () => {
    const h = harness(ledger())
    const deltaAt = await withFirstDelta(h)

    tick(1_000)
    h.emitStream({ sessionId: SESSION, chunk: stamped('a1', 1, '的') as never })
    await settle()

    expect(state().lastDeltaAt).toBe(deltaAt + 1_000)
    expect(state().lastActivityAt).toBe(deltaAt + 1_000)
  })
})

/**
 * **W5-a:一条会话一台机器 + 一张注册表。**
 *
 * 上面那一整篇钉的是「一台机器折得对不对」;这一组钉的是**多台同时活着**时那三件
 * 从前不存在的事:分发给谁、活多久、哪些数是各数各的。
 *
 * 为什么它们值得单独一组:W5-a 之前这只文件是模块级单例,两处
 * `envelope.sessionId !== get().sessionId` 的过滤就是「只能有一条」这件事在代码里的
 * 形状 —— 把过滤删掉而分发没接上,屏幕上就是 A 的字画到 B 的回复里。
 */
describe('多开:一条会话一台机器,注册表按会话分发', () => {
  const A = 'multi-a'
  const B = 'multi-b'

  const createdIn = (seq: number, sessionId: string): Ledger => ({
    seq,
    time: T0,
    type: 'session/created',
    data: { sessionId },
  })

  interface MultiHarness {
    port: ChatPort
    /** 此刻挂着几对推送订阅 —— 「全进程只有一对」与「退订退干净了」都靠它。 */
    subs: () => number
    /**
     * 这条会话被拉过几次全量账本。**「不重载」这条法只能靠数它** ——
     * 量时间会把一台慢机器判成回归、把一次真重载判成通过(检索面分页那条
     * 「反证要数指令次数不量位移」的同一条纪律)。
     */
    loads: (sessionId: string) => number
    emitLedger(sessionId: string, record: Ledger): void
    emitStream(payload: SessionStreamPayload): void
  }

  /** 两条会话共用**一条**推送面(真机上就是同一条 SSE),分发归注册表。 */
  function multiHarness(ledgers: Record<string, Ledger[]>): MultiHarness {
    const eventSubs: ((envelope: SessionEventEnvelope) => void)[] = []
    const streamSubs: ((payload: SessionStreamPayload) => void)[] = []
    const loadCounts = new Map<string, number>()
    return {
      subs: () => eventSubs.length + streamSubs.length,
      loads: (sessionId) => loadCounts.get(sessionId) ?? 0,
      port: {
        ready: async () => undefined,
        /*
         * 页那条路在这只假端口上**说不**(工单 5 ③)—— 于是这一台退回整份账本,
         * 也就是这些用例本来就在测的那条路。假端口给一份空页会把树画成空的,
         * 那是造事实;说不才是它此刻的真话。
         */
        readPage: () => Promise.reject(new Error('no page in this fake port')),
        readToolResult: () => Promise.resolve(undefined),
        listRaw: async (sessionId) => {
          loadCounts.set(sessionId, (loadCounts.get(sessionId) ?? 0) + 1)
          return { events: [...(ledgers[sessionId] ?? [])] as never }
        },
        readBlob: async () => ({}),
        onSessionEvent: (callback) => {
          eventSubs.push(callback)
          return () => void eventSubs.splice(eventSubs.indexOf(callback), 1)
        },
        onSessionStream: (callback) => {
          streamSubs.push(callback)
          return () => void streamSubs.splice(streamSubs.indexOf(callback), 1)
        },
        sendMessage: async () => ({ success: true }),
        listPendingPermissions: async () => ({ success: true, pending: [] }),
        respondPermission: async () => ({ success: true }),
        abort: async () => ({ success: true }),
        retryMessage: async () => ({ success: true }),
      },
      emitLedger: (sessionId, record) =>
        eventSubs.forEach((fn) =>
          fn({
            sessionId,
            sequence: record.seq,
            timestamp: T0,
            event: { type: SESSION_EVENT_TYPES.SESSION_LEDGER_EVENT, record } as never,
          }),
        ),
      emitStream: (payload) => streamSubs.forEach((fn) => fn(payload)),
    }
  }

  const bothOpen = async (h: MultiHarness) => {
    configureChatPort(h.port)
    chatSources.acquire(A)
    chatSources.acquire(B)
    await settle()
  }

  const contentOf = (sessionId: string, messageId: string) =>
    chatSources.get(sessionId)?.getState().messages.find((message) => message.id === messageId)
      ?.content

  it('两台同时收流:A 的 delta 只进 A 的折,B 那棵树一个字都不动', async () => {
    const h = multiHarness({
      [A]: [createdIn(1, A), userMessage(2, 'ua', '甲问'), runStart(3, 'r1', 'a1')],
      [B]: [createdIn(1, B), userMessage(2, 'ub', '乙问'), runStart(3, 'r1', 'b1')],
    })
    await bothOpen(h)
    expect(chatSources.get(A)!.getState().status).toBe('ready')
    expect(chatSources.get(B)!.getState().status).toBe('ready')

    h.emitStream({ sessionId: A, chunk: stamped('a1', 0, '甲答') as never })
    h.emitStream({ sessionId: B, chunk: stamped('b1', 0, '乙答') as never })
    // 账本活事件同理:两条会话共用一条推送面,seq 各数各的。
    h.emitLedger(A, userMessage(4, 'ua2', '甲再问'))
    await settle()

    expect(contentOf(A, 'a1')).toBe('甲答')
    expect(contentOf(B, 'b1')).toBe('乙答')
    // 反面:任何一边都没有对面的字(过滤删掉而分发没接上就是这里红)。
    expect(contentOf(A, 'b1')).toBeUndefined()
    expect(contentOf(B, 'a1')).toBeUndefined()
    const idsOf = (sessionId: string) =>
      chatSources.get(sessionId)!.getState().messages.map((message) => message.id)
    expect(idsOf(A)).toEqual(['ua', 'a1', 'ua2'])
    expect(idsOf(B)).toEqual(['ub', 'b1'])
  })

  it('推送订阅全进程只有一对 —— 第二台机器不再退订重订', async () => {
    const h = multiHarness({ [A]: [createdIn(1, A)], [B]: [createdIn(1, B)] })
    await bothOpen(h)
    // 事件一条、流一条,不多不少;从前每次 open 都退一对订一对。
    expect(h.subs()).toBe(2)
  })

  /**
   * **C1 · §5.1 的第一条**:归零之后那台机器**不拆**,进停靠池。
   *
   * 本批之前这只用例的名字是「归还到零:那台机器拆掉,注册表不再把事件分发给
   * 它」——它钉的正是用户报的那条病(「切走再切回来还要 load」)的机制。
   * 现在钉反过来的那一句:离册了,但还活着、还在收件人表上。
   */
  it('归还到零:那台机器进停靠池 —— 不拆,而且照样收流', async () => {
    const h = multiHarness({
      [A]: [createdIn(1, A), userMessage(2, 'ua', '甲问'), runStart(3, 'r1', 'a1')],
      [B]: [createdIn(1, B), userMessage(2, 'ub', '乙问'), runStart(3, 'r1', 'b1')],
    })
    await bothOpen(h)
    expect(chatSources.ownedIds()).toContain(A)

    chatSources.release(A)
    // 收走排在下一拍(微任务)——「同一次提交里先卸后挂」在那之前就把引用加回来了。
    expect(chatSources.dockedIds()).not.toContain(A)
    await Promise.resolve()
    // 离册了(没人持有),但**停在池里活着**。
    expect(chatSources.ownedIds()).not.toContain(A)
    expect(chatSources.dockedIds()).toContain(A)
    expect(chatSources.get(A)).toBeDefined()

    // 停靠期间内容仍旧跟着核心走 —— 这正是「切回来的那一帧就是最新的」的前提。
    h.emitStream({ sessionId: A, chunk: stamped('a1', 0, '甲答') as never })
    h.emitStream({ sessionId: B, chunk: stamped('b1', 0, '乙答') as never })
    await settle()
    expect(contentOf(A, 'a1')).toBe('甲答')
    expect(contentOf(B, 'b1')).toBe('乙答')
  })

  /**
   * **反证 ①(拆掉停靠池即红)**:切走再切回来,`listRaw` **一发都不许多打**。
   *
   * 数的是请求次数,不是时间 —— 判据见 `MultiHarness.loads` 上的注。
   */
  it('切走再切回:命中停靠池,一发 listRaw 都不打', async () => {
    const h = multiHarness({ [A]: [createdIn(1, A), userMessage(2, 'ua', '甲问')] })
    configureChatPort(h.port)
    const first = chatSources.acquire(A)
    await settle()
    expect(h.loads(A)).toBe(1)

    // 切走:这片叶换掉了会话 ref,引用归零。
    chatSources.release(A)
    await Promise.resolve()
    expect(chatSources.dockedIds()).toContain(A)

    // 切回来:同一台机器回到在册那一头,起底那一句撞上 `if (fold) return`。
    const again = chatSources.acquire(A)
    await settle()
    expect(again).toBe(first)
    expect(h.loads(A)).toBe(1)
    expect(chatSources.dockedIds()).not.toContain(A)
    // 树也还是原来那棵(不是重新折出来的一棵一模一样的)。
    expect(again.getState().messages.map((message) => message.id)).toEqual(['ua'])
  })

  /** **上限是真的**:第 9 条停进来,最早停的那条被挤出去并**真的**拆掉。 */
  it('停靠池 LRU:超过上限时挤掉最早停的那一条', async () => {
    const ids = Array.from({ length: CHAT_SOURCE_DOCK_LIMIT + 1 }, (_, i) => `dock-${i}`)
    const h = multiHarness(Object.fromEntries(ids.map((id) => [id, [createdIn(1, id)]])))
    configureChatPort(h.port)
    for (const id of ids) chatSources.acquire(id)
    await settle()

    // 逐条切走 —— 停靠序 = 归还序。
    for (const id of ids) {
      chatSources.release(id)
      await Promise.resolve()
    }
    expect(chatSources.dockedIds()).toHaveLength(CHAT_SOURCE_DOCK_LIMIT)
    // 最早停的那条被挤了;其余原样停着。
    expect(chatSources.dockedIds()).not.toContain(ids[0])
    expect(chatSources.dockedIds()).toEqual(ids.slice(1))

    // 被挤掉的那条**真的**拆了:再取回来要重拉一次账本。
    expect(chatSources.get(ids[0])).toBeUndefined()
    chatSources.acquire(ids[0])
    await settle()
    expect(h.loads(ids[0])).toBe(2)
    // 没被挤的那条相反:取回来一发都不打。
    chatSources.acquire(ids[1])
    await settle()
    expect(h.loads(ids[1])).toBe(1)
  })

  /** **会话没了 → 立刻出池**:一台为已删会话活着的机器是真漏(见 `forget` 头上的注)。 */
  it('会话被摘掉:停靠池里那一台立刻拆掉,在册的那些一格不动', async () => {
    const h = multiHarness({ [A]: [createdIn(1, A)], [B]: [createdIn(1, B)] })
    await bothOpen(h)
    chatSources.release(A)
    await Promise.resolve()
    expect(chatSources.dockedIds()).toContain(A)

    chatSources.forget([A, B])
    expect(chatSources.dockedIds()).not.toContain(A)
    expect(chatSources.get(A)).toBeUndefined()
    // B 还有人持有着 —— 出池那一手不碰在册的,它该由引用账收走。
    expect(chatSources.ownedIds()).toContain(B)
    expect(chatSources.get(B)).toBeDefined()
  })

  it('归还之后同一拍又被取走:机器原样留着,不拆了重建', async () => {
    const h = multiHarness({ [A]: [createdIn(1, A), userMessage(2, 'ua', '甲问')] })
    configureChatPort(h.port)
    const first = chatSources.acquire(A)
    await settle()

    chatSources.release(A)
    const again = chatSources.acquire(A)
    await Promise.resolve()
    expect(again).toBe(first)
    expect(chatSources.get(A)).toBe(first)
    // 起底也没有重来一次(状态还是那一份)。
    expect(chatSources.get(A)!.getState().messages.map((message) => message.id)).toEqual(['ua'])
  })

  /**
   * 幂等 ≠ 「第二个人立刻拿到一个 resolved 的 promise」。第二个调用者 `await` 的
   * 语义仍然是「等这一次起底办完」—— `expose.newSession` 那条路(建完会话紧接着发
   * 第一句话)就吃这一条:它等的是订阅与起底都落地。
   */
  it('第二个 open 等的是同一次起底,不是一个已经 resolved 的空 promise', async () => {
    const h = multiHarness({ [A]: [createdIn(1, A), userMessage(2, 'ua', '甲问')] })
    configureChatPort(h.port)
    // 第一次(不等它)—— 与 `acquire` 里那一句 `void source.open()` 同形。
    const source = chatSources.acquire(A)
    expect(source.getState().status).toBe('loading')

    await source.open()
    expect(source.getState().status).toBe('ready')
    expect(source.getState().messages.map((message) => message.id)).toEqual(['ua'])
  })

  it('sentTick 按实例各数各的 —— A 发一条不推 B 的跟随状态机', async () => {
    const h = multiHarness({ [A]: [createdIn(1, A)], [B]: [createdIn(1, B)] })
    await bothOpen(h)

    expect(chatSources.get(A)!.getState().sentTick).toBe(0)
    expect(chatSources.get(B)!.getState().sentTick).toBe(0)

    chatSources.get(A)!.getState().send('甲说一句')
    expect(chatSources.get(A)!.getState().sentTick).toBe(1)
    expect(chatSources.get(B)!.getState().sentTick).toBe(0)

    chatSources.get(B)!.getState().send('乙说一句')
    chatSources.get(B)!.getState().send('乙再说一句')
    expect(chatSources.get(A)!.getState().sentTick).toBe(1)
    expect(chatSources.get(B)!.getState().sentTick).toBe(2)
  })

  it('「当前会话」是一格指针,不是第二台机器', async () => {
    const h = multiHarness({ [A]: [createdIn(1, A)], [B]: [createdIn(1, B)] })
    await bothOpen(h)

    chatSources.setCurrent(A)
    expect(chatSources.currentSessionId()).toBe(A)
    expect(useChatSource.getState().sessionId).toBe(A)
    expect(chatSources.currentSource()).toBe(chatSources.get(A))

    chatSources.setCurrent(B)
    expect(useChatSource.getState().sessionId).toBe(B)
    // 换指针不拆机器:A 还有那片叶的那一份引用。
    expect(chatSources.get(A)).toBeDefined()
  })

  /**
   * **HMR 退役**(CLAUDE.md 施工纪律,09-01 立法 —— 起因正是这只文件:热更之后
   * 旧模块的订阅与推屏环没死,两台折叠器同时活着各自推屏)。
   *
   * 两件事一起钉:①静态 —— 退役那一段确实复用注册表已有的那一口拆卸(不许写第二套);
   * ②语义 —— 那一口真的把表清空并退订(退订退不干净 = 热更后旧模块照收事件)。
   */
  it('HMR 退役复用 resetAll,并且它真的清表 + 退订', async () => {
    const source = readFileSync(resolve(__dirname, 'chat-source.ts'), 'utf8')
    // 读源文本的门先剥注释(同一条纪律:病历文本会让断言自红)。
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(code).toMatch(/import\.meta\.hot\.dispose\(\(\) => \{\s*chatSources\.resetAll\(\)/)

    const h = multiHarness({ [A]: [createdIn(1, A)], [B]: [createdIn(1, B)] })
    await bothOpen(h)
    expect(chatSources.ownedIds().length).toBeGreaterThanOrEqual(2)
    expect(h.subs()).toBe(2)

    chatSources.resetAll()
    expect(chatSources.ownedIds()).toEqual([])
    // 停靠池也归零 —— 它与在册那张表是同一次拆卸的两半,漏一半就是热更后
    // 旧模块那几台停靠着的机器照收事件(那正是 09-01 立这条法的病形)。
    expect(chatSources.dockedIds()).toEqual([])
    expect(h.subs()).toBe(0)
    expect(chatSources.currentSessionId()).toBe('')
  })
})

/**
 * **停靠池订的是哪一条名册接缝**(09-10,C1 那条留账的结清)。
 *
 * C1 把 `forget` 接在 `onSessionsRemoved` 上,而那一条**把「被删」与「离开这个
 * 工作区」说成同一句话**:于是换个工作区再换回来,整池八台机器一起
 * `forget → evict → dispose`,每条会话重新拉一遍账本 —— 正是停靠池要治的病本身。
 *
 * 这一组走**真的** `sessions-source` + 工作区 store(不是手捏一发通知):两条
 * 接缝的分家发生在那只文件里,只有真的换一次工作区才证得了它没走散。
 *
 * **反证**:把 `ensureRosterHook` 改回 `onSessionsRemoved` → 第一条当场红
 * (机器不在池里了,而且切回来真的重拉一次)。
 */
describe('停靠池的出池口:换工作区不拆,会话真删才拆', () => {
  const A = 'roster-a'
  const B = 'roster-b'
  const METAS = [
    { id: A, name: '甲', createdAt: 1, updatedAt: 1, workspaceId: DEFAULT_SPACE_ID },
    { id: B, name: '乙', createdAt: 2, updatedAt: 2, workspaceId: 'ws-work' },
  ] as unknown as SessionMeta[]

  let emitLifecycle: ((event: SessionLifecycleEvent) => void) | undefined
  let loads: Map<string, number>

  /** 只数 `listRaw`:「不重载」这条法只能靠数请求次数(判词在 `MultiHarness.loads` 上)。 */
  function installPorts(): void {
    loads = new Map()
    emitLifecycle = undefined
    configureChatPort({
      ready: async () => undefined,
      /*
       * 页那条路在这只假端口上**说不**(工单 5 ③)—— 于是这一台退回整份账本,
       * 也就是这些用例本来就在测的那条路。假端口给一份空页会把树画成空的,
       * 那是造事实;说不才是它此刻的真话。
       */
      readPage: () => Promise.reject(new Error('no page in this fake port')),
      readToolResult: () => Promise.resolve(undefined),
      listRaw: async (sessionId) => {
        loads.set(sessionId, (loads.get(sessionId) ?? 0) + 1)
        return { events: [] as never }
      },
      readBlob: async () => ({}),
      onSessionEvent: () => () => undefined,
      onSessionStream: () => () => undefined,
      sendMessage: async () => ({ success: true }),
      abort: async () => ({ success: true }),
      retryMessage: async () => ({ success: true }),
      listPendingPermissions: async () => ({ success: true, pending: [] }),
      respondPermission: async () => ({ success: true }),
    })
    configureSessionsPort({
      ready: async () => undefined,
      listMeta: async () => ({ success: true, sessions: METAS }),
      getSegments: async () => ({ success: true, segments: [] }),
      getMessagesPage: async () => ({ success: true, messages: [] }),
      getUserMarkers: async () => ({ success: true, markers: [] }),
      create: async () => ({ success: false, error: 'fake port' }),
      updateWorkingDirectory: async () => ({ success: true }),
      updatePin: async () => ({ success: true }),
      rename: async () => ({ success: true }),
      delete: async () => ({ success: true }),
      onSessionEvent: () => () => undefined,
      onSessionLifecycle: (callback) => {
        emitLifecycle = callback
        return () => void (emitLifecycle = undefined)
      },
    })
    configureSpacesPort({
      ready: async () => undefined,
      list: async () => ({
        success: true,
        spaces: [
          { id: DEFAULT_SPACE_ID, name: '默认', createdAt: 0 },
          { id: 'ws-work', name: '工作', createdAt: 100 },
        ],
      }),
      create: async () => ({ success: false, error: 'fake port' }),
      update: async () => ({ success: true }),
      remove: async () => ({ success: true, removed: true }),
    })
  }

  /** 停一台在池里:开一次、松手、等那一拍微任务。 */
  async function dockA(): Promise<void> {
    chatSources.acquire(A)
    await settle()
    chatSources.release(A)
    await Promise.resolve()
    expect(chatSources.dockedIds()).toContain(A)
    expect(loads.get(A)).toBe(1)
  }

  beforeEach(async () => {
    chatSources.resetAll()
    useSessionsSource.getState().reset()
    useWorkspaceStore.getState().reset()
    installPorts()
    await useWorkspaceStore.getState().load()
    await useSessionsSource.getState().start()
  })

  afterEach(() => {
    chatSources.resetAll()
    useSessionsSource.getState().reset()
    useWorkspaceStore.getState().reset()
  })

  it('换到别的工作区再换回来:停靠的机器还在池里,一发 listRaw 都不打', async () => {
    await dockA()

    // 换世界:甲离场(它不在 ws-work 里)—— 形态机据此夹持焦点,但**机器不拆**。
    useWorkspaceStore.getState().switchTo('ws-work')
    expect(useSessionsSource.getState().sessions.map((s) => s.id)).toEqual([B])
    expect(chatSources.dockedIds()).toContain(A)
    expect(chatSources.get(A)).toBeDefined()

    // 换回来再开:命中停靠池,起底那一句撞上 `if (fold) return`。
    useWorkspaceStore.getState().switchTo(DEFAULT_SPACE_ID)
    chatSources.acquire(A)
    await settle()
    expect(loads.get(A)).toBe(1)
    expect(chatSources.dockedIds()).not.toContain(A)
  })

  it('会话**真的被删**:停靠池里那一台立刻拆掉', async () => {
    await dockA()

    expect(emitLifecycle).toBeDefined()
    emitLifecycle!({ type: 'deleted', sessionId: A, cascadedSessionIds: [A] })
    expect(chatSources.dockedIds()).not.toContain(A)
    expect(chatSources.get(A)).toBeUndefined()

    // 再开它就是一台新机器 —— 账本得重新拉。
    chatSources.acquire(A)
    await settle()
    expect(loads.get(A)).toBe(2)
  })
})

/* ── 审批车道(应用级许可 · 壳半边,2026-09-10)──────────────────────────── */

/**
 * 权限卡的**数据那一半**。屏幕那一半在
 * `src/content/permission/__tests__/PermissionCard.test.tsx`。
 *
 * 钉住四件事,每件都有出处:
 *  ① 活事件折进车道(反证 ②:拆掉那一支 → 「卡按 toolCallId 落位」当场红);
 *  ② 起底之后经 `permission.getPending` **对一次账**(重载之后卡还在);
 *  ③ 应答的载荷**逐字**:`{ toolCallId, decision }`,`always` 没有第五个字段;
 *  ④ 答出去之后先置「已答」,由 `permission:settled` 收尾 —— 不由那一发的应答收尾。
 */

const permissionRequest = (over: Record<string, unknown> = {}) => ({
  type: SESSION_EVENT_TYPES.PERMISSION_REQUEST,
  requestId: 'req-1',
  targetChannel: 'ipc',
  toolCallId: 'call-1',
  messageId: 'a1',
  permissionType: 'session_destructive',
  title: 'Remove session content: session:s1',
  pattern: 'session:s1',
  metadata: {},
  alwaysScope: { scheme: 'session' },
  ...over,
})

/** 权限事件骑的是会话事件那条面,不是账本行 —— 所以它自己一个 envelope。 */
const emitPermission = (h: Harness, event: Record<string, unknown>) =>
  h.emitEvent({
    sessionId: SESSION,
    sequence: 0,
    timestamp: T0,
    event: event as never,
  })

const pendingInfo = (over: Partial<PermissionInfo> = {}): PermissionInfo => ({
  id: 'req-1',
  type: 'session_destructive',
  pattern: 'session:s1',
  sessionId: SESSION,
  messageId: 'a1',
  callId: 'call-1',
  title: 'Remove session content: session:s1',
  metadata: {},
  createdAt: T0,
  alwaysScope: { scheme: 'session' },
  ...over,
})

describe('审批车道:活事件就地折,重载经 getPending 对账', () => {
  async function opened(h: Harness) {
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
  }

  it('**反证 ②**:`permission:request` 折进车道,卡按 toolCallId 落位', async () => {
    const h = harness([created(1)])
    await opened(h)
    expect(state().permissions).toEqual({})

    emitPermission(h, permissionRequest())
    await settle()

    const ask = state().permissions['call-1']
    expect(ask).toBeTruthy()
    expect(ask.permissionId).toBe('req-1')
    expect(ask.type).toBe('session_destructive')
    expect(ask.alwaysScope).toEqual({ scheme: 'session' })
    expect(ask.canRespond).toBe(true)
    expect(ask.permissionQueued).toBe(false)
  })

  it('`permission:queued` 画等待态、不给键;后到的 request 顶掉它', async () => {
    const h = harness([created(1)])
    await opened(h)

    emitPermission(h, {
      type: SESSION_EVENT_TYPES.PERMISSION_QUEUED,
      requestId: 'req-0',
      toolCallId: 'call-2',
      messageId: 'a1',
    })
    await settle()
    expect(state().permissions['call-2'].permissionQueued).toBe(true)
    expect(state().permissions['call-2'].canRespond).toBe(false)

    emitPermission(h, permissionRequest({ requestId: 'req-2', toolCallId: 'call-2' }))
    await settle()
    expect(state().permissions['call-2'].permissionQueued).toBe(false)
    expect(state().permissions['call-2'].canRespond).toBe(true)
  })

  it('`permission:settled` 把头卡与被归并的跟随者一起收走', async () => {
    const h = harness([created(1)])
    await opened(h)
    emitPermission(h, permissionRequest())
    emitPermission(h, permissionRequest({ requestId: 'req-2', toolCallId: 'call-2' }))
    await settle()
    expect(Object.keys(state().permissions).sort()).toEqual(['call-1', 'call-2'])

    emitPermission(h, {
      type: SESSION_EVENT_TYPES.PERMISSION_SETTLED,
      requestId: 'req-1',
      toolCallIds: ['call-1', 'call-2'],
      decision: 'allowed',
    })
    await settle()
    expect(state().permissions).toEqual({})
  })

  it('`permission:timeout` 按 requestId 收走', async () => {
    const h = harness([created(1)])
    await opened(h)
    emitPermission(h, permissionRequest())
    await settle()

    emitPermission(h, { type: SESSION_EVENT_TYPES.PERMISSION_TIMEOUT, requestId: 'req-1' })
    await settle()
    expect(state().permissions).toEqual({})
  })

  it('起底之后对一次账 —— 重载(壳错过那条事件)卡照样在', async () => {
    const h = harness([created(1)])
    h.pending = [pendingInfo()]
    await opened(h)

    expect(h.pendingCalls).toBe(1)
    expect(state().permissions['call-1']?.permissionId).toBe('req-1')
  })

  it('对账认得 `promptState: queued`,也丢掉交不出地址的那些', async () => {
    const h = harness([created(1)])
    h.pending = [
      pendingInfo({ promptState: 'queued' }),
      pendingInfo({ id: 'req-9', callId: undefined }),
    ]
    await opened(h)

    expect(Object.keys(state().permissions)).toEqual(['call-1'])
    expect(state().permissions['call-1'].permissionQueued).toBe(true)
    expect(state().permissions['call-1'].canRespond).toBe(false)
  })

  it('对账**拉不到就一格不动**(把「问不到」画成「没有审批」是造事实)', async () => {
    const h = harness([created(1)])
    await opened(h)
    emitPermission(h, permissionRequest())
    await settle()

    h.port.listPendingPermissions = async () => ({ success: false, error: '断了' })
    // 一次缺号 → 重折 → 对账;那一发失败,车道原样。
    h.ledger.push(userMessage(9, 'm9', '缺号'))
    h.emitLedger(userMessage(9, 'm9', '缺号'))
    await new Promise((r) => setTimeout(r, REFOLD_THROTTLE_MS + 60))
    expect(state().permissions['call-1']).toBeTruthy()
  })
})

describe('审批车道:应答', () => {
  async function withCard(h: Harness) {
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    emitPermission(h, permissionRequest())
    await settle()
  }

  it('**载荷逐字**:`{ toolCallId, decision }`,`always` 没有第五个字段', async () => {
    const h = harness([created(1)])
    await withCard(h)

    state().respondPermission('call-1', 'always')
    await settle()

    expect(h.responded).toEqual([{ toolCallId: 'call-1', decision: 'always' }])
  })

  it('答出去之后先置「已答」,连点第二下不再发', async () => {
    const h = harness([created(1)])
    await withCard(h)

    state().respondPermission('call-1', 'once')
    // 同步那一拍就该变 —— 律③的进行中反馈不许等一次往返。
    expect(state().permissions['call-1'].answered).toBe('once')
    expect(state().permissions['call-1'].canRespond).toBe(false)

    state().respondPermission('call-1', 'reject')
    await settle()
    expect(h.responded).toEqual([{ toolCallId: 'call-1', decision: 'once' }])
  })

  it('收尾归 `permission:settled`,不归那一发的应答', async () => {
    const h = harness([created(1)])
    await withCard(h)

    state().respondPermission('call-1', 'session')
    await settle()
    // 命令早就回来了,卡**还在**:核心没说结算,壳不许自己把它抹掉。
    expect(state().permissions['call-1'].answered).toBe('session')

    emitPermission(h, {
      type: SESSION_EVENT_TYPES.PERMISSION_SETTLED,
      requestId: 'req-1',
      toolCallIds: ['call-1'],
      decision: 'allowed',
    })
    await settle()
    expect(state().permissions).toEqual({})
  })

  it('命令没离开壳:那一格退回去,人还能再点一次', async () => {
    const h = harness([created(1)])
    await withCard(h)
    h.respondResult = async () => ({ success: false, error: '断了' })

    state().respondPermission('call-1', 'once')
    await settle()

    expect(state().permissions['call-1'].answered).toBeUndefined()
    expect(state().permissions['call-1'].canRespond).toBe(true)
    expect(useNotifyStore.getState().items.some((item) => item.source === 'chat.permission')).toBe(
      true,
    )
  })

  it('排队中的卡答不动(发一条打空的应答只会在核那头留一句 warn)', async () => {
    const h = harness([created(1)])
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    emitPermission(h, {
      type: SESSION_EVENT_TYPES.PERMISSION_QUEUED,
      requestId: 'req-0',
      toolCallId: 'call-2',
      messageId: 'a1',
    })
    await settle()

    state().respondPermission('call-2', 'once')
    await settle()
    expect(h.responded).toEqual([])
  })
})

/* ─────────────────────────────────────────────────────────────────────────
 * 页那条路(2026-09-10 工单 5 ③–⑦)
 *
 * 上面所有用例的假端口都对 `readPage` **说不**,于是它们走的是整份账本那条老路
 * —— 那条路一个字没改,那些断言就是它的守卫。下面这一族反过来:端口**给得出**
 * 页,判的是页这条路自己那几条。
 * ───────────────────────────────────────────────────────────────────────── */

/** 一条页里的消息(折好的形,后端交下来什么样这里就什么样)。 */
const pageMessage = (id: string, content: string): Record<string, unknown> => ({
  id,
  role: 'user',
  content,
  timestamp: T0,
})

/** 一条带三格结果的助手消息 —— 侧表那套引用标记的载体。 */
const pageToolMessage = (id: string, callId: string, mark: unknown): Record<string, unknown> => ({
  id,
  role: 'assistant',
  content: '',
  timestamp: T0,
  toolCalls: [{ id: callId, name: 'bash', status: 'completed', result: mark }],
  steps: [{ toolCallId: callId, toolCall: { id: callId, name: 'bash', result: mark }, result: mark }],
})

interface PageCall {
  limit?: number
  before?: string
}

interface PageHarness extends Harness {
  /** 端口收到的每一次取页(判「翻了几页」「拿谁当游标」)。 */
  pages: PageCall[]
  /** 端口收到的每一次取正文。 */
  bodies: { toolCallId: string; slot: string }[]
  /** 页那条读法此刻交什么出去 —— 用例按需换。 */
  serve: (call: PageCall) => Record<string, unknown>
  /** 取正文交什么出去(`undefined` = 读不到)。 */
  body: unknown
}

function pageHarness(initial: Ledger[]): PageHarness {
  const base = harness(initial) as PageHarness
  base.pages = []
  base.bodies = []
  base.body = undefined
  base.serve = () => ({ messages: [], results: {}, hasMoreBefore: false, watermark: 0 })
  configureChatPort({
    ...base.port,
    readPage: async (_sessionId, query) => {
      const call = (query ?? {}) as PageCall
      base.pages.push(call)
      return base.serve(call) as never
    },
    readToolResult: async (_sessionId, toolCallId, slot) => {
      base.bodies.push({ toolCallId, slot })
      return base.body
    },
  })
  return base
}

describe('冷载走页:不再把整份账本搬进渲染进程', () => {
  it('停止后的重连从活投影切到历史页,未结算正文不能消失', async () => {
    const h = pageHarness([
      created(1), runStart(2, 'r1', 'a1'), chunks(3, 'r1', 'a1', ['前文']),
      { seq: 4, time: T0, type: 'request/end', data: { runId: 'r1', requestIndex: 0, time: T0 } },
      { seq: 5, time: T0, type: 'assistant/chunks', data: {
        runId: 'r1', messageId: 'a1', requestIndex: 1, partIndex: 1, turnIndex: 1,
        kind: 'text', time0: T0, dt: [0], text: ['等待提问前已经输出的正文'],
      } },
    ])
    // 活 run 走账本;停止后同一条消息的页形只有已结算的第一段。
    h.serve = () => ({ messages: [], results: {}, hasMoreBefore: false, watermark: 5, activeMessageId: 'a1' })
    await state().open(SESSION)
    await settle()
    const visibleText = () => anchorMessage(state().messages.find(m => m.id === 'a1')!)
      .flatMap(node => node.node === 'text' ? [node.text] : []).join('')
    const expected = '前文等待提问前已经输出的正文'
    expect(visibleText()).toBe(expected)
    const stoppedPage = {
      ...state().messages.find(m => m.id === 'a1')!,
      content: expected,
      contentParts: [{ type: 'text', content: '前文', turnIndex: 0 }],
      isStreaming: false,
    }
    h.serve = () => ({ messages: [stoppedPage], results: {}, hasMoreBefore: false, watermark: 6 })
    h.emitLedger({ seq: 6, time: T0, type: 'run/end', data: { runId: 'r1', outcome: 'aborted' } })
    await settle()
    expect(visibleText()).toBe(expected)
    vi.useFakeTimers()
    try {
      h.reconnect()
      await vi.advanceTimersByTimeAsync(REFOLD_THROTTLE_MS + 100)
      expect(h.pages).toHaveLength(2)
      expect(state().activeMessageId).toBeUndefined()
      expect(visibleText()).toBe(expected)
    } finally {
      vi.useRealTimers()
    }
  })

  it('页给得出来就走页 —— `listRaw` 一次都不发', async () => {
    const h = pageHarness([created(1), userMessage(2, 'm1', '整份那条路的内容')])
    h.serve = () => ({
      messages: [pageMessage('p1', '页里那一条')],
      results: {},
      hasMoreBefore: true,
      nextBefore: 'cur-1',
      watermark: 7,
    })

    await state().open(SESSION)
    await settle()

    expect(h.listRawCalls).toBe(0)
    expect(h.pages).toEqual([{ limit: 24 }])
    expect(ids()).toEqual(['p1'])
    expect(state().status).toBe('ready')
    // 「上面还有」是页说的,不是「本地够不够多」推的。
    expect(state().hasMoreBefore).toBe(true)
  })

  it('水位之前的事件丢掉,水位之后的接着折(唯一接缝)', async () => {
    const h = pageHarness([])
    h.serve = () => ({
      messages: [pageMessage('p1', '页里那一条')],
      results: {},
      hasMoreBefore: false,
      watermark: 7,
    })
    await state().open(SESSION)
    await settle()

    // 水位以内 —— 页里已经折过了,再折一遍就是重复。
    h.emitLedger(userMessage(7, 'p1', '回声'))
    await settle()
    expect(ids()).toEqual(['p1'])
    expect(h.listRawCalls).toBe(0)

    // 水位之后第一条 —— 接得上,当场折进去。
    h.emitLedger(userMessage(8, 'p2', '水位之后'))
    await settle()
    expect(ids()).toEqual(['p1', 'p2'])
    expect(h.listRawCalls).toBe(0)
  })

  it('水位那一刻有开着的 run:页这条路不成立,退回整份账本', async () => {
    const h = pageHarness([created(1), userMessage(2, 'm1', '整份那条路的内容')])
    h.serve = () => ({
      messages: [pageMessage('p1', '页里那一条')],
      results: {},
      hasMoreBefore: false,
      watermark: 7,
      activeMessageId: 'a1',
    })

    await state().open(SESSION)
    await settle()

    // 页那一发白问了,但**一个字节都没写进这台机器**,所以退回去是干净的。
    expect(h.pages.length).toBe(1)
    expect(h.listRawCalls).toBe(1)
    expect(ids()).toEqual(['m1'])
    expect(state().hasMoreBefore).toBe(false)
  })

  it('页读不到也退回整份账本 —— 那条路是全集,不是一次降级', async () => {
    const h = pageHarness([created(1), userMessage(2, 'm1', '整份那条路的内容')])
    h.serve = () => {
      throw new Error('页炸了')
    }

    await state().open(SESSION)
    await settle()

    expect(h.listRawCalls).toBe(1)
    expect(ids()).toEqual(['m1'])
  })
})

describe('页里的工具结果:线上一份,屏幕上三处', () => {
  it('三格引用挂回去的是**同一个值**(去重的全部意义)', async () => {
    const h = pageHarness([])
    h.serve = () => ({
      messages: [pageToolMessage('a1', 'c1', { '@pageResult': 'c1' })],
      results: { c1: { kind: 'inline', value: '一段输出' } },
      hasMoreBefore: false,
      watermark: 3,
    })
    await state().open(SESSION)
    await settle()

    const message = state().messages[0] as unknown as {
      toolCalls: { result: unknown }[]
      steps: { toolCall: { result: unknown }; result: unknown }[]
    }
    expect(message.toolCalls[0].result).toBe('一段输出')
    expect(message.steps[0].toolCall.result).toBe('一段输出')
    expect(message.steps[0].result).toBe('一段输出')
  })

  it('大结果只带尺寸:屏幕上是一枚引用,展开时才取正文并**就地**换掉', async () => {
    const h = pageHarness([])
    h.serve = () => ({
      messages: [
        pageMessage('m0', '不含结果的那一条'),
        pageToolMessage('a1', 'c1', { '@pageResult': 'c1' }),
      ],
      results: {
        c1: { kind: 'reference', toolCallId: 'c1', slot: 'result', bytes: 40960, hash: 'ab12', preview: '开头那一段' },
      },
      hasMoreBefore: false,
      watermark: 3,
    })
    await state().open(SESSION)
    await settle()

    const before = state().messages
    const ref = (before[1] as unknown as { toolCalls: { result: { '@toolResult'?: unknown } }[] })
      .toolCalls[0].result['@toolResult'] as { toolCallId: string; slot: string; bytes: number }
    expect(ref).toMatchObject({ toolCallId: 'c1', slot: 'result', bytes: 40960 })

    h.body = '取回来的正文'
    state().fetchToolResult({ toolCallId: 'c1', slot: 'result', bytes: 40960, hash: 'ab12' })
    expect(state().toolResults['c1']).toBe('loading')
    await settle()

    expect(h.bodies).toEqual([{ toolCallId: 'c1', slot: 'result' }])
    const after = state().messages
    const call = (after[1] as unknown as { toolCalls: { result: unknown }[] }).toolCalls[0]
    expect(call.result).toBe('取回来的正文')
    // 律④:换的只有含它的那一条,另一条连引用都没动。
    expect(after[0]).toBe(before[0])
    expect(after[1]).not.toBe(before[1])
    // 取成功的那一格不留在表上 —— 屏幕上「已拉」的形状就是那段正文出现了。
    expect(state().toolResults['c1']).toBeUndefined()
  })

  it('取不到就说读不到,不画一段空白的结果', async () => {
    const h = pageHarness([])
    h.serve = () => ({
      messages: [pageToolMessage('a1', 'c1', { '@pageResult': 'c1' })],
      results: {
        c1: { kind: 'reference', toolCallId: 'c1', slot: 'result', bytes: 40960, hash: 'ab12' },
      },
      hasMoreBefore: false,
      watermark: 3,
    })
    await state().open(SESSION)
    await settle()

    h.body = undefined
    state().fetchToolResult({ toolCallId: 'c1', slot: 'result', bytes: 40960, hash: 'ab12' })
    await settle()
    expect(state().toolResults['c1']).toBe('failed')
  })
})

describe('上翻取页:本地那一批用完了才往 core 要', () => {
  it('接一页在前面,游标与读数跟着走', async () => {
    const h = pageHarness([])
    h.serve = (call) =>
      call.before === undefined
        ? {
          messages: [pageMessage('p3', '第三条')],
          results: {},
          hasMoreBefore: true,
          nextBefore: 'cur-3',
          watermark: 9,
        }
        : {
          messages: [pageMessage('p1', '第一条'), pageMessage('p2', '第二条')],
          results: {},
          hasMoreBefore: false,
          watermark: 9,
        }
    await state().open(SESSION)
    await settle()
    expect(ids()).toEqual(['p3'])

    const tick = state().olderTick
    expect(state().loadOlder()).toBe(true)
    expect(state().loadingOlder).toBe(true)
    await settle()

    expect(ids()).toEqual(['p1', 'p2', 'p3'])
    expect(h.pages[1]).toEqual({ limit: 24, before: 'cur-3' })
    expect(state().hasMoreBefore).toBe(false)
    expect(state().loadingOlder).toBe(false)
    // 「刚刚发生了一次 prepend」是一件**事** —— 补偿那一格按它的沿走。
    expect(state().olderTick).toBe(tick + 1)
  })

  it('上面没有了就是恒等 —— 不发那一趟,也不留那格补偿', async () => {
    const h = pageHarness([])
    h.serve = () => ({
      messages: [pageMessage('p1', '就这一条')],
      results: {},
      hasMoreBefore: false,
      watermark: 3,
    })
    await state().open(SESSION)
    await settle()

    expect(state().loadOlder()).toBe(false)
    expect(h.pages.length).toBe(1)
  })

  it('边界那一条又回来一次:按 id 去重,不按条数', async () => {
    const h = pageHarness([])
    h.serve = (call) =>
      call.before === undefined
        ? {
          messages: [pageMessage('p2', '第二条')],
          results: {},
          hasMoreBefore: true,
          nextBefore: 'cur-2',
          watermark: 9,
        }
        : {
          messages: [pageMessage('p1', '第一条'), pageMessage('p2', '第二条')],
          results: {},
          hasMoreBefore: false,
          watermark: 9,
        }
    await state().open(SESSION)
    await settle()

    state().loadOlder()
    await settle()
    expect(ids()).toEqual(['p1', 'p2'])
  })
})

describe('锚点在尾页之外:按页往前取,取不到就落底', () => {
  it('往前翻到含锚点那一页为止', async () => {
    const h = pageHarness([])
    saveSessionScrollAnchor(SESSION, { messageId: 'p1', offset: 0 })
    h.serve = (call) =>
      call.before === undefined
        ? {
          messages: [pageMessage('p3', '第三条')],
          results: {},
          hasMoreBefore: true,
          nextBefore: 'cur-3',
          watermark: 9,
        }
        : call.before === 'cur-3'
          ? {
            messages: [pageMessage('p2', '第二条')],
            results: {},
            hasMoreBefore: true,
            nextBefore: 'cur-2',
            watermark: 9,
          }
          : {
            messages: [pageMessage('p1', '第一条')],
            results: {},
            hasMoreBefore: true,
            nextBefore: 'cur-1',
            watermark: 9,
          }

    await state().open(SESSION)
    await settle()

    expect(h.pages.length).toBe(3)
    expect(ids()).toEqual(['p1', 'p2', 'p3'])
    saveSessionScrollAnchor(SESSION, undefined)
    resetSessionViewStates()
  })

  it('够不到就到此为止(封顶 8 页)—— 人回到的是最新那一屏,不是把整条会话拉回来', async () => {
    const h = pageHarness([])
    saveSessionScrollAnchor(SESSION, { messageId: '够不到的那一条', offset: 0 })
    let page = 0
    h.serve = () => {
      page += 1
      return {
        messages: [pageMessage(`p${page}`, `第 ${page} 页`)],
        results: {},
        hasMoreBefore: true,
        nextBefore: `cur-${page}`,
        watermark: 9,
      }
    }

    await state().open(SESSION)
    await settle()

    expect(h.pages.length).toBe(CHAT_PAGE_HUNT_LIMIT)
    expect(state().status).toBe('ready')
    expect(state().hasMoreBefore).toBe(true)
    resetSessionViewStates()
  })
})

describe('接缝闸:折不下去的那一条要重取,不许静默丢', () => {
  it('指着水位之前那条 run 的事件 → 重取页(不是当场丢掉)', async () => {
    vi.useFakeTimers()
    const h = pageHarness([])
    h.serve = () => ({
      messages: [pageMessage('p1', '页里那一条')],
      results: {},
      hasMoreBefore: false,
      watermark: 7,
    })
    await state().open(SESSION)
    await vi.advanceTimersByTimeAsync(30)
    expect(h.pages.length).toBe(1)

    // `run/end` 指着一条**水位之前**就开张的 run —— 空状态上 `runs.get` 落空,
    // 硬折进去就是让屏幕与账本分家。
    h.emitLedger(runEnd(8, '水位之前那条 run'))
    await vi.advanceTimersByTimeAsync(REFOLD_THROTTLE_MS + 60)

    expect(h.pages.length).toBe(2)
    vi.useRealTimers()
  })
})

describe('账本 blob 回放:文本 blob 要先解回 utf8', () => {
  const toolCall = (seq: number, runId: string, messageId: string, callId: string): Ledger => ({
    seq,
    time: T0,
    type: 'tool/call',
    data: { callId, name: 'read', argumentsRaw: '{"path":"/tmp/shot.png"}', messageId, runId },
  })
  const toolResult = (seq: number, runId: string, callId: string, blob: { hash: string; bytes: number; mime: string }): Ledger => ({
    seq,
    time: T0,
    type: 'tool/result',
    data: {
      callId,
      isError: false,
      resultPreview: '[Image file: /tmp/shot.png]',
      result: { text: '[Image file: /tmp/shot.png]' },
      resultData: { blob },
      reportedTitle: 'Image: shot.png',
      sourceSeq: seq - 1,
      runId,
    },
  })
  const structured = {
    title: 'Image: shot.png',
    output: '[Image file: /tmp/shot.png]',
    metadata: { path: '/tmp/shot.png', isBinary: true, mimeType: 'image/png' },
    attachments: [{ type: 'image', path: '/tmp/shot.png', content: 'aGVsbG8=', mimeType: 'image/png' }],
  }
  const callOf = (messageId: string) =>
    (state().messages.find(m => m.id === messageId)?.toolCalls ?? [])[0] as { result?: unknown } | undefined

  /**
   * 病历(10-08):read 读了一张 300KB 的图,结局超 64KB 落 `blobs/`(`mime: text/plain`)。
   * `readBlob` 交回的是 base64,壳原样塞给折叠器,折叠器拿它去 `JSON.parse` 解不出,
   * 工具卡一直停在「[Image file: …] This image was attached…」那段文字,图一帧都没出现。
   */
  it('`text/*` 的 blob 解回 utf8 之后,结局是结构化的那一份(附件里有图)', async () => {
    const h = harness([
      created(1),
      userMessage(2, 'm1', '看看这张图'),
      runStart(3, 'r1', 'a1'),
      toolCall(4, 'r1', 'a1', 'c1'),
      toolResult(5, 'r1', 'c1', { hash: 'abcdef0123456789', bytes: 400, mime: 'text/plain' }),
    ])
    h.port.readBlob = async () => ({
      base64: Buffer.from(JSON.stringify(structured), 'utf8').toString('base64'),
      bytes: 400,
    })
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    await settle()

    expect(callOf('a1')?.result).toEqual(structured)
  })

  it('解回来不是 JSON 时退回文本结局,而且只问一次', async () => {
    const h = harness([
      created(1),
      userMessage(2, 'm1', '看看这张图'),
      runStart(3, 'r1', 'a1'),
      toolCall(4, 'r1', 'a1', 'c1'),
      toolResult(5, 'r1', 'c1', { hash: 'abcdef0123456789', bytes: 400, mime: 'text/plain' }),
    ])
    let asked = 0
    h.port.readBlob = async () => {
      asked += 1
      return { base64: 'bm90IGpzb24=', bytes: 8 }
    }
    configureChatPort(h.port)
    await state().open(SESSION)
    await settle()
    await settle()

    // 解回来不是 JSON:折叠器照旧退回文本结局,而且只问一次、不再反复拉。
    expect(callOf('a1')?.result).toBe('[Image file: /tmp/shot.png]')
    expect(asked).toBe(1)
  })
})
