import type { ContractClient } from '@onething/client-next/client-next-client'
import type { Terminal, TerminalChunk, TerminalContract } from '@onething/contract/terminal'
import { afterEach, describe, expect, it } from 'vitest'
import { TerminalSession } from '../../content/terminal/session'
import type { TerminalScreen } from '../../content/terminal/screen'
import { settleBackendKind } from '../../platform/backend-kind'
import type { TerminalDataFact, TerminalExitFact, TerminalPort } from '../terminal-port'
import { resetTerminalPort, terminalPort } from '../terminal-port'
import type { NextReadyListener, NextSignalListener } from './next-stream'
import { NextTerminalPort, terminalInfoOf, type NextTerminalFeed } from './terminal-next'

/**
 * 终端接新后端(S4-d):契约 `terminal` 摆成壳的 `TerminalPort`;输出按 `seq` 交,断线重连后按自己的序号 `replay` 补齐,
 * 补回来之前到的帧攒着、排在补回来的那几批后面;组件(`TerminalSession`)一个字不改。
 *
 * 反证纪律(拆掉即红,10-25 逐条试过):
 *  · 拆掉 `onReady` 里的 `#catchUpAll` → 「流重连」「断线期间退出了」「dropped」「组件不改」四条红(终端闲着时断线期间那几批
 *    永远不上屏 —— 只有又来一帧跳号才补得回来);
 *  · 拆掉 `#take` 里「有回放在飞就攒着」那一支 → 「接收方写完之前」「流重连」两条红(紧接着账上序号的那一帧抢在回放前面、
 *    回放回来又交一遍);
 *  · 拆掉 `#queue` 里的 `afterReceiver` 等待 → 「接收方写完之前」那一条红;
 *  · 拆掉 `#take` 里 `seq <= delivered` 那一句 → 「接收方写完之前」「流重连」两条红(重的交了第二次)。
 */

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function row(terminalId: string, patch: Partial<Terminal> = {}): Terminal {
  return {
    terminalId,
    shell: '/bin/zsh',
    cwd: '/work',
    pid: 100,
    cols: 80,
    rows: 24,
    startedAt: 1_000,
    status: 'running',
    exitCode: null,
    signal: null,
    ...patch,
  }
}

function coded(code: string, message = code): Error {
  return Object.assign(new Error(message), { code })
}

/** 一台假的新后端:终端的行、每一格吐过的输出(回放环)、可以拦住回放的闸,以及每一发调用。 */
function fakeBackend(initial: Terminal[] = []) {
  const state = {
    rows: [...initial],
    output: new Map<string, TerminalChunk[]>(),
    dropped: new Map<string, { fromSeq: number; toSeq: number }>(),
    /** 回放在被叫到的那一刻拍快照,然后等这道闸(null = 当场答)。 */
    gate: null as Promise<void> | null,
  }
  const calls = {
    open: [] as unknown[],
    write: [] as unknown[],
    resize: [] as unknown[],
    close: [] as unknown[],
    list: 0,
    replay: [] as Array<{ terminalId: string; afterSeq?: number }>,
  }
  const find = (terminalId: string) => {
    const found = state.rows.find((one) => one.terminalId === terminalId)
    if (!found) throw coded('TERMINAL_NOT_FOUND', '没有这个终端(关掉了,或后端重启过)')
    return found
  }
  const running = (terminalId: string) => {
    const found = find(terminalId)
    if (found.status === 'exited') throw coded('TERMINAL_EXITED', 'shell 已经退出')
    return found
  }
  const client = {
    commands: {
      open: async (input: { cwd?: string; cols?: number; rows?: number }) => {
        calls.open.push(input)
        if (input.cwd === '/nope') throw coded('CWD_NOT_FOUND', 'cwd 不是一个存在的目录的绝对路径')
        const made = row('t-new', { cwd: input.cwd ?? '/home/me' })
        state.rows.push(made)
        return made
      },
      write: async (input: { terminalId: string; data: string }) => {
        calls.write.push(input)
        running(input.terminalId)
        return { ok: true as const }
      },
      resize: async (input: { terminalId: string; cols: number; rows: number }) => {
        calls.resize.push(input)
        return { ...running(input.terminalId), cols: input.cols, rows: input.rows }
      },
      close: async (input: { terminalId: string }) => {
        calls.close.push(input)
        const found = find(input.terminalId)
        state.rows = state.rows.filter((one) => one !== found)
        return { ...found, status: 'exited' as const }
      },
    },
    queries: {
      list: async () => {
        calls.list += 1
        return { items: [...state.rows] }
      },
      replay: async (input: { terminalId: string; afterSeq?: number }) => {
        calls.replay.push(input)
        find(input.terminalId)
        const all = state.output.get(input.terminalId) ?? []
        const afterSeq = input.afterSeq ?? 0
        const snapshot = {
          terminalId: input.terminalId,
          chunks: all.filter((chunk) => chunk.seq > afterSeq),
          lastSeq: all.at(-1)?.seq ?? 0,
          dropped: state.dropped.get(input.terminalId) ?? null,
        }
        if (state.gate) await state.gate
        return snapshot
      },
    },
  } as unknown as ContractClient<TerminalContract>
  /** 拦住接下来的回放;交回放行。 */
  const holdReplays = () => {
    let release = () => {}
    state.gate = new Promise<void>((resolve) => {
      release = resolve
    })
    return () => {
      state.gate = null
      release()
    }
  }
  return { state, calls, client, holdReplays }
}

