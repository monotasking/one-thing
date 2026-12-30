import { AbstractMessageReader, AbstractMessageWriter, type DataCallback, type Disposable, type Message, type MessageReader, type MessageWriter } from 'vscode-jsonrpc/node'
import type { MessagePipe } from './extension-sdk-peer.js'

class MemoryReader extends AbstractMessageReader implements MessageReader {
  private callback: DataCallback | null = null
  private readonly early: string[] = []

  listen(callback: DataCallback): Disposable {
    this.callback = callback
    for (const text of this.early.splice(0)) this.take(text)
    return { dispose: () => { this.callback = null } }
  }

  take(text: string): void {
    if (this.callback === null) this.early.push(text)
    else this.callback(JSON.parse(text) as Message)
  }
}

class MemoryWriter extends AbstractMessageWriter implements MessageWriter {
  constructor(private readonly far: MemoryReader) {
    super()
  }

  async write(message: Message): Promise<void> {
    this.far.take(JSON.stringify(message))
  }

  end(): void {}
}

export function memoryPipes(): readonly [MessagePipe, MessagePipe] {
  const [near, far] = [new MemoryReader(), new MemoryReader()]
  return [{ reader: near, writer: new MemoryWriter(far) }, { reader: far, writer: new MemoryWriter(near) }]
}
