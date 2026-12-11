import type { FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { ToolTail } from './folded-view'


export const TOOL_TAIL_LINES = 3

export const TOOL_TAIL_BUFFER_CHARS = 8192

const ENDED_CAP = 512

export interface ToolOutputFrame {
  readonly sessionId: string
  readonly runId: string
  readonly toolCallId: string
  readonly seq: number
  readonly text: string
}

export function toolOutputOf(payload: unknown): ToolOutputFrame | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const p = payload as Record<string, unknown>
  if (typeof p.sessionId !== 'string' || typeof p.runId !== 'string' || typeof p.toolCallId !== 'string') return undefined
  if (typeof p.seq !== 'number' || typeof p.text !== 'string') return undefined
  return { sessionId: p.sessionId, runId: p.runId, toolCallId: p.toolCallId, seq: p.seq, text: p.text }
}

interface HeldTail extends ToolTail {
  readonly raw: string
}

export class ToolTails {
  readonly #tails = new Map<string, HeldTail>()
  readonly #endedCalls = new Set<string>()
  readonly #endedRuns = new Set<string>()

  get map(): ReadonlyMap<string, ToolTail> {
    return this.#tails
  }

  get size(): number {
    return this.#tails.size
  }

  push(frame: ToolOutputFrame, at: number): boolean {
    if (this.#endedCalls.has(frame.toolCallId) || this.#endedRuns.has(frame.runId)) return false
    const held = this.#tails.get(frame.toolCallId)
    if (held && frame.seq <= held.seq) return false
    const raw = trimRaw(`${held?.raw ?? ''}${frame.text}`)
    this.#tails.set(frame.toolCallId, { runId: frame.runId, seq: frame.seq, raw, outputTail: terminalTail(raw, TOOL_TAIL_LINES), at })
    return true
  }

  retire(record: SealedSessionRecord): boolean {
    if (record.type === 'toolCall/result') {
      remember(this.#endedCalls, record.data.id)
      return this.#tails.delete(record.data.id)
    }
    if (record.type === 'run/end' || record.type === 'run/rejected') return this.#endRun(record.data.runId)
    return false
  }

  pruneAgainst(fold: FoldedSession): boolean {
    if (this.#tails.size === 0) return false
    const runs = new Map(fold.messages.flatMap((m) => (m.role === 'assistant' ? [[m.id, m] as const] : [])))
    let changed = false
    for (const [callId, tail] of this.#tails) {
      const run = runs.get(tail.runId)
      if (!run) continue
      if (run.status !== 'streaming') {
        changed = this.#endRun(tail.runId) || changed
        continue
      }
      if (run.parts.some((part) => part.kind === 'tool' && part.id === callId && part.status === 'done')) {
        remember(this.#endedCalls, callId)
        changed = this.#tails.delete(callId) || changed
      }
    }
    return changed
  }

  clear(): void {
    this.#tails.clear()
    this.#endedCalls.clear()
    this.#endedRuns.clear()
  }

  #endRun(runId: string): boolean {
    remember(this.#endedRuns, runId)
    let changed = false
    for (const [callId, tail] of this.#tails) if (tail.runId === runId) changed = this.#tails.delete(callId) || changed
    return changed
  }
}

function remember(set: Set<string>, id: string): void {
  set.delete(id)
  set.add(id)
  while (set.size > ENDED_CAP) {
    const oldest = set.values().next()
    if (oldest.done) break
    set.delete(oldest.value)
  }
}

function trimRaw(raw: string): string {
  if (raw.length <= TOOL_TAIL_BUFFER_CHARS) return raw
  const cut = raw.indexOf('\n', raw.length - TOOL_TAIL_BUFFER_CHARS)
  return cut >= 0 ? raw.slice(cut + 1) : raw.slice(-TOOL_TAIL_BUFFER_CHARS)
}

// eslint-disable-next-line no-control-regex -- 认的就是 OSC 序列
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g
// eslint-disable-next-line no-control-regex -- 认的就是 CSI 序列
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g
// eslint-disable-next-line no-control-regex -- 认的就是两字节转义
const ESC_PAIR = /\u001b[@-Z\\^_]/g
// eslint-disable-next-line no-control-regex -- 认的就是剩下的控制字符(留 \t 与 \n)
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f]/g

export function terminalTail(raw: string, lines: number): string {
  const text = raw.replace(OSC, '').replace(CSI, '').replace(ESC_PAIR, '').replace(/\r\n/g, '\n')
  const rows = text.split('\n').map((row) => {
    const line = row.replace(/\r+$/, '')
    return line.slice(line.lastIndexOf('\r') + 1).replace(CONTROLS, '')
  })
  while (rows.length > 0 && rows[rows.length - 1]!.trim() === '') rows.pop()
  return rows.slice(-lines).join('\n')
}