/** 一条假的全局流:按名字分发信号,`reconnect()` = 又接上了一次。 */
function fakeStream() {
  const signals = new Map<string, Set<NextSignalListener>>()
  const readies = new Set<NextReadyListener>()
  const feed: NextTerminalFeed = {
    onSignal(name, listener) {
      let set = signals.get(name)
      if (!set) {
        set = new Set()
        signals.set(name, set)
      }
      set.add(listener)
      return () => void set.delete(listener)
    },
    onReady(listener) {
      readies.add(listener)
      return () => void readies.delete(listener)
    },
    ready: () => Promise.resolve(),
  }
  return {
    feed,
    emit(name: string, payload: unknown) {
      for (const listener of [...(signals.get(name) ?? [])]) listener(payload)
    },
    reconnect() {
      for (const listener of [...readies]) listener({ first: false })
    },
    listenerCount: () => readies.size + [...signals.values()].reduce((sum, set) => sum + set.size, 0),
  }
}

/** 一套:假后端 + 假流 + 端口;接收方写完那一拍由测试手动放(`flushReceiver`)。 */
function setup(initial: Terminal[] = [row('t1')]) {
  const backend = fakeBackend(initial)
  const stream = fakeStream()
  const receivers: Array<() => void> = []
  const port = new NextTerminalPort({
    terminal: async () => backend.client,
    stream: () => stream.feed,
    connected: async () => undefined,
    afterReceiver: (run) => void receivers.push(run),
  })
  /** 后端吐一批(记进回放环);`live` 时同时经流推出去 —— 断线时不推。 */
  const produce = (terminalId: string, text: string, live = true) => {
    const chunks = backend.state.output.get(terminalId) ?? []
    const chunk = { seq: (chunks.at(-1)?.seq ?? 0) + 1, text }
    chunks.push(chunk)
    backend.state.output.set(terminalId, chunks)
    if (live) stream.emit('terminal.output', { terminalId, ...chunk })
    return chunk.seq
  }
  const flushReceiver = async () => {
    await tick()
    for (const run of receivers.splice(0)) run()
    await tick()
  }
  const data: TerminalDataFact[] = []
  const exits: TerminalExitFact[] = []
  return { backend, stream, port, produce, flushReceiver, data, exits }
}

