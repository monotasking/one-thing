import { MODEL_COMPARE_RECORD, type ModelCompareEnded, type ModelCompareForked, type ModelCompareStarted } from '@onething/contract/model-compare'
import type { FoldedAssistantMessage, FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { ProjectedCompare, ProjectedCompareEntry, ProjectedCompareRun } from '../chat-view-types'
import type { ExtMessageView } from './ext-views'

/**
 * **「换几个模型对比」的对比卡**(扩展 `model-compare` 记在会话账本里的三条:`started { jobId, fromMessageId, models }`、
 * `forked { jobId, branchIds }`(与 models 同序)、`ended { jobId, status, verdict }`;契约 `packages/contract/model-compare.ts`)。
 *
 * 挂在分叉点之后那一句上(键 = `fromMessageId`,会话开头是 null):原来那条与每家那条分支在那一处都是同一句,所以切到哪一家
 * 都看得到同一张卡。每家此刻怎样读折账里那条分支上的那一轮(手里没有那一轮 —— 部分折账里别的分支的历史不在 —— 时
 * 按收场的结局说;还没收场就是「还没看到」)。卡按结构记:那几格没变就交回上一次那个对象。
 */
const runCache = new Map<string, { key: string; run: ProjectedCompareRun }>()
const RUN_CACHE_CAP = 256

interface RunRecords {
  started?: ModelCompareStarted
  forked?: ModelCompareForked
  ended?: ModelCompareEnded
}

function latestRunOn(fold: FoldedSession, branchId: string): FoldedAssistantMessage | undefined {
  let latest: FoldedAssistantMessage | undefined
  for (const message of fold.messages) {
    if (message.role === 'assistant' && message.branchId === branchId && !message.deleted && (latest === undefined || message.seq > latest.seq)) latest = message
  }
  return latest
}

function entryStatus(fold: FoldedSession, branchId: string | undefined, ended: ModelCompareEnded | undefined): ProjectedCompareEntry['status'] {
  const run = branchId === undefined ? undefined : latestRunOn(fold, branchId)
  if (run) return run.status === 'streaming' ? 'streaming' : run.status === 'completed' ? 'completed' : 'failed'
  if (!ended) return 'pending'
  return ended.status === 'completed' ? 'completed' : 'failed'
}

function runOf(fold: FoldedSession, records: RunRecords & { started: ModelCompareStarted }): ProjectedCompareRun {
  const { started, forked, ended } = records
  const entries: ProjectedCompareEntry[] = started.models.map((model, index) => {
    const branchId = forked?.branchIds[index]
    return { providerId: model.providerId, modelId: model.modelId, ...(branchId !== undefined ? { branchId } : {}), status: entryStatus(fold, branchId, ended) }
  })
  const status = ended?.status ?? 'running'
  const verdict = ended?.verdict ?? null
  const key = `${status}|${verdict ?? ''}|${entries.map((entry) => `${entry.branchId ?? ''}:${entry.status}`).join(',')}`
  const hit = runCache.get(started.jobId)
  if (hit && hit.key === key) return hit.run
  const run: ProjectedCompareRun = { jobId: started.jobId, status, entries, verdict }
  if (!runCache.has(started.jobId) && runCache.size >= RUN_CACHE_CAP) {
    const oldest = runCache.keys().next().value
    if (oldest !== undefined) runCache.delete(oldest)
  }
  runCache.set(started.jobId, { key, run })
  return run
}

const compareCache = new Map<string, ProjectedCompare>()

export const modelCompareView: ExtMessageView = {
  ext: 'model-compare',
  field: 'compare',
  on: 'turn',
  index: (records: readonly SealedSessionRecord[], fold: FoldedSession) => {
    const byJob = new Map<string, RunRecords>()
    for (const record of records) {
      const data = record.data as { jobId?: unknown } | null
      if (!data || typeof data.jobId !== 'string') continue
      const slot = byJob.get(data.jobId) ?? {}
      if (record.type === MODEL_COMPARE_RECORD.started) slot.started = record.data as ModelCompareStarted
      else if (record.type === MODEL_COMPARE_RECORD.forked) slot.forked = record.data as ModelCompareForked
      else if (record.type === MODEL_COMPARE_RECORD.ended) slot.ended = record.data as ModelCompareEnded
      byJob.set(data.jobId, slot)
    }
    const byFork = new Map<string | null, ProjectedCompareRun[]>()
    for (const slot of byJob.values()) {
      if (!slot.started) continue
      const key = slot.started.fromMessageId
      byFork.set(key, [...(byFork.get(key) ?? []), runOf(fold, { ...slot, started: slot.started })])
    }
    const out = new Map<string | null, ProjectedCompare>()
    for (const [fork, runs] of byFork) {
      const cacheKey = `${fold.meta.id}|${fork ?? ''}`
      const hit = compareCache.get(cacheKey)
      if (hit && hit.runs.length === runs.length && hit.runs.every((run, index) => run === runs[index])) {
        out.set(fork, hit)
        continue
      }
      const compare: ProjectedCompare = { runs }
      compareCache.set(cacheKey, compare)
      out.set(fork, compare)
    }
    return out
  },
}
