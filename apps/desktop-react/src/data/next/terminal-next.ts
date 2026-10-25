import type { ContractClient } from '@onething/client-next/client-next-client'
import {
  terminalContract,
  terminalExitedSignalSchema,
  terminalOutputSignalSchema,
  type Terminal,
  type TerminalChunk,
  type TerminalContract,
} from '@onething/contract/terminal'
import type {
  TerminalAttachResponse,
  TerminalCreateRequest,
  TerminalCreateResponse,
  TerminalInfo,
  TerminalListResponse,
  TerminalSimpleResponse,
} from '@shared/ipc/terminal'
import type { TerminalDataFact, TerminalExitFact, TerminalPort } from '../terminal-port'
import { nextApi, whenNextConnected } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **新后端那一套终端端口**(S4-d;正本 `docs/design/rewrite-2026-10/terminal.md` §1、§3,
 * `desktop-data-layer.md` §2)。接缝是 `../terminal-port.ts` 的 `TerminalPort`,由 `data/backends.ts` 挑;
 * 终端实例(`content/terminal/session.ts`)、注册表与列表读数一个字不改,所以这里把契约 `terminal` 摆成那张口:
 *
 *  · `create` → `open`(只交契约有的 `cwd` / `cols` / `rows`;旧请求里的 `shell` / `command` / `env` / `owner` /
 *    `sessionId` 新契约没有,不发 —— 壳今天也只交 `cwd`);`kill` → `close`;`list` / `write` / `resize` 同名;
 *  · 一行 `Terminal` → 旧形 `TerminalInfo`:`id` = `terminalId`、标题 = shell 的文件名(与旧后端同一句)、
 *    `createdAt` = `startedAt`、`status: exited` → `exited: { code }`;没有 `owner`(新后端只有人自己开的终端);
 *  · `attach` = 一次 `list`(那一行)+ 一次 `replay({ afterSeq: 0 })`(整份回放),`dropped` → `truncated`(实例据此先写
 *    一个全重置);那一行已经是 `exited` 就当场报一次退出 —— 实例里「死讯不许被一次迟到的 attach 盖掉」那一句接得住;
 *  · **没有流控**(U47):`ack` 答成功、不发请求,`attach` 不交代次(实例照旧记 0,回执无人收);
 *  · 写 / 改尺寸遇到 `TERMINAL_EXITED`(shell 已经退出)答成功、什么都不做 —— 与旧后端悄悄不做同一个口径(正本 §8 ⑤
 *    「界面可以直接忽略」),退出那件事由 `terminal.exited` 说;`TERMINAL_NOT_FOUND`(关掉了、后端换了一台)照实答失败,
 *    实例据此进「已断开」→ 点重连 attach 不上 →「已结束」,与旧后端重启之后那一程同一条路。
 *
 * ── 序号与补齐(正本 §3「界面接法」)────────────────────────────────────
 * `terminal.output` 每个终端的 `seq` 从 1 数、连续;不落账,掉线期间的那几批只能 `replay` 补。这一侧给**接上过的**终端
 * 各记一本账(已经交出去的最大序号 + 回放在飞时攒着的帧):
 *  · **先订流、再回放**:`attach` 一开口(在等流接上之前)这一格就开始攒,流 `ready` 之后才发 `replay`;回放回来,攒着的
 *    里头与回放重的丢、接得上的接在回放后面一起交回 —— 两头都有的那几批按 `seq` 去重;
 *  · **攒到接收方写完为止**:attach 的答复交回去之后,实例要在它的 `await` 续体里把回放写进屏幕、记下 `lastSeq`;这期间
 *    到的帧要是直接交过去,会抢在回放前面写上屏。所以回放落地之后再攒一个宏任务(`afterReceiver`)才放行;
 *  · **流重连**(`onReady` 的 `first: false`,含后端换了地址):`list` 一次,每一格接上过的按自己的序号
 *    `replay({ afterSeq })` 补齐、按序交出;列表里已经 `exited` 的补报一次退出(断线期间的 `terminal.exited` 也丢了);
 *    列表里没有的不再记账(下一次写会说清楚);
 *  · **跳号**:同一条连接上不该跳,跳了就是掉过帧 —— 当场补一次,补回来之前到的先攒着;
 *  · 一格终端的回放一发接一发(attach 与补齐不交叠);在飞时又要补,排在后面。补回来的那一段要是有 `dropped`(掉线期间
 *    吐了超过回放环的量),在第一批前面加一个全重置 —— 与 attach 遇到 `truncated` 同一条理由(留下的那一段可能从一条转义
 *    序列的中间开始);
 *  · 没接上过的终端(刚开出来、实例还没 attach)的输出原样转交:没人收,attach 的整份回放会把它们带回来。
 *
 * ── 订阅的寿命 ───────────────────────────────────────────────────────────
 * 全局流上的三条信号与「又接上了」由「订着的人」开合:两类订阅者(`onData` / `onExit`)加在飞的 `attach`,第一个来的订上,
 * 最后一个走的退掉并把账清空(没人看就没有补齐这回事;下一个 attach 是整份回放)。所以这只类没有自己的拆卸,
 * HMR 时终端注册表销毁实例、各自退订就收干净了。
 */