describe('往返:契约摆成旧形的那张口', () => {
  it('开:只交契约有的那三格(sessionId 之类不发),答旧形的一行,标题是 shell 的文件名;cwd 不合法照实答失败', async () => {
    const { port, backend } = setup([])
    const opened = await port.create({ cwd: '/work/a', sessionId: 's1', shell: '/bin/bash' })
    expect(backend.calls.open).toEqual([{ cwd: '/work/a' }])
    expect(opened).toEqual({
      success: true,
      terminal: { id: 't-new', title: 'zsh', cwd: '/work/a', shell: '/bin/zsh', cols: 80, rows: 24, createdAt: 1_000 },
    })
    expect(await port.create({})).toMatchObject({ success: true, terminal: { cwd: '/home/me' } })
    expect(backend.calls.open.at(-1)).toEqual({})
    expect(await port.create({ cwd: '/nope' })).toEqual({ success: false, error: 'cwd 不是一个存在的目录的绝对路径' })
  })

  it('列表:shell 退出了还没关的那一行带 exited.code(被信号杀掉是 null)', async () => {
    const { port } = setup([row('t1'), row('t2', { status: 'exited', exitCode: 3 }), row('t3', { status: 'exited', exitCode: null, signal: 'SIGKILL' })])
    const answer = await port.list()
    expect(answer.success).toBe(true)
    expect(answer.terminals.map((info) => [info.id, info.exited ?? null])).toEqual([
      ['t1', null],
      ['t2', { code: 3 }],
      ['t3', { code: null }],
    ])
    expect(terminalInfoOf(row('t4', { shell: 'fish' })).title).toBe('fish')
  })

  it('写 / 改尺寸:shell 已经退出(TERMINAL_EXITED)悄悄成功;没有这个终端照实失败;关 = close;回执不发请求', async () => {
    const { port, backend } = setup([row('t1'), row('t2', { status: 'exited', exitCode: 0 })])
    expect(await port.write('t1', 'ls\r')).toEqual({ success: true })
    expect(await port.write('t2', 'ls\r')).toEqual({ success: true })
    expect(await port.resize('t2', 100, 30)).toEqual({ success: true })
    expect(await port.write('gone', 'x')).toEqual({ success: false, error: '没有这个终端(关掉了,或后端重启过)' })
    expect(await port.resize('t1', 120, 40)).toEqual({ success: true })
    expect(backend.calls.resize.at(-1)).toEqual({ terminalId: 't1', cols: 120, rows: 40 })
    expect(await port.kill('t1')).toEqual({ success: true })
    expect(backend.calls.close).toEqual([{ terminalId: 't1' }])
    const asPort: TerminalPort = port
    expect(await asPort.ack('t2', 99_999, 7)).toEqual({ success: true })
    expect(backend.calls.write).toHaveLength(3)
  })

  it('attach:整份回放 + 那一行;dropped → truncated;那一行已经 exited 就当场报一次退出;没有这个终端 → 失败', async () => {
    const { port, produce, backend, exits } = setup([row('t1', { cols: 100, rows: 30 }), row('t2', { status: 'exited', exitCode: 2 })])
    port.onExit((fact) => exits.push(fact))
    produce('t1', 'a', false)
    produce('t1', 'b', false)
    backend.state.dropped.set('t2', { fromSeq: 1, toSeq: 4 })
    produce('t2', 'x', false)
    const first = await port.attach('t1')
    expect(first).toEqual({
      success: true,
      info: { id: 't1', title: 'zsh', cwd: '/work', shell: '/bin/zsh', cols: 100, rows: 30, createdAt: 1_000 },
      chunks: [{ seq: 1, data: 'a' }, { seq: 2, data: 'b' }],
      lastSeq: 2,
      truncated: false,
    })
    expect(backend.calls.replay).toEqual([{ terminalId: 't1', afterSeq: 0 }])
    expect(exits).toEqual([])
    const exited = await port.attach('t2')
    expect(exited).toMatchObject({ success: true, truncated: true, info: { exited: { code: 2 } } })
    expect(exits).toEqual([{ terminalId: 't2', exitCode: 2 }])
    expect(await port.attach('nope')).toEqual({ success: false, error: '没有这个终端(关掉了,或后端重启过)' })
  })
})

