
export interface CaretMemo {
  readonly start: number
  readonly anchor: number
  readonly focus: number
}

export interface HistoryEntry {
  readonly lines: readonly string[]
  readonly caret: CaretMemo | null
}

export type EditKind = 'type' | 'struct'

export const TYPING_MERGE_MS = 600

export class DocHistory {
  private readonly undoStack: HistoryEntry[] = []
  private readonly redoStack: HistoryEntry[] = []
  private lastTypedAt = 0
  private lastTypedUnit: number | null = null

  constructor(private readonly now: () => number = () => Date.now(), private readonly limit = 200) {}

  record(kind: EditKind, before: HistoryEntry): void {
    const at = this.now()
    const unit = before.caret?.start ?? null
    if (kind === 'type' && at - this.lastTypedAt < TYPING_MERGE_MS && unit === this.lastTypedUnit) {
      this.lastTypedAt = at
      return
    }
    this.undoStack.push(before)
    if (this.undoStack.length > this.limit) this.undoStack.shift()
    this.redoStack.length = 0
    this.lastTypedAt = kind === 'type' ? at : 0
    this.lastTypedUnit = kind === 'type' ? unit : null
  }

  undo(current: HistoryEntry): HistoryEntry | null {
    return this.move(this.undoStack, this.redoStack, current)
  }

  redo(current: HistoryEntry): HistoryEntry | null {
    return this.move(this.redoStack, this.undoStack, current)
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0
  }

  clear(): void {
    this.undoStack.length = 0
    this.redoStack.length = 0
    this.lastTypedAt = 0
    this.lastTypedUnit = null
  }

  private move(from: HistoryEntry[], to: HistoryEntry[], current: HistoryEntry): HistoryEntry | null {
    const entry = from.pop()
    if (!entry) return null
    to.push(current)
    this.lastTypedAt = 0
    this.lastTypedUnit = null
    return entry
  }
}
