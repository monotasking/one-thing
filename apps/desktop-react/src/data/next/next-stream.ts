import type { Transport } from '@onething/client-next/client-next-transport'
import type { StreamFrame } from '@onething/contract/contract-define'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { onNextConnectionChange, whenNextConnected } from './next-connection'


export type NextStreamStatus = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'closed'

export type NextRecordListener = (sessionId: string, record: SealedSessionRecord) => void
export type NextSignalListener = (payload: unknown) => void
export type NextJobListener = (jobId: string, record: unknown) => void
export type NextReadyListener = (info: { readonly first: boolean }) => void

export const NEXT_STREAM_RETRY_MS: readonly number[] = [250, 500, 1000, 2000, 4000]

export interface NextStreamOptions {
  readonly transport?: () => Promise<Transport>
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
  #readyWaiters: Array<() => void> = []
  #status: NextStreamStatus = 'idle'
  #started = false
  #closed = false
  #everReady = false
  #abort: AbortController | undefined
  #wake: (() => void) | undefined
  #moved = false
  #offTransportChange: (() => void) | undefined

  constructor(options: NextStreamOptions = {}) {
    this.#transport = options.transport ?? (async () => (await whenNextConnected()).transport)
    this.#onTransportChange = options.onTransportChange ?? ((listener) => onNextConnectionChange(() => listener()))
    this.#retryMs = options.retryMs ?? NEXT_STREAM_RETRY_MS
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  onRecord(listener: NextRecordListener): () => void {
    this.#records.add(listener)
    this.#start()
    return () => void this.#records.delete(listener)
  }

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

  onJob(listener: NextJobListener): () => void {
    this.#jobs.add(listener)
    this.#start()
    return () => void this.#jobs.delete(listener)
  }

  onReady(listener: NextReadyListener): () => void {
    this.#readies.add(listener)
    this.#start()
    return () => void this.#readies.delete(listener)
  }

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

function safely(run: () => void): void {
  try {
    run()
  } catch {
  }
}

const holder: { stream?: NextStream } = {}

export function nextStream(): NextStream {
  holder.stream ??= new NextStream()
  return holder.stream
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    holder.stream?.close()
    holder.stream = undefined
  })
}