describe('序号与补齐', () => {
  it('attach 在飞时到的帧攒着、接在回放后面一起交回,不抢在回放前面交给订阅者;之后旧帧丢、新帧交', async () => {
    const { port, produce, backend, flushReceiver, data } = setup()
    port.onData((fact) => data.push(fact))
    produce('t1', 'a', false)
    const release = backend.holdReplays()
    const answering = port.attach('t1')
    await tick()
    expect(backend.calls.replay).toHaveLength(1)
    produce('t1', 'b')
    expect(data).toEqual([])
    release()
    const answer = await answering
    expect(answer.chunks).toEqual([{ seq: 1, data: 'a' }, { seq: 2, data: 'b' }])
    expect(answer.lastSeq).toBe(2)
    await flushReceiver()
    produce('t1', 'c')
    expect(data).toEqual([{ terminalId: 't1', seq: 3, data: 'c' }])
  })

  it('接收方写完之前(attach 答复交回去、还没过一个宏任务)到的帧也攒着,写完之后再交', async () => {
    const { port, produce, flushReceiver, data, stream } = setup()
    port.onData((fact) => data.push(fact))
    produce('t1', 'a', false)
    const answer = await port.attach('t1')
    expect(answer.lastSeq).toBe(1)
    // 实例的续体可能晚好几个微任务才写回放(真壳里经 `registry.lazyPort` 转一手):这期间到的帧照样不许抢先。
    for (let i = 0; i < 8; i += 1) await Promise.resolve()
    produce('t1', 'b')
    stream.emit('terminal.output', { terminalId: 't1', seq: 1, text: 'a' })
    expect(data).toEqual([])
    await flushReceiver()
    expect(data).toEqual([{ terminalId: 't1', seq: 2, data: 'b' }])
  })

  it('流重连:按自己的序号 replay 补齐、按序交出;补齐在飞时到的帧排在补回来的那几批后面;重的不交第二次', async () => {
    const { port, produce, backend, stream, flushReceiver, data } = setup()
    port.onData((fact) => data.push(fact))
    produce('t1', 'a', false)
    await port.attach('t1')
    await flushReceiver()
    produce('t1', 'b')
    // 断线期间吐的两批,流上没有。
    produce('t1', 'c', false)
    produce('t1', 'd', false)
    const release = backend.holdReplays()
    stream.reconnect()
    await tick()
    expect(backend.calls.replay.at(-1)).toEqual({ terminalId: 't1', afterSeq: 2 })
    // 补齐在飞时:一帧紧接着账上序号的(回放里也有它)、一帧更新的、一帧重的。
    stream.emit('terminal.output', { terminalId: 't1', seq: 3, text: 'c' })
    produce('t1', 'e')
    stream.emit('terminal.output', { terminalId: 't1', seq: 4, text: 'd' })
    release()
    await flushReceiver()
    expect(data.map((fact) => `${fact.seq}:${fact.data}`)).toEqual(['2:b', '3:c', '4:d', '5:e'])
    stream.emit('terminal.output', { terminalId: 't1', seq: 5, text: 'e' })
    expect(data).toHaveLength(4)
  })

  it('跳号:同一条连接上掉了帧就当场补一次,跳过来的那一帧排在补回来的后面', async () => {
    const { port, produce, backend, stream, flushReceiver, data } = setup()
    port.onData((fact) => data.push(fact))
    await port.attach('t1')
    await flushReceiver()
    produce('t1', 'a', false)
    const seq = produce('t1', 'b', false)
    stream.emit('terminal.output', { terminalId: 't1', seq, text: 'b' })
    await flushReceiver()
    expect(backend.calls.replay.at(-1)).toEqual({ terminalId: 't1', afterSeq: 0 })
    expect(data.map((fact) => fact.seq)).toEqual([1, 2])
  })

  it('断线期间退出了:接上之后补报一次退出;列表里没有了的(关掉了 / 后端换了一台)不再补', async () => {
    const { port, backend, stream, flushReceiver, exits } = setup([row('t1'), row('t2')])
    port.onExit((fact) => exits.push(fact))
    await port.attach('t1')
    await port.attach('t2')
    await flushReceiver()
    backend.state.rows = [row('t1', { status: 'exited', exitCode: 3 })]
    const before = backend.calls.replay.length
    stream.reconnect()
    await flushReceiver()
    expect(exits).toEqual([{ terminalId: 't1', exitCode: 3 }])
    expect(backend.calls.replay.slice(before)).toEqual([{ terminalId: 't1', afterSeq: 0 }])
    stream.reconnect()
    await flushReceiver()
    expect(backend.calls.replay.slice(before).map((call) => call.terminalId)).toEqual(['t1', 't1'])
  })

  it('补回来的那一段有 dropped(掉线期间吐超了回放环):第一批前面加一个全重置', async () => {
    const { port, produce, backend, stream, flushReceiver, data } = setup()
    port.onData((fact) => data.push(fact))
    produce('t1', 'a', false)
    await port.attach('t1')
    await flushReceiver()
    produce('t1', 'lost', false)
    produce('t1', 'kept-1', false)
    produce('t1', 'kept-2', false)
    backend.state.output.set('t1', backend.state.output.get('t1')!.filter((chunk) => chunk.seq > 2))
    backend.state.dropped.set('t1', { fromSeq: 2, toSeq: 2 })
    stream.reconnect()
    await flushReceiver()
    expect(data).toEqual([
      { terminalId: 't1', seq: 3, data: '\x1bckept-1' },
      { terminalId: 't1', seq: 4, data: 'kept-2' },
    ])
  })

  it('订阅的寿命:第一个订的人订上流、最后一个走的退掉并清账;没接上过的终端的输出原样转交;形状不对的帧当没看见', async () => {
    const { port, stream, flushReceiver, data, produce, backend } = setup()
    expect(stream.listenerCount()).toBe(0)
    const offData = port.onData((fact) => data.push(fact))
    const offExit = port.onExit(() => undefined)
    expect(stream.listenerCount()).toBe(4)
    stream.emit('terminal.output', { terminalId: 'other', seq: 9, text: 'z' })
    stream.emit('terminal.output', { terminalId: 'other', seq: 'x', text: 'z' })
    stream.emit('terminal.output', null)
    expect(data).toEqual([{ terminalId: 'other', seq: 9, data: 'z' }])
    await port.attach('t1')
    await flushReceiver()
    offData()
    offData()
    expect(stream.listenerCount()).toBe(4)
    offExit()
    expect(stream.listenerCount()).toBe(0)
    // 账清了:再订上之后断线重连不为它补(没人 attach 过)。
    port.onData((fact) => data.push(fact))
    produce('t1', 'a', false)
    const before = backend.calls.replay.length
    stream.reconnect()
    await flushReceiver()
    expect(backend.calls.replay.length).toBe(before)
  })
})

