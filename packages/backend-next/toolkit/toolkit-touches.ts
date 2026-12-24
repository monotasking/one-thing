export const TOUCHES_EVERYTHING = '*'

export interface ToolTouches {
  readonly read: readonly string[]
  readonly write: readonly string[]
}

export const TOUCHES_NOTHING: ToolTouches = { read: [], write: [] }

export const READS_ANYTHING: ToolTouches = { read: [TOUCHES_EVERYTHING], write: [] }

export const WRITES_ANYTHING: ToolTouches = { read: [TOUCHES_EVERYTHING], write: [TOUCHES_EVERYTHING] }
