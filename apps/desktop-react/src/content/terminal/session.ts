import type { TerminalPort } from '../../data/terminal-port'
import type { TerminalFindDirection, TerminalScreen } from './screen'


export const ACK_THRESHOLD_UNITS = 16 * 1024

export type TerminalState = 'attaching' | 'live' | 'detached' | 'exited' | 'dead'

export interface TerminalFindState {
  open: boolean
  query: string
  index: number
  count: number
}

const FIND_CLOSED: TerminalFindState = { open: false, query: '', index: -1, count: 0 }

export interface TerminalSnapshot {
  id: string
  state: TerminalState
  exitCode?: number | null
  title: string
  cwd?: string
  error?: string
  find: TerminalFindState
}

export interface TerminalSessionDeps {
  port: TerminalPort
  screen: TerminalScreen
}

export class TerminalSession {
  private state: TerminalState = 'attaching'
  private exitCode: number | null | undefined
  private oscTitle = ''
  private fallbackTitle: string
  private cwd: string | undefined
  private error: string | undefined
  private find: TerminalFindState = FIND_CLOSED

  private lastSeq = -1
  private generation = 0
  private unacked = 0

  private readonly offs: (() => void)[] = []
  private readonly listeners = new Set<() => void>()
  private snapshot: TerminalSnapshot
  private disposed = false

  constructor(
    readonly id: string,
    private readonly deps: TerminalSessionDeps,
    initialTitle = '',
  ) {
    this.fallbackTitle = initialTitle
    this.snapshot = this.computeSnapshot()

    const { port, screen } = deps
    screen.attachKeyGuard()
    screen.onData((data) => {
      void this.send(data)
    })
    screen.onTitleChange((title) => {
      this.oscTitle = title
      this.publish()
    })
    screen.onFindResults(({ index, count }) => {
      if (!this.find.open) return
      this.find = { ...this.find, index, count }
      this.publish()
    })
    this.offs.push(
      port.onData((fact) => {
        if (fact.terminalId !== this.id) return
        this.feed(fact.seq, fact.data)
      }),
    )
    this.offs.push(
      port.onExit((fact) => {
        if (fact.terminalId !== this.id) return
        this.exitCode = fact.exitCode
        this.state = 'exited'
        this.publish()
      }),
    )
  }


  get element(): HTMLElement {
    return this.deps.screen.element
  }

  get(): TerminalSnapshot {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }


  async attach(): Promise<void> {
    if (this.disposed) return
    this.state = 'attaching' as TerminalState
    this.error = undefined
    this.publish()
    let answer
    try {
      answer = await this.deps.port.attach(this.id)
    } catch (error) {
      this.state = 'dead'
      this.error = error instanceof Error ? error.message : String(error)
      this.publish()
      return
    }
    if (this.disposed) return
    if (!answer.success) {
      this.state = 'dead'
      this.error = answer.error
      this.publish()
      return
    }
    const { screen } = this.deps
    if (answer.info) {
      screen.resize(answer.info.cols, answer.info.rows)
      this.cwd = answer.info.cwd
      this.fallbackTitle = answer.info.title || this.fallbackTitle
    }
    if (answer.truncated) {
      screen.write('\x1bc')
    }
    for (const chunk of answer.chunks ?? []) screen.write(chunk.data)
    this.lastSeq = answer.lastSeq ?? this.lastSeq
    this.generation = answer.generation ?? this.generation
    this.unacked = 0
    if (this.state !== 'exited') this.state = 'live'
    this.publish()
  }


  private feed(seq: number, data: string): void {
    if (this.disposed) return
    if (seq <= this.lastSeq) return
    this.lastSeq = seq
    const units = data.length
    const generation = this.generation
    this.deps.screen.write(data, () => this.countAck(units, generation))
  }

  private countAck(units: number, generation: number): void {
    if (this.disposed || generation !== this.generation) return
    this.unacked += units
    if (this.unacked < ACK_THRESHOLD_UNITS) return
    const bytes = this.unacked
    this.unacked = 0
    void this.deps.port.ack(this.id, bytes, generation).catch(() => {
    })
  }


  private async send(data: string): Promise<void> {
    if (this.state === 'exited' || this.state === 'dead' || this.disposed) return
    try {
      const answer = await this.deps.port.write(this.id, data)
      if (!answer.success) this.markUnreachable(answer.error)
    } catch (error) {
      this.markUnreachable(error instanceof Error ? error.message : String(error))
    }
  }

  async input(data: string): Promise<void> {
    await this.send(data)
  }



  openFind(): void {
    if (this.disposed || this.find.open) return
    this.find = { ...this.find, open: true }
    this.publish()
  }

  closeFind(): void {
    if (this.disposed || !this.find.open) return
    this.deps.screen.clearFind()
    this.find = { ...this.find, open: false, index: -1, count: 0 }
    this.publish()
  }

  setFindQuery(query: string): void {
    if (this.disposed) return
    this.find = { ...this.find, query }
    if (!query) {
      this.deps.screen.clearFind()
      this.find = { ...this.find, index: -1, count: 0 }
      this.publish()
      return
    }
    this.runFind('next')
  }

  findNext(): void {
    this.runFind('next')
  }

  findPrevious(): void {
    this.runFind('previous')
  }

  private runFind(direction: TerminalFindDirection): void {
    if (this.disposed || !this.find.query) return
    const found = this.deps.screen.find(this.find.query, direction)
    if (!found) this.find = { ...this.find, index: -1, count: 0 }
    this.publish()
  }


  fit(): void {
    if (this.disposed || this.state === 'exited' || this.state === 'dead') return
    const size = this.deps.screen.fit()
    if (!size) return
    void this.deps.port.resize(this.id, size.cols, size.rows).catch(() => {
    })
  }


  async kill(): Promise<void> {
    try {
      await this.deps.port.kill(this.id)
    } catch {
    }
  }

  focusScreen(): void {
    if (!this.disposed) this.deps.screen.focusScreen()
  }

  refreshFace(): void {
    if (!this.disposed) this.deps.screen.refreshFace()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const off of this.offs.splice(0)) off()
    this.deps.screen.dispose()
    this.listeners.clear()
  }


  private markUnreachable(message?: string): void {
    this.error = message
    if (this.state === 'live' || this.state === 'attaching') this.state = 'detached'
    this.publish()
  }

  private computeSnapshot(): TerminalSnapshot {
    return {
      id: this.id,
      state: this.state,
      ...(this.state === 'exited' ? { exitCode: this.exitCode ?? null } : {}),
      title: titleOf(this.oscTitle, this.cwd, this.fallbackTitle),
      ...(this.cwd ? { cwd: this.cwd } : {}),
      ...(this.error ? { error: this.error } : {}),
      find: this.find,
    }
  }

  private publish(): void {
    this.snapshot = this.computeSnapshot()
    for (const listener of [...this.listeners]) listener()
  }
}

export function titleOf(osc: string, cwd: string | undefined, shell: string): string {
  if (osc.trim()) return osc.trim()
  const base = cwd ? cwd.replace(/\/+$/, '').split('/').pop() : ''
  if (base) return base
  return shell
}
