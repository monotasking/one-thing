import { joinLines, splitLines, type LineEdit } from '@shared/text/line-edit'


export interface SubmitResult {
  readonly conflict: boolean
  readonly revision?: string
}

export interface DocumentChannel {
  submit(edits: readonly LineEdit[], baseRevision: string): Promise<SubmitResult>
  requestReload(): void
}

export type DocumentChangeKind = 'local' | 'server' | 'view'

export interface DocumentChange {
  readonly kind: DocumentChangeKind
  readonly previous: readonly string[]
  readonly lines: readonly string[]
}

export function diffLines(previous: readonly string[], next: readonly string[]): LineEdit | null {
  let head = 0
  while (head < previous.length && head < next.length && previous[head] === next[head]) head++
  let tail = 0
  while (
    tail < previous.length - head && tail < next.length - head
    && previous[previous.length - 1 - tail] === next[next.length - 1 - tail]
  ) tail++
  const expect = previous.slice(head, previous.length - tail)
  const lines = next.slice(head, next.length - tail)
  if (expect.length === 0 && lines.length === 0) return null
  return expect.length === 0 && head > 0
    ? { start: head, expect, lines, anchor: previous[head - 1] }
    : { start: head, expect, lines }
}

export function changedLineIndices(previous: readonly string[], next: readonly string[]): number[] {
  const pool = new Map<string, number>()
  for (const line of previous) pool.set(line, (pool.get(line) ?? 0) + 1)
  const changed: number[] = []
  next.forEach((line, index) => {
    const left = pool.get(line) ?? 0
    if (left > 0) pool.set(line, left - 1)
    else if (line.trim()) changed.push(index)
  })
  return changed
}

export const FLUSH_IDLE_MS = 400

export class EditorDocument {
  private current: string[]
  private revision: string
  private pending: LineEdit[] = []
  private inflight: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private waitingServer: { content: string; revision: string; external: boolean } | null = null
  private readonly listeners = new Set<(change: DocumentChange) => void>()
  private disposed = false
  private lostEdits = false
  readonly recentlyChanged = new Map<number, number>()

  constructor(content: string, revision: string, private readonly channel: DocumentChannel) {
    this.current = splitLines(content)
    this.revision = revision
  }

  get lines(): readonly string[] {
    return this.current
  }

  get baseRevision(): string {
    return this.revision
  }

  get hasPendingEdits(): boolean {
    return this.pending.length > 0 || this.inflight !== null
  }

  subscribe(listener: (change: DocumentChange) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  setLines(next: readonly string[]): void {
    if (this.disposed) return
    const edit = diffLines(this.current, next)
    if (!edit) return
    const previous = this.current
    this.current = next.slice()
    this.pending.push(edit)
    this.emit({ kind: 'local', previous, lines: this.current })
    this.schedule()
  }

  receive(content: string, revision: string, external: boolean): void {
    if (this.disposed) return
    if (this.hasPendingEdits) {
      this.waitingServer = { content, revision, external }
      return
    }
    if (revision === this.revision && joinLines(this.current) === content) return
    const previous = this.current
    this.current = splitLines(content)
    this.revision = revision
    if (external) {
      const at = Date.now()
      for (const index of changedLineIndices(previous, this.current)) this.recentlyChanged.set(index, at)
    }
    this.emit({ kind: 'server', previous, lines: this.current })
  }

  flash(lines: readonly number[]): void {
    if (this.disposed || lines.length === 0) return
    const at = Date.now()
    for (const index of lines) this.recentlyChanged.set(index, at)
    this.emit({ kind: 'view', previous: this.current, lines: this.current })
  }

  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    if (this.inflight) return this.inflight.then(() => (this.pending.length ? this.flush() : undefined))
    if (this.pending.length === 0) return Promise.resolve()
    const batch = this.pending
    this.pending = []
    this.inflight = this.channel.submit(batch, this.revision)
      .then(result => {
        if (result.conflict) {
          this.pending = []
          this.lostEdits = true
          this.channel.requestReload()
        } else if (result.revision) {
          this.revision = result.revision
          this.waitingServer = null
        }
      })
      .catch(() => {
        this.pending = [...batch, ...this.pending]
        this.channel.requestReload()
      })
      .finally(() => {
        this.inflight = null
        if (this.pending.length) this.schedule()
        else if (this.waitingServer) {
          const next = this.waitingServer
          this.waitingServer = null
          this.receive(next.content, next.revision, next.external)
        }
      })
    return this.inflight
  }

  takeLostEdits(): boolean {
    const lost = this.lostEdits
    this.lostEdits = false
    return lost
  }

  dispose(): Promise<void> {
    const done = this.flush()
    this.disposed = true
    this.listeners.clear()
    return done
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = null; void this.flush() }, FLUSH_IDLE_MS)
  }

  private emit(change: DocumentChange): void {
    for (const listener of this.listeners) listener(change)
  }
}
