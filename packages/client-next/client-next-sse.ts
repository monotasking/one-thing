export interface SseEvent {
  readonly event: string
  readonly data: string
  readonly id: string | null
}

export function* sseEvents(buffer: { text: string }, incoming: string): Generator<SseEvent> {
  buffer.text += incoming
  for (;;) {
    const boundary = buffer.text.indexOf('\n\n')
    if (boundary < 0) return
    const block = buffer.text.slice(0, boundary)
    buffer.text = buffer.text.slice(boundary + 2)
    let event = 'message'
    let id: string | null = null
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
      else if (line.startsWith('id:')) id = line.slice(3).trim()
    }
    if (data.length > 0) yield { event, data: data.join('\n'), id }
  }
}
