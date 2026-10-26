import type { Transport } from '@onething/client-next/client-next-transport'
import type { StreamFrame } from '@onething/contract/contract-define'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { onNextConnectionChange, whenNextConnected } from './next-connection'

/**
 * **新后端的那一条全局推送流**(S4-b 笔 2;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §3)。
 *
 * 新后端只有一条 `/api/stream`,不带 `?session`,广播所有会话。帧四种:`record`(某条会话的账本记录)、
 * `signal`(按名字的信号:`part.chunk`、`tool.output`、`session.notice` …)、`job`(某个流程的账本记录)、
 * `ready`(后端把这条流登记好了)。这只类只做四件事,**不认识任何一种记录、任何一个信号**:
 *  · 记录按会话分发给 `onRecord` 的订阅者(它们自己按 `sessionId` 找收件人);
 *  · 信号按名字分发给 `onSignal(name)` 的订阅者;
 *  · 流程的记录分发给 `onJob` 的订阅者(10-26 任务面立;它们自己按 `jobId` 找收件人);
 *  · 每收到一次 `ready` 告诉 `onReady` 的订阅者(`first` = 这只流第一次接上),`ready()` 等的就是它。
 * 断了按退避重连,状态(与旧壳推送枢纽同名的五格)经 `status()` / `onStatusChange` 交给
 * `platform/connection.ts`,那边原样接到 `connectionStatus()`。
 *
 * ── 谁先订都行 ─────────────────────────────────────────────────────────
 * 会话列表的 `listen` 与聊天的 `attach` 都只说「我要听」与「等它接上」,谁先到谁把流拉起来,
 * 后到的挂在同一条上;`ready()` 在流活着时当场 resolve,在连 / 重连时等下一次 `ready`。
 *
 * ── 补齐不在这里 ───────────────────────────────────────────────────────
 * SSE 没有 id,断线期间的记录由各会话按 `lastSeq` 自己补(`ledger({after})` + `inFlight`,在
 * `chat-machine-next.ts`;会话列表整表重拉)。这只类只负责「又接上了」这一拍(`onReady` 的 `first: false`)。
 *
 * ── 后端换了地址(笔 4)────────────────────────────────────────────────
 * 崩溃重拉之后端口与 token 都换了(U44 ④)。`next-connection.ts` 换完 `Transport` 就叫这里(`onNextConnectionChange`):
 * 掐掉当前那条 fetch(它可能还挂在旧地址上,也可能正在退避里睡着),不等退避、马上连新地址;之后照常等 `ready`,
 * 那一拍之后的补齐与普通断线重连是同一套。
 */

/** 与旧壳推送枢纽(`EventHubStatus`)同名的五格,`connectionStatus()` 原样交出去。 */
export type NextStreamStatus = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'closed'

export type NextRecordListener = (sessionId: string, record: SealedSessionRecord) => void
export type NextSignalListener = (payload: unknown) => void
/** 流程账本的一条记录(形状归契约 `job-records`,这里不认识)。 */
export type NextJobListener = (jobId: string, record: unknown) => void
export type NextReadyListener = (info: { readonly first: boolean }) => void

/** 重连退避:第 n 次失败等第 n 格(超出取最后一格)。接上一次就归零。 */
export const NEXT_STREAM_RETRY_MS: readonly number[] = [250, 500, 1000, 2000, 4000]

export interface NextStreamOptions {
  /** 拿传输。缺省等 `connectNext`(连通之前订的人一样算数)。 */
  readonly transport?: () => Promise<Transport>
  /** 订「传输换了」(后端换了地址)。缺省 `onNextConnectionChange`。 */
  readonly onTransportChange?: (listener: () => void) => () => void
  readonly retryMs?: readonly number[]
  readonly sleep?: (ms: number) => Promise<void>
}

export class NextStream {
  readonly #transport: () => Promise<Transport>
  readonly #onTransportChange: (listener: () => void) => () => void
  readonly #retryMs: readonly number[]
  readonly #sleep: (ms: number) => Promise<void>
  readonly #records = new Set<NextRecordListener>()
  readonly #signals = new Map<string, Set<NextSignalListener>>()
  readonly #readies = new Set<NextReadyListener>()
  readonly #jobs = new Set<NextJobListener>()
  readonly #statusListeners = new Set<(status: NextStreamStatus) => void>()
  /** 等「下一次 ready」的人(`ready()` 在流还没活着时交出去的那些 promise)。 */
  #readyWaiters: Array<() => void> = []
  #status: NextStreamStatus = 'idle'
  #started = false
  #closed = false
  #everReady = false
  #abort: AbortController | undefined
  /** 退避里睡着时的「别睡了」(换地址时叫);没在睡 = undefined。 */
  #wake: (() => void) | undefined
  /** 换地址了:这一圈掐掉之后不退避、马上重连。 */
  #moved = false
  #offTransportChange: (() => void) | undefined

