import type { FoldedSession } from '@onething/contract/session-fold'
import type { InFlight } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { LivePart } from './folded-view'

/**
 * **在飞表:还没落账的那几块,按 seq 接**(S4-b 笔 4;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §3)。
 *
 * 新机器(`chat-machine-next.ts`)手里一张,键 `runId:请求:块`。它只回答三件事,不发请求、不碰 store:
 *  · **一帧 `part.chunk` 接不接得上**(`chunk`):不大于已知的丢、正好大一的接、跳号的交回 `gap` 由机器去问
 *    `inFlight`;同一块的第一帧 seq 是 1,没见过的块收到更大的 seq 也是跳号;
 *  · **一条记录落账了,哪几块不再在飞**(`retire`):`part/end` 撤那一块、`toolCall/call` 撤那只工具的参数块、
 *    `run/end` / `run/rejected` 撤整轮;
 *  · **后端那一份在飞表来了**(`adopt`):列着的块文字与 seq 换成后端的;**没列着的块原样留着**。
 *
 * ── 为什么不列就留着(§3「块结束时 inFlight 先删、part/end 后记」)───────────────────
 * 后端收尾一块是先把它从 `inFlight` 删掉、再记 `part/end`,中间那几毫秒两边都看不到它。补齐撞上这一段时,
 * 把它当「没了」撤掉,屏上那一截字会消失、再随 `part/end` 回来 —— 闪一下。所以手里已有的文字留到
 * `part/end`(工具参数是 `toolCall/call`)或这一轮收场再换。
 *
 * ── 落过账的块不许复活 ──────────────────────────────────────────────────
 * `inFlight` 的应答与流上的帧走两条连接,一块的 `part/end` 可能比一份更早读出来的应答先到。所以落过账的块记一笔
 * (`ended`),之后不论是迟到的帧还是迟到的应答都不再把它摆回在飞表 —— 不然那一块会在账本那一份旁边再画一遍。
 */

export type ChunkVerdict = 'applied' | 'stale' | 'gap' | 'ended'

/** 记着收过场的轮最多这么多条(只用来拦迟到的帧与应答;更早的轮不会再有帧来)。 */
const ENDED_RUNS_CAP = 256

export const liveKeyOf = (runId: string, requestIndex: number, partIndex: number): string => `${runId}:${requestIndex}:${partIndex}`

export class LiveParts {
  readonly #parts = new Map<string, LivePart>()
  /** 每一轮里已经落账的块(`part/end`)的键。 */
  readonly #endedKeys = new Map<string, Set<string>>()
  /** 每一轮里参数已经落账的工具(`toolCall/call`)的 id。 */
  readonly #endedTools = new Map<string, Set<string>>()
  /** 已经收场的轮(插入序 = 先后,满了从最早的丢)。 */
  readonly #endedRuns = new Set<string>()

  get size(): number {
    return this.#parts.size
  }

  values(): IterableIterator<LivePart> {
    return this.#parts.values()
  }

  get(key: string): LivePart | undefined {
    return this.#parts.get(key)
  }

