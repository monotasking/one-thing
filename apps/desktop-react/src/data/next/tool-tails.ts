import type { FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { ToolTail } from './folded-view'

/**
 * **在跑的工具调用此刻的输出尾巴**(S4-b 笔 6a;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 6)。
 *
 * 新后端在工具跑着时经 `tool.output` 信号推原始输出(bash 是终端里的原样字节:带颜色、光标控制、`\r\n`),
 * 约 16ms 一批、按调用从 1 数 seq,**不落账、掉线期间的不补**(契约 `recover: null`)。卡上只要最后几行
 * (`progress.outputTail`,旧档 bash 的 `PROGRESS_TAIL_LINES` 同值 3 行),所以这只类只做三件事,不发请求、不碰 store:
 *  · **一批接不接**(`push`):不大于已知 seq 的丢;跳号的照接(补不回来,尾巴本来就只要最近的);这次调用已经
 *    落账、或它那一轮已经收场的不再收;
 *  · **一条记录落账了,哪几条尾巴撤掉**(`retire`):`toolCall/result` 撤那一次,`run/end` / `run/rejected` 撤整轮;
 *  · **整份 `session.get` 之后**(`pruneAgainst`):折账里已经有结果、或那一轮已经不在跑的撤掉。
 *
 * 每次调用只攒最近 `TOOL_TAIL_BUFFER_CHARS` 个原样字符(从整行处切),每收一批把这一段整段清洗一遍再取尾巴 ——
 * 一条转义序列被切在两批之间时,下一批到了自己就对了,不用记半截状态。
 */

/** 卡上留几行(与旧档 bash 的 `PROGRESS_TAIL_LINES` 同值)。 */
export const TOOL_TAIL_LINES = 3

/** 每次调用最多攒这么多个原样字符(清洗之前),超了从前面整行丢。 */
export const TOOL_TAIL_BUFFER_CHARS = 8192

/** 记着落过账的调用 / 收过场的轮最多这么多条(只用来拦迟到的批;更早的不会再有批来)。 */
const ENDED_CAP = 512

export interface ToolOutputFrame {
  readonly sessionId: string
  readonly runId: string
  readonly toolCallId: string
  readonly seq: number
  readonly text: string
}

/** `tool.output` 的载荷(契约 `toolOutputSignalSchema` 的形);形不对就交回 undefined。 */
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

  /** 此刻的尾巴表(按 `toolCallId`)。交出去的就是这张表本身:读的人按 seq 判变没变。 */
  get map(): ReadonlyMap<string, ToolTail> {
    return this.#tails
  }

  get size(): number {
    return this.#tails.size
  }

  /** 一批。答「尾巴表变了没有」。`at` 是本机收到它的时刻。 */
  push(frame: ToolOutputFrame, at: number): boolean {
    if (this.#endedCalls.has(frame.toolCallId) || this.#endedRuns.has(frame.runId)) return false
    const held = this.#tails.get(frame.toolCallId)
    if (held && frame.seq <= held.seq) return false
    const raw = trimRaw(`${held?.raw ?? ''}${frame.text}`)
    this.#tails.set(frame.toolCallId, { runId: frame.runId, seq: frame.seq, raw, outputTail: terminalTail(raw, TOOL_TAIL_LINES), at })
    return true
  }

  /** 一条记录落了账:它说的那几条尾巴撤掉。答「尾巴表变了没有」。 */
  retire(record: SealedSessionRecord): boolean {
    if (record.type === 'toolCall/result') {
      remember(this.#endedCalls, record.data.id)
      return this.#tails.delete(record.data.id)
    }
    if (record.type === 'run/end' || record.type === 'run/rejected') return this.#endRun(record.data.runId)
    return false
  }

  /** 整份 `get` 之后:折账里已经有结果的、那一轮已经不在跑的撤掉。 */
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

/**
 * 终端原样输出 → 给人看的最后几行:去掉 OSC / CSI / 两字节转义与别的控制字符,`\r\n` 当换行,一行里单独的
 * `\r`(进度条那种回到行首重写)只留最后一次写的;末尾的空行不算一行。
 */
export function terminalTail(raw: string, lines: number): string {
  const text = raw.replace(OSC, '').replace(CSI, '').replace(ESC_PAIR, '').replace(/\r\n/g, '\n')
  const rows = text.split('\n').map((row) => {
    const line = row.replace(/\r+$/, '')
    return line.slice(line.lastIndexOf('\r') + 1).replace(CONTROLS, '')
  })
  while (rows.length > 0 && rows[rows.length - 1]!.trim() === '') rows.pop()
  return rows.slice(-lines).join('\n')
}