  constructor(options: NextStreamOptions = {}) {
    this.#transport = options.transport ?? (async () => (await whenNextConnected()).transport)
    this.#onTransportChange = options.onTransportChange ?? ((listener) => onNextConnectionChange(() => listener()))
    this.#retryMs = options.retryMs ?? NEXT_STREAM_RETRY_MS
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  /** 听所有会话的账本记录。第一个订阅者把流拉起来。 */
  onRecord(listener: NextRecordListener): () => void {
    this.#records.add(listener)
    this.#start()
    return () => void this.#records.delete(listener)
  }

  /** 听某个名字的信号。 */
  onSignal(name: string, listener: NextSignalListener): () => void {
    let set = this.#signals.get(name)
    if (!set) {
      set = new Set()
      this.#signals.set(name, set)
    }
    set.add(listener)
    this.#start()
    return () => void set.delete(listener)
  }

  /** 听所有流程的账本记录。 */
  onJob(listener: NextJobListener): () => void {
    this.#jobs.add(listener)
    this.#start()
    return () => void this.#jobs.delete(listener)
  }

  /** 每次接上(含重连)那一拍。 */
  onReady(listener: NextReadyListener): () => void {
    this.#readies.add(listener)
    this.#start()
    return () => void this.#readies.delete(listener)
  }

  /** 流活着就当场 resolve;在连 / 重连就等下一次 `ready`。关掉之后永不 resolve。 */
  ready(): Promise<void> {
    this.#start()
    if (this.#status === 'live') return Promise.resolve()
    return new Promise((resolve) => this.#readyWaiters.push(resolve))
  }

  status(): NextStreamStatus {
    return this.#status
  }

  onStatusChange(listener: (status: NextStreamStatus) => void): () => void {
    this.#statusListeners.add(listener)
    return () => void this.#statusListeners.delete(listener)
  }

  /** 关掉(终态)。幂等。 */
  close(): void {
    if (this.#closed) return
    this.#closed = true
    this.#offTransportChange?.()
    this.#offTransportChange = undefined
    this.#abort?.abort()
    this.#abort = undefined
    this.#wake?.()
    this.#readyWaiters = []
    this.#setStatus('closed')
  }

  #start(): void {
    if (this.#started || this.#closed) return
    this.#started = true
    this.#offTransportChange = this.#onTransportChange(() => this.#transportChanged())
    void this.#loop()
  }

  /** 后端换了地址:掐掉当前那条、叫醒退避,下一圈拿新传输。 */
  #transportChanged(): void {
    if (this.#closed) return
    this.#moved = true
    this.#abort?.abort()
    this.#wake?.()
  }

  async #loop(): Promise<void> {
    let failures = 0
    while (!this.#closed) {
      const controller = new AbortController()
      this.#abort = controller
      this.#setStatus(this.#everReady || failures > 0 ? 'reconnecting' : 'connecting')
      try {
        const transport = await this.#transport()
        for await (const frame of transport.stream({ signal: controller.signal })) {
          if (this.#closed) break
          if (frame.kind === 'ready') {
            failures = 0
            this.#announceReady()
            continue
          }
          this.#dispatch(frame)
        }
      } catch {
        // 断了(网断 / 后端退了 / 被关掉):落到下面的退避重连。
      }
      if (this.#closed) break
      this.#setStatus('reconnecting')
      if (this.#moved) {
        this.#moved = false
        failures = 0
        continue
      }
      if (await this.#backoff(this.#retryMs[Math.min(failures, this.#retryMs.length - 1)] ?? 1000)) failures = 0
      else failures += 1
    }
  }

  /** 退避睡一觉;换地址(或关掉)时当场醒。答「是不是换地址叫醒的」(是就从头数退避)。 */
  async #backoff(ms: number): Promise<boolean> {
    const woken = new Promise<void>((resolve) => {
      this.#wake = resolve
    })
    await Promise.race([this.#sleep(ms), woken])
    this.#wake = undefined
    const moved = this.#moved
    this.#moved = false
    return moved
  }

  #announceReady(): void {
    const first = !this.#everReady
    this.#everReady = true
    this.#setStatus('live')
    const waiters = this.#readyWaiters
    this.#readyWaiters = []
    for (const wake of waiters) wake()
    for (const listener of [...this.#readies]) safely(() => listener({ first }))
  }

  #dispatch(frame: StreamFrame): void {
    if (frame.kind === 'record') {
      const record = frame.record as SealedSessionRecord
      for (const listener of [...this.#records]) safely(() => listener(frame.sessionId, record))
      return
    }
    if (frame.kind === 'signal') {
      const set = this.#signals.get(frame.name)
      if (!set) return
      for (const listener of [...set]) safely(() => listener(frame.payload))
      return
    }
    if (frame.kind === 'job') {
      for (const listener of [...this.#jobs]) safely(() => listener(frame.jobId, frame.record))
    }
  }

  #setStatus(next: NextStreamStatus): void {
    if (this.#status === next) return
    this.#status = next
    for (const listener of [...this.#statusListeners]) safely(() => listener(next))
  }
}

/** 一个订阅者炸掉不许拖累下一个,更不许把流的读循环带走。 */
function safely(run: () => void): void {
  try {
    run()
  } catch {
    // 吞掉:读循环比任何一个订阅者都重要。
  }
}

/** 全进程那一条(一个 `const` 持有器,第一次要的时候才造 —— import 不做事)。 */
const holder: { stream?: NextStream } = {}

export function nextStream(): NextStream {
  holder.stream ??= new NextStream()
  return holder.stream
}

/**
 * **HMR 退役**(壳 CLAUDE.md 施工纪律):那条流的读循环与订阅表住在这个模块实例上,热更时关掉,
 * 下一个要它的人造新的。复用 `close()` 那一口拆卸,不写第二套。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    holder.stream?.close()
    holder.stream = undefined
  })
}
