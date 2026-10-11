export function* sseDataLines(buffer: { text: string }, incoming: string): Generator<string> {
  buffer.text += incoming
  for (;;) {
    const boundary = buffer.text.indexOf('\n\n')
    if (boundary < 0) return
    const event = buffer.text.slice(0, boundary)
    buffer.text = buffer.text.slice(boundary + 2)
    const data = event
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
    if (data.length > 0) yield data
  }
}

export interface OpenAIToolCallDelta {
  readonly index: number
  readonly id?: string
  readonly function?: { readonly name?: string; readonly arguments?: string }
}

export interface OpenAIChatDelta {
  readonly content?: string | null
  readonly reasoning_content?: string | null
  readonly tool_calls?: readonly OpenAIToolCallDelta[]
}

export interface OpenAIChatChunk {
  readonly choices?: readonly { readonly delta?: OpenAIChatDelta; readonly finish_reason?: string | null }[]
  readonly usage?: Record<string, unknown> | null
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
