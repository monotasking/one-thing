import type { StreamDeltaStamp } from '@shared/events/index.js'


interface WaterPart {
  kind: StreamDeltaStamp['kind']
  placement?: 'top' | 'inline'
  turnIndex?: number
  chunks: string[]
  length: number
  joined?: string
  joinedChunks?: number
}

interface WaterTool {
  toolName: string
  timestamp: number
  chunks: string[]
  length: number
  joined?: string
  joinedChunks?: number
  lastDeltaAt: number
}

interface WaterToolProgress {
  message?: string
  ratio?: number
  outputTail?: string
  at: number
}

interface WaterMessage {
  parts: Map<number, WaterPart>
  tools: Map<string, WaterTool>
  progress: Map<string, WaterToolProgress>
  version: number
}

export interface WaterFeedResult {
  outcome: 'accepted' | 'echo' | 'gap'
}

export interface WaterToolView {
  id: string
  toolName: string
  timestamp: number
  argsText(): string
  lastDeltaAt: number
}

export interface WaterProgressView {
  message?: string
  ratio?: number
  outputTail?: string
  at: number
}

export interface WaterPartView {
  partIndex: number
  kind: StreamDeltaStamp['kind']
  placement?: 'top' | 'inline'
  turnIndex?: number
  length: number
  text(): string
}

export class StreamWater {
  private readonly messages = new Map<string, WaterMessage>()
  private gaps = 0
  private divergences = 0

  feed(stamp: StreamDeltaStamp, text: string, placement?: 'top' | 'inline'): WaterFeedResult {
    if (!text) return { outcome: 'echo' }
    const message = this.forMessage(stamp.messageId)
    const key = partKey(stamp.partIndex, stamp.gen)
    const part = message.parts.get(key)

    if (!part) {
      if (stamp.charOffset !== 0) {
        this.gaps += 1
        return { outcome: 'gap' }
      }
      message.parts.set(key, {
        kind: stamp.kind,
        ...(placement ? { placement } : {}),
        ...(stamp.turnIndex !== undefined ? { turnIndex: stamp.turnIndex } : {}),
        chunks: [text],
        length: text.length,
      })
      message.version += 1
      return { outcome: 'accepted' }
    }

    if (stamp.charOffset < part.length) return { outcome: 'echo' }
    if (stamp.charOffset > part.length) {
      this.gaps += 1
      return { outcome: 'gap' }
    }

    part.chunks.push(text)
    part.length += text.length
    if (placement && !part.placement) part.placement = placement
    message.version += 1
    return { outcome: 'accepted' }
  }

  parts(messageId: string): WaterPartView[] {
    const message = this.messages.get(messageId)
    if (!message) return []
    const out: WaterPartView[] = []
    for (const [key, part] of message.parts) {
      out.push({
        partIndex: partIndexOf(key),
        kind: part.kind,
        ...(part.placement ? { placement: part.placement } : {}),
        ...(part.turnIndex !== undefined ? { turnIndex: part.turnIndex } : {}),
        length: part.length,
        text: () => joinPart(part),
      })
    }
    return out.sort((a, b) => a.partIndex - b.partIndex)
  }

  openTool(messageId: string, toolCallId: string, toolName: string, timestamp: number): void {
    if (!messageId || !toolCallId) return
    const message = this.forMessage(messageId)
    if (message.tools.has(toolCallId)) return
    message.tools.set(toolCallId, {
      toolName,
      timestamp,
      chunks: [],
      length: 0,
      lastDeltaAt: Date.now(),
    })
    message.version += 1
  }

  feedToolArgs(messageId: string, toolCallId: string, charOffset: number, text: string): WaterFeedResult {
    const tool = this.messages.get(messageId)?.tools.get(toolCallId)
    if (!tool || !text) return { outcome: 'echo' }
    if (charOffset < tool.length) return { outcome: 'echo' }
    if (charOffset > tool.length) {
      this.gaps += 1
      return { outcome: 'gap' }
    }
    tool.chunks.push(text)
    tool.length += text.length
    tool.lastDeltaAt = Date.now()
    this.forMessage(messageId).version += 1
    return { outcome: 'accepted' }
  }

