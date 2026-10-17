export interface OpenAIToolCallDelta {
  readonly index: number
  readonly id?: string
  readonly function?: { readonly name?: string; readonly arguments?: string }
}

export class ToolCallAssembler {
  private readonly calls = new Map<number, { id: string; name: string; args: string }>()

  push(deltas: readonly OpenAIToolCallDelta[]): void {
    for (const delta of deltas) {
      const current = this.calls.get(delta.index) ?? { id: '', name: '', args: '' }
      this.calls.set(delta.index, {
        id: delta.id ?? current.id,
        name: current.name + (delta.function?.name ?? ''),
        args: current.args + (delta.function?.arguments ?? ''),
      })
    }
  }

  finish(): Array<{ id: string; name: string; args: unknown }> {
    return [...this.calls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => ({ id: call.id, name: call.name, args: parseArgs(call.args) }))
  }

  get size(): number {
    return this.calls.size
  }
}

function parseArgs(text: string): unknown {
  if (text.trim() === '') return {}
  try {
    return JSON.parse(text)
  } catch {
    return { _raw: text }
  }
}
