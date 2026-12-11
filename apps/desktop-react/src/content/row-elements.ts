import type { ReactElement } from 'react'


export type RowInputs = readonly unknown[]

export function sameRowInputs(a: RowInputs, b: RowInputs): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

interface RowEntry {
  inputs: RowInputs
  elements: readonly ReactElement[]
  pass: number
}

export class RowElementBook {
  private readonly entries = new Map<string, RowEntry>()
  private pass = 0
  private touched = 0

  begin(): void {
    this.pass += 1
    this.touched = 0
  }

  take(id: string, inputs: RowInputs, build: () => readonly ReactElement[]): readonly ReactElement[] {
    const held = this.entries.get(id)
    if (held) {
      if (held.pass !== this.pass) {
        held.pass = this.pass
        this.touched += 1
      }
      if (sameRowInputs(held.inputs, inputs)) return held.elements
      held.inputs = inputs
      held.elements = build()
      return held.elements
    }
    const elements = build()
    this.entries.set(id, { inputs, elements, pass: this.pass })
    this.touched += 1
    return elements
  }

  end(): void {
    if (this.touched === this.entries.size) return
    for (const [id, entry] of this.entries) {
      if (entry.pass !== this.pass) this.entries.delete(id)
    }
  }

  get size(): number {
    return this.entries.size
  }
}
