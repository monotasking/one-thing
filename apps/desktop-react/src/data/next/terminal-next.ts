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


export type NextTerminalFeed = Pick<NextStream, 'onSignal' | 'onReady' | 'ready'>

export interface NextTerminalDeps {
  readonly terminal: () => Promise<ContractClient<TerminalContract>>
  readonly stream: () => NextTerminalFeed
  readonly connected: () => Promise<unknown>
  readonly afterReceiver: (run: () => void) => void
}

const DEFAULT_DEPS: NextTerminalDeps = {
  terminal: () => nextApi(terminalContract),
  stream: nextStream,
  connected: whenNextConnected,
  afterReceiver: (run) => void setTimeout(run, 0),
}

interface TerminalLedger {
  delivered: number
  held: TerminalChunk[] | null
  chain: Promise<void>
  queued: number
  catchUpQueued: boolean
}

const RESET = '\x1bc'

const bySeq = (a: TerminalChunk, b: TerminalChunk) => a.seq - b.seq

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function codeOf(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code
}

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

  async ack(): Promise<TerminalSimpleResponse> {
    return { success: true }
  }

  onData(callback: (fact: TerminalDataFact) => void): () => void {
    return this.#listen(this.#dataListeners, callback)
  }

  onExit(callback: (fact: TerminalExitFact) => void): () => void {
    return this.#listen(this.#exitListeners, callback)
  }


  async #command(run: (terminal: ContractClient<TerminalContract>) => Promise<void>): Promise<TerminalSimpleResponse> {
    try {
      await run(await this.#deps.terminal())
      return { success: true }
    } catch (error) {
      if (codeOf(error) === 'TERMINAL_EXITED') return { success: true }
      return { success: false, error: messageOf(error) }
    }
  }


  #listen<T>(listeners: Set<(fact: T) => void>, callback: (fact: T) => void): () => void {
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


  #ledgerOf(terminalId: string): TerminalLedger {
    let ledger = this.#ledgers.get(terminalId)
    if (!ledger) {
      ledger = { delivered: -1, held: null, chain: Promise.resolve(), queued: 0, catchUpQueued: false }
      this.#ledgers.set(terminalId, ledger)
    }
    return ledger
  }

  #take(terminalId: string, ledger: TerminalLedger, chunk: TerminalChunk): void {
    if (ledger.held) {
      ledger.held.push(chunk)
      return
    }
    if (chunk.seq <= ledger.delivered) return
    if (chunk.seq > ledger.delivered + 1 && this.#ledgers.get(terminalId) === ledger) {
      this.#catchUp(terminalId, ledger)
      this.#take(terminalId, ledger, chunk)
      return
    }
    ledger.delivered = chunk.seq
    this.#emitData({ terminalId, seq: chunk.seq, data: chunk.text })
  }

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

  #settle(terminalId: string, ledger: TerminalLedger): void {
    const held = (ledger.held ?? []).sort(bySeq)
    ledger.held = null
    for (const chunk of held) this.#take(terminalId, ledger, chunk)
  }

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
    })
  }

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
