import type { FoldedSession } from '@onething/contract/session-fold'
import type { InFlight } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { LivePart } from './folded-view'


export type ChunkVerdict = 'applied' | 'stale' | 'gap' | 'ended'

const ENDED_RUNS_CAP = 256

export const liveKeyOf = (runId: string, requestIndex: number, partIndex: number): string => `${runId}:${requestIndex}:${partIndex}`

export class LiveParts {
  readonly #parts = new Map<string, LivePart>()
  readonly #endedKeys = new Map<string, Set<string>>()
  readonly #endedTools = new Map<string, Set<string>>()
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

  isEnded(part: Pick<LivePart, 'runId' | 'requestIndex' | 'partIndex' | 'kind' | 'tool'>, key = liveKeyOf(part.runId, part.requestIndex, part.partIndex)): boolean {
    if (this.#endedRuns.has(part.runId)) return true
    if (this.#endedKeys.get(part.runId)?.has(key)) return true
    return part.kind === 'tool_input' && part.tool !== undefined && this.#endedTools.get(part.runId)?.has(part.tool.id) === true
  }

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