describe('组件不改:真 TerminalSession 接在新实现上', () => {
  /** 一张记事本屏幕:只记写了什么。 */
  function memoScreen() {
    const written: string[] = []
    const screen: TerminalScreen = {
      element: { dataset: {} } as unknown as HTMLElement,
      cols: 80,
      rows: 24,
      write: (data, done) => {
        written.push(data)
        done?.()
      },
      fit: () => null,
      resize: () => undefined,
      onData: () => undefined,
      onTitleChange: () => undefined,
      find: () => false,
      clearFind: () => undefined,
      onFindResults: () => undefined,
      refreshFace: () => undefined,
      attachKeyGuard: () => undefined,
      focusScreen: () => undefined,
      dispose: () => undefined,
    }
    return { screen, written }
  }

  it('attach 在飞、断线、补齐在飞时各到几帧:屏上逐字是后端吐的那一串,一批不丢、一批不重;退出走到「已退出」', async () => {
    const backend = fakeBackend([row('t1')])
    const stream = fakeStream()
    const port = new NextTerminalPort({ terminal: async () => backend.client, stream: () => stream.feed, connected: async () => undefined })
    const produce = (text: string, live = true) => {
      const chunks = backend.state.output.get('t1') ?? []
      const chunk = { seq: (chunks.at(-1)?.seq ?? 0) + 1, text }
      chunks.push(chunk)
      backend.state.output.set('t1', chunks)
      if (live) stream.emit('terminal.output', { terminalId: 't1', ...chunk })
    }
    const { screen, written } = memoScreen()
    produce('$ ', false)
    let release = backend.holdReplays()
    const session = new TerminalSession('t1', { port, screen })
    const attaching = session.attach()
    await tick()
    produce('echo hi\r\n')
    release()
    await attaching
    produce('hi\r\n')
    await tick()
    produce('$ ')
    // 第一次断线:断线期间吐了两批,接上之后终端闲着(没有新帧来跳号)—— 只有重连那一拍的补齐能把它们带回来。
    produce('cut-1\r\n', false)
    produce('cut-2\r\n', false)
    stream.reconnect()
    await tick()
    await tick()
    expect(written.join('')).toBe((backend.state.output.get('t1') ?? []).map((chunk) => chunk.text).join(''))
    // 第二次断线:补齐在飞时又到一帧,排在补回来的那一批后面。
    produce('cut-3\r\n', false)
    release = backend.holdReplays()
    stream.reconnect()
    await tick()
    produce('cut-4\r\n')
    release()
    await tick()
    await tick()
    produce('$ ')
    backend.state.rows = [row('t1', { status: 'exited', exitCode: 0 })]
    stream.emit('terminal.exited', { terminalId: 't1', exitCode: 0, signal: null })
    await tick()
    const expected = (backend.state.output.get('t1') ?? []).map((chunk) => chunk.text).join('')
    expect(written.join('')).toBe(expected)
    expect(session.get()).toMatchObject({ state: 'exited', exitCode: 0, cwd: '/work' })
    session.dispose()
    expect(stream.listenerCount()).toBe(0)
  })
})

describe('挑选', () => {
  afterEach(() => {
    settleBackendKind('legacy')
    resetTerminalPort()
  })

  it('新后端下 terminalPort() 交的是新实现,造一次', async () => {
    settleBackendKind('next')
    resetTerminalPort()
    const first = await terminalPort()
    expect(first).toBeInstanceOf(NextTerminalPort)
    expect(await terminalPort()).toBe(first)
  })
})