/** 这一侧用到的全局流的那几口(测试换一条假的)。 */
export type NextTerminalFeed = Pick<NextStream, 'onSignal' | 'onReady' | 'ready'>

export interface NextTerminalDeps {
  readonly terminal: () => Promise<ContractClient<TerminalContract>>
  readonly stream: () => NextTerminalFeed
  readonly connected: () => Promise<unknown>
  /** 「接收方把这一发写完之后」:缺省排到下一个宏任务(实例那一侧的 `await` 续体都是微任务)。 */
  readonly afterReceiver: (run: () => void) => void
}

const DEFAULT_DEPS: NextTerminalDeps = {
  terminal: () => nextApi(terminalContract),
  stream: nextStream,
  connected: whenNextConnected,
  afterReceiver: (run) => void setTimeout(run, 0),
}

/** 一格接上过的终端在这一侧的账。 */
interface TerminalLedger {
  /** 已经交出去(或随 attach 交回去)的最大序号;-1 = 还没有。 */
  delivered: number
  /** 回放在飞(或刚落地、接收方还没写完)时到的输出;null = 直通。 */
  held: TerminalChunk[] | null
  /** 这一格的回放一发接一发。 */
  chain: Promise<void>
  /** 排着(含在飞)的回放有几发;归零时把攒着的按序放出去。 */
  queued: number
  /** 已经排了一发补齐、还没开跑(再要不重复排)。 */
  catchUpQueued: boolean
}

/** 终端的全重置(RIS)。判词见文件头「补齐」最后一条。 */
const RESET = '\x1bc'

const bySeq = (a: TerminalChunk, b: TerminalChunk) => a.seq - b.seq

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code
}

/** 一行 `Terminal` → 旧形 `TerminalInfo`(对照见文件头)。 */
export function terminalInfoOf(row: Terminal): TerminalInfo {
  return {
    id: row.terminalId,
    title: row.shell.split('/').pop() || row.shell,
    cwd: row.cwd,
    shell: row.shell,
    cols: row.cols,
    rows: row.rows,
    createdAt: row.startedAt,
    ...(row.status === 'exited' ? { exited: { code: row.exitCode } } : {}),
  }
}

export class NextTerminalPort implements TerminalPort {
  readonly #deps: NextTerminalDeps
  readonly #dataListeners = new Set<(fact: TerminalDataFact) => void>()
  readonly #exitListeners = new Set<(fact: TerminalExitFact) => void>()
  readonly #ledgers = new Map<string, TerminalLedger>()
  /** 订着流的人数(两类订阅者 + 在飞的 attach)。 */
  #holders = 0
  #unsubscribe: (() => void) | undefined

  constructor(deps: Partial<NextTerminalDeps> = {}) {
    this.#deps = { ...DEFAULT_DEPS, ...deps }
  }

  ready(): Promise<unknown> {
    return this.#deps.connected()
  }

  async create(request: TerminalCreateRequest): Promise<TerminalCreateResponse> {
    try {
      const terminal = await this.#deps.terminal()
      const row = await terminal.commands.open({
        ...(request.cwd ? { cwd: request.cwd } : {}),
        ...(request.cols ? { cols: request.cols } : {}),
        ...(request.rows ? { rows: request.rows } : {}),
      })
      return { success: true, terminal: terminalInfoOf(row) }
    } catch (error) {
      return { success: false, error: messageOf(error) }
    }
  }

  async list(): Promise<TerminalListResponse> {
    try {
      const terminal = await this.#deps.terminal()
      const { items } = await terminal.queries.list({})
      return { success: true, terminals: items.map(terminalInfoOf) }
    } catch (error) {
      return { success: false, terminals: [], error: messageOf(error) }
    }
  }

  write(terminalId: string, data: string): Promise<TerminalSimpleResponse> {
    return this.#command(async (terminal) => void (await terminal.commands.write({ terminalId, data })))
  }

  resize(terminalId: string, cols: number, rows: number): Promise<TerminalSimpleResponse> {
    return this.#command(async (terminal) => void (await terminal.commands.resize({ terminalId, cols, rows })))
  }

  async kill(terminalId: string): Promise<TerminalSimpleResponse> {
    const answer = await this.#command(async (terminal) => void (await terminal.commands.close({ terminalId })))
    this.#ledgers.delete(terminalId)
    return answer
  }