  /** 这一块是不是已经落过账(或它那一轮已经收场)。`key` 是它的 `liveKeyOf`(调用方手里有就递进来,省一次拼串)。 */
  isEnded(part: Pick<LivePart, 'runId' | 'requestIndex' | 'partIndex' | 'kind' | 'tool'>, key = liveKeyOf(part.runId, part.requestIndex, part.partIndex)): boolean {
    if (this.#endedRuns.has(part.runId)) return true
    if (this.#endedKeys.get(part.runId)?.has(key)) return true
    return part.kind === 'tool_input' && part.tool !== undefined && this.#endedTools.get(part.runId)?.has(part.tool.id) === true
  }

  /** 一帧。`gap` 时什么都不改(机器把它攒着,问完 `inFlight` 再交回来)。 */
  chunk(frame: LivePart): ChunkVerdict {
    const key = liveKeyOf(frame.runId, frame.requestIndex, frame.partIndex)
    if (this.isEnded(frame, key)) return 'ended'
    const held = this.#parts.get(key)
    if (held) {
      if (frame.seq <= held.seq) return 'stale'
      if (frame.seq !== held.seq + 1) return 'gap'
      this.#parts.set(key, { ...held, text: held.text + frame.text, seq: frame.seq, ...(frame.tool ? { tool: frame.tool } : {}), ...(frame.at !== undefined ? { at: frame.at } : {}) })
      return 'applied'
    }
    if (frame.seq !== 1) return 'gap'
    this.#parts.set(key, frame)
    return 'applied'
  }

  /** 一条记录落了账:它说的那几块不再在飞。答「在飞表变了没有」。 */
  retire(record: SealedSessionRecord): boolean {
    if (record.type === 'part/end') {
      const { runId, requestIndex, partIndex } = record.data
      const key = liveKeyOf(runId, requestIndex, partIndex)
      setOf(this.#endedKeys, runId).add(key)
      return this.#parts.delete(key)
    }
    if (record.type === 'toolCall/call') {
      const { runId, id } = record.data
      setOf(this.#endedTools, runId).add(id)
      let changed = false
      for (const [key, part] of this.#parts) {
        if (part.runId === runId && part.kind === 'tool_input' && part.tool?.id === id) changed = this.#parts.delete(key) || changed
      }
      return changed
    }
    if (record.type === 'run/end' || record.type === 'run/rejected') return this.#endRun(record.data.runId)
    return false
  }

  /**
   * 后端那一份(`session.inFlight` 的应答)。列着的、没落过账的块换成后端的文字与 seq;没列着的留着(见文件头)。
   * 答这一份里列了哪些块的键(机器排空攒着的帧时据此判断「跳号还值不值得再问」)。
   */
  adopt(answer: InFlight): Set<string> {
    const listed = new Set<string>()
    if (!answer) return listed
    for (const part of answer.parts) {
      const live: LivePart = {
        runId: answer.runId,
        requestIndex: part.requestIndex,
        partIndex: part.partIndex,
        kind: part.kind,
        text: part.text,
        seq: part.seq,
        ...(part.tool ? { tool: { id: part.tool.id, name: part.tool.name } } : {}),
      }
      const key = liveKeyOf(live.runId, live.requestIndex, live.partIndex)
      if (this.isEnded(live, key)) continue
      listed.add(key)
      this.#parts.set(key, live)
    }
    return listed
  }

  /**
   * **整份 `session.get` 之后**:手里只有折账、没有那段记录,`part/end` 带的块号在折账里没有了。凭折账能确认的才撤 ——
   * 那一轮已经不在跑、工具参数已经有了那只工具、文字与思考在那次请求里有一块与手里的字逐字相同;别的照文件头那条留着。
   */
  pruneAgainst(fold: FoldedSession): boolean {
    if (this.#parts.size === 0) return false
    const runs = new Map(fold.messages.flatMap((m) => (m.role === 'assistant' ? [[m.id, m] as const] : [])))
    let changed = false
    for (const [key, part] of this.#parts) {
      const run = runs.get(part.runId)
      if (!run) continue
      if (run.status !== 'streaming') {
        changed = this.#endRun(part.runId) || changed
        continue
      }
      const settled = run.parts.some((p) => {
        if (p.requestIndex !== part.requestIndex) return false
        if (part.kind === 'tool_input') return p.kind === 'tool' && p.id === part.tool?.id
        return p.kind === part.kind && p.content === part.text
      })
      if (!settled) continue
      if (part.kind === 'tool_input' && part.tool) setOf(this.#endedTools, part.runId).add(part.tool.id)
      else setOf(this.#endedKeys, part.runId).add(key)
      changed = this.#parts.delete(key) || changed
    }
    return changed
  }

  clear(): void {
    this.#parts.clear()
    this.#endedKeys.clear()
    this.#endedTools.clear()
    this.#endedRuns.clear()
  }

  #endRun(runId: string): boolean {
    let changed = false
    for (const [key, part] of this.#parts) if (part.runId === runId) changed = this.#parts.delete(key) || changed
    this.#endedKeys.delete(runId)
    this.#endedTools.delete(runId)
    this.#endedRuns.delete(runId)
    this.#endedRuns.add(runId)
    while (this.#endedRuns.size > ENDED_RUNS_CAP) {
      const oldest = this.#endedRuns.values().next()
      if (oldest.done) break
      this.#endedRuns.delete(oldest.value)
    }
    return changed
  }
}

function setOf(map: Map<string, Set<string>>, runId: string): Set<string> {
  let set = map.get(runId)
  if (!set) {
    set = new Set()
    map.set(runId, set)
  }
  return set
}