  feedToolProgress(
    messageId: string,
    toolCallId: string,
    progress: { message?: string; ratio?: number; outputTail?: string },
  ): void {
    if (!messageId || !toolCallId) return
    const message = this.forMessage(messageId)
    message.progress.set(toolCallId, { ...progress, at: Date.now() })
    const tool = message.tools.get(toolCallId)
    if (tool) tool.lastDeltaAt = Date.now()
    message.version += 1
  }

  progress(messageId: string): ReadonlyMap<string, WaterProgressView> {
    return this.messages.get(messageId)?.progress ?? EMPTY_PROGRESS
  }

  tools(messageId: string): WaterToolView[] {
    const message = this.messages.get(messageId)
    if (!message) return []
    const out: WaterToolView[] = []
    for (const [id, tool] of message.tools) {
      out.push({
        id,
        toolName: tool.toolName,
        timestamp: tool.timestamp,
        argsText: () => joinTool(tool),
        lastDeltaAt: tool.lastDeltaAt,
      })
    }
    return out
  }

  settleTools(messageId: string, ledgerIds: ReadonlySet<string>): void {
    const message = this.messages.get(messageId)
    if (!message) return
    for (const id of message.tools.keys()) {
      if (ledgerIds.has(id)) message.tools.delete(id)
    }
    this.dropIfEmpty(messageId, message)
  }

  version(messageId: string): number {
    return this.messages.get(messageId)?.version ?? 0
  }

  settle(
    messageId: string,
    drawableByPart: ReadonlyMap<number, number>,
    ledgerTextOf?: (partIndex: number) => string | undefined,
  ): { diverged: number } {
    const message = this.messages.get(messageId)
    if (!message) return { diverged: 0 }
    let diverged = 0
    for (const [key, part] of message.parts) {
      const partIndex = partIndexOf(key)
      if (ledgerTextOf) {
        const ledgerText = ledgerTextOf(partIndex)
        if (ledgerText !== undefined) {
          const waterText = joinPart(part)
          const ok = ledgerText.length >= waterText.length
            ? ledgerText.startsWith(waterText)
            : waterText.startsWith(ledgerText)
          if (!ok) {
            this.divergences += 1
            diverged += 1
            message.parts.delete(key)
            continue
          }
        }
      }
      const drawable = drawableByPart.get(partIndex)
      if (drawable !== undefined && drawable >= part.length) message.parts.delete(key)
    }
    this.dropIfEmpty(messageId, message)
    return { diverged }
  }

  discardParts(partIndexes: ReadonlySet<number>): void {
    for (const [messageId, message] of this.messages) {
      for (const key of [...message.parts.keys()]) {
        if (partIndexes.has(partIndexOf(key))) message.parts.delete(key)
      }
      this.dropIfEmpty(messageId, message)
    }
  }

  clearMessage(messageId: string): void {
    this.messages.delete(messageId)
  }

  clear(): void {
    this.messages.clear()
  }

  get gapCount(): number {
    return this.gaps
  }

  get divergenceCount(): number {
    return this.divergences
  }

  private forMessage(messageId: string): WaterMessage {
    const found = this.messages.get(messageId)
    if (found) return found
    const created: WaterMessage = {
      parts: new Map(),
      tools: new Map(),
      progress: new Map(),
      version: 0,
    }
    this.messages.set(messageId, created)
    return created
  }

  private dropIfEmpty(messageId: string, message: WaterMessage): void {
    if (message.parts.size === 0 && message.tools.size === 0 && message.progress.size === 0) {
      this.messages.delete(messageId)
    }
  }
}

const EMPTY_PROGRESS: ReadonlyMap<string, WaterProgressView> = new Map()

const GEN_SHIFT = 1_048_576
const partKey = (partIndex: number, gen: number): number => gen * GEN_SHIFT + partIndex
const partIndexOf = (key: number): number => key % GEN_SHIFT

function joinTool(tool: WaterTool): string {
  if (tool.joined !== undefined && tool.joinedChunks === tool.chunks.length) return tool.joined
  const joined = tool.chunks.join('')
  tool.joined = joined
  tool.joinedChunks = tool.chunks.length
  return joined
}

function joinPart(part: WaterPart): string {
  if (part.joined !== undefined && part.joinedChunks === part.chunks.length) return part.joined
  const joined = part.chunks.join('')
  part.joined = joined
  part.joinedChunks = part.chunks.length
  return joined
}