  async attach(terminalId: string): Promise<TerminalAttachResponse> {
    this.#hold()
    const ledger = this.#ledgerOf(terminalId)
    try {
      return await this.#queue(terminalId, ledger, async () => {
        await this.#deps.stream().ready()
        const terminal = await this.#deps.terminal()
        const [{ items }, replay] = await Promise.all([
          terminal.queries.list({}),
          terminal.queries.replay({ terminalId, afterSeq: 0 }),
        ])
        const row = items.find((item) => item.terminalId === terminalId)
        const chunks = this.#extend(ledger, replay.chunks, replay.lastSeq)
        if (row?.status === 'exited') this.#emitExit(terminalId, row.exitCode)
        return {
          success: true,
          ...(row ? { info: terminalInfoOf(row) } : {}),
          chunks: chunks.map((chunk) => ({ seq: chunk.seq, data: chunk.text })),
          lastSeq: ledger.delivered,
          truncated: replay.dropped !== null,
        }
      })
    } catch (error) {
      if (codeOf(error) === 'TERMINAL_NOT_FOUND' && this.#ledgers.get(terminalId) === ledger) this.#ledgers.delete(terminalId)
      return { success: false, error: messageOf(error) }
    } finally {
      this.#release()
    }
  }

  /** 新后端没有流控(U47):回执没有收件人。 */
  async ack(): Promise<TerminalSimpleResponse> {
    return { success: true }
  }

  onData(callback: (fact: TerminalDataFact) => void): () => void {
    return this.#listen(this.#dataListeners, callback)
  }

  onExit(callback: (fact: TerminalExitFact) => void): () => void {
    return this.#listen(this.#exitListeners, callback)
  }

  /* ── 往返 ──────────────────────────────────────────────────────────────── */

  async #command(run: (terminal: ContractClient<TerminalContract>) => Promise<void>): Promise<TerminalSimpleResponse> {
    try {
      await run(await this.#deps.terminal())
      return { success: true }
    } catch (error) {
      if (codeOf(error) === 'TERMINAL_EXITED') return { success: true }
      return { success: false, error: messageOf(error) }
    }
  }

  /* ── 订阅 ──────────────────────────────────────────────────────────────── */

  #listen<T>(listeners: Set<(fact: T) => void>, callback: (fact: T) => void): () => void {
    // 包一层:同一只回调订两次就是两份订阅,各退各的(与旧那一套的 `onAny` 一样)。
    const listener = (fact: T) => callback(fact)
    listeners.add(listener)
    this.#hold()
    return () => {
      if (!listeners.delete(listener)) return
      this.#release()
    }
  }

  #hold(): void {
    this.#holders += 1
    if (this.#unsubscribe) return
    const stream = this.#deps.stream()
    const offs = [
      stream.onSignal('terminal.output', (payload) => this.#onOutput(payload)),
      stream.onSignal('terminal.exited', (payload) => this.#onExited(payload)),
      stream.onSignal('terminal.closed', (payload) => this.#onClosed(payload)),
      // `first` = 这条流第一次接上:那时还没有人回放过,不用补;之后每一次都是重连。
      stream.onReady(({ first }) => {
        if (!first) void this.#catchUpAll()
      }),
    ]
    this.#unsubscribe = () => {
      for (const off of offs) off()
    }
  }

  #release(): void {
    this.#holders -= 1
    if (this.#holders > 0) return
    this.#unsubscribe?.()
    this.#unsubscribe = undefined
    this.#ledgers.clear()
  }

  #onOutput(payload: unknown): void {
    const parsed = terminalOutputSignalSchema.safeParse(payload)
    if (!parsed.success) return
    const { terminalId, seq, text } = parsed.data
    const ledger = this.#ledgers.get(terminalId)
    if (ledger) this.#take(terminalId, ledger, { seq, text })
    else this.#emitData({ terminalId, seq, data: text })
  }

  #onExited(payload: unknown): void {
    const parsed = terminalExitedSignalSchema.safeParse(payload)
    if (parsed.success) this.#emitExit(parsed.data.terminalId, parsed.data.exitCode)
  }

  #onClosed(payload: unknown): void {
    const parsed = terminalContract.signals['terminal.closed'].payload.safeParse(payload)
    if (parsed.success) this.#ledgers.delete(parsed.data.terminalId)
  }

  #emitData(fact: TerminalDataFact): void {
    for (const listener of [...this.#dataListeners]) listener(fact)
  }

  #emitExit(terminalId: string, exitCode: number | null): void {
    for (const listener of [...this.#exitListeners]) listener({ terminalId, exitCode })
  }

  /* ── 序号与补齐 ────────────────────────────────────────────────────────── */

  #ledgerOf(terminalId: string): TerminalLedger {
    let ledger = this.#ledgers.get(terminalId)
    if (!ledger) {
      ledger = { delivered: -1, held: null, chain: Promise.resolve(), queued: 0, catchUpQueued: false }
      this.#ledgers.set(terminalId, ledger)
    }
    return ledger
  }

  /** 按序号收一帧:有回放在飞就攒着;旧的丢;跳号去补(这一帧先攒着);接得上的交出去。 */
  #take(terminalId: string, ledger: TerminalLedger, chunk: TerminalChunk): void {
    if (ledger.held) {
      ledger.held.push(chunk)
      return
    }
    if (chunk.seq <= ledger.delivered) return
    if (chunk.seq > ledger.delivered + 1 && this.#ledgers.get(terminalId) === ledger) {
      // 排上补齐的那一刻起这一格就在攒(`#queue`),再走一遍这一帧就进了攒着那一支。
      this.#catchUp(terminalId, ledger)
      this.#take(terminalId, ledger, chunk)
      return
    }
    ledger.delivered = chunk.seq
    this.#emitData({ terminalId, seq: chunk.seq, data: chunk.text })
  }

  /**
   * 排一发回放:排上的那一刻起这一格的输出先攒着;最后一发落地、接收方写完之后(`afterReceiver`)把攒着的按序放出去。
   * 一格终端的回放一发接一发(`chain`)。
   */
  #queue<T>(terminalId: string, ledger: TerminalLedger, op: () => Promise<T>): Promise<T> {
    ledger.queued += 1
    ledger.held ??= []
    const run = ledger.chain.then(op)
    ledger.chain = run
      .then(
        () => undefined,
        () => undefined,
      )
      .then(() => new Promise<void>((resolve) => this.#deps.afterReceiver(resolve)))
      .then(() => {
        ledger.queued -= 1
        if (ledger.queued === 0) this.#settle(terminalId, ledger)
      })
    return run
  }

  /** 回放都落地了:攒着的按序号过一遍 `#take`(重的丢、接得上的交、又跳号就再补一次)。 */
  #settle(terminalId: string, ledger: TerminalLedger): void {
    const held = (ledger.held ?? []).sort(bySeq)
    ledger.held = null
    for (const chunk of held) this.#take(terminalId, ledger, chunk)
  }

  /**
   * 回放那一段接上攒着的帧:攒着的里头与回放重的丢、紧接着的接上;跳号的那一截留在攒着里(放出时再补)。
   * 交回要交出去的那一串,并把账上的序号推到它的末尾。
   */
  #extend(ledger: TerminalLedger, chunks: readonly TerminalChunk[], lastSeq: number): TerminalChunk[] {
    const out = [...chunks]
    let last = lastSeq
    const held = (ledger.held ?? []).sort(bySeq)
    let index = 0
    for (; index < held.length; index += 1) {
      const chunk = held[index]
      if (chunk.seq <= last) continue
      if (chunk.seq !== last + 1) break
      out.push(chunk)
      last = chunk.seq
    }
    ledger.held = held.slice(index)
    ledger.delivered = Math.max(ledger.delivered, last)
    return out
  }

  /** 按这一格账上的序号补一次(排在在飞的那一发后面;已经排着就不再排)。 */
  #catchUp(terminalId: string, ledger: TerminalLedger): void {
    if (ledger.catchUpQueued) return
    ledger.catchUpQueued = true
    this.#queue(terminalId, ledger, async () => {
      ledger.catchUpQueued = false
      const terminal = await this.#deps.terminal()
      const replay = await terminal.queries.replay({ terminalId, afterSeq: Math.max(0, ledger.delivered) })
      const chunks = this.#extend(ledger, replay.chunks, replay.lastSeq)
      chunks.forEach((chunk, index) => {
        const text = index === 0 && replay.dropped ? RESET + chunk.text : chunk.text
        this.#emitData({ terminalId, seq: chunk.seq, data: text })
      })
    }).catch((error) => {
      ledger.catchUpQueued = false
      if (codeOf(error) === 'TERMINAL_NOT_FOUND' && this.#ledgers.get(terminalId) === ledger) this.#ledgers.delete(terminalId)
      // 别的失败(多半是又断了):攒着的照样在最后按序放出,下一次接上或跳号再补。
    })
  }

  /** 流又接上了:接上过的每一格各补一次;断线期间退出的补报退出,列表里没有的不再记账。 */
  async #catchUpAll(): Promise<void> {
    if (this.#ledgers.size === 0) return
    let rows: readonly Terminal[]
    try {
      rows = (await (await this.#deps.terminal()).queries.list({})).items
    } catch {
      return
    }
    for (const [terminalId, ledger] of [...this.#ledgers]) {
      const row = rows.find((item) => item.terminalId === terminalId)
      if (!row) {
        this.#ledgers.delete(terminalId)
        continue
      }
      this.#catchUp(terminalId, ledger)
      if (row.status === 'exited') this.#emitExit(terminalId, row.exitCode)
    }
  }
}
