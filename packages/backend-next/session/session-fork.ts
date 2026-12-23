import { promises as fs } from 'node:fs'
import path from 'node:path'
import { numberedTimeline, onBranchChain } from '@onething/contract/session-branch'
import { foldAll, type FoldedAssistantMessage, type FoldedSession } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type NoticeKind, type SealedSessionRecord } from '@onething/contract/session-records'
import { isRef } from '@onething/contract/shapes'
import type { Storage } from '@onething/backend-next/storage'
import type { ToolOutputs } from '@onething/backend-next/toolkit'
import { SESSION_FILES_DIR } from './session-attachments.js'

export interface ForkPoint {
  readonly sessionId: string
  readonly runId: string
  readonly callId: string
}

export interface ForkDestination {
  file(file: string): Promise<string>
  output(file: string): Promise<string>
  blob(hash: string): Promise<void>
}

const NOTICES_IN_MEMORY: ReadonlySet<NoticeKind> = new Set(['reply', 'file'])

export function recordsBeforeCall(records: readonly SealedSessionRecord[], point: ForkPoint): SealedSessionRecord[] {
  const fold = foldAll(point.sessionId, records)
  const run = fold.messages.find((message): message is FoldedAssistantMessage => message.role === 'assistant' && message.id === point.runId)
  const call = run?.parts.find((part) => part.kind === 'tool' && part.id === point.callId)
  if (run === undefined || call === undefined) throw new Error(`会话 ${point.sessionId} 里没有这次调用:${point.runId}/${point.callId}`)
  const memory = memoryUntil(fold, run, call.requestIndex)
  const onBranch = onBranchChain(fold, run.branchId)
  const inCurrentStep = (runId: string, requestIndex: number): boolean => runId === run.id && requestIndex >= call.requestIndex
  const kept = records.flatMap((record): SealedSessionRecord[] => {
    const within = (runId: string, requestIndex: number): boolean => requestIndex <= (memory.lastRequest.get(runId) ?? -1)
    switch (record.type) {
      case 'message/user':
        if (!memory.messages.has(record.data.id)) return []
        return [{ ...record, data: { ...record.data, branchId: ROOT_BRANCH_ID, ...(memory.deleted.has(record.data.id) ? { content: '', attachments: [] } : {}) } }]
      case 'message/deleted':
        return memory.messages.has(record.data.messageId) ? [record] : []
      case 'run/start':
        return memory.messages.has(record.data.runId) ? [{ ...record, data: { ...record.data, branchId: ROOT_BRANCH_ID } }] : []
      case 'run/end':
      case 'run/rejected':
        return memory.messages.has(record.data.runId) && record.data.runId !== run.id ? [record] : []
      case 'request/recipe': {
        const { budget: _budget, ...recipe } = record.data
        return within(recipe.runId, recipe.requestIndex) ? [{ ...record, data: { ...recipe, readThrough: recipe.readThrough ?? record.seq - 1 } }] : []
      }
      case 'request/error':
        return within(record.data.runId, record.data.requestIndex) ? [record] : []
      case 'part/end':
        if (inCurrentStep(record.data.runId, record.data.requestIndex) && record.data.kind !== 'text') return []
        return within(record.data.runId, record.data.requestIndex) && !memory.deleted.has(record.data.runId) ? [record] : []
      case 'toolCall/call':
      case 'toolCall/result': {
        const requestIndex = memory.requestOfCall.get(callKey(record.data.runId, record.data.id))
        if (requestIndex === undefined || memory.deleted.has(record.data.runId)) return []
        return within(record.data.runId, requestIndex) && !inCurrentStep(record.data.runId, requestIndex) ? [record] : []
      }
      case 'session/compacted':
        return memory.messages.has(record.data.throughMessageId) ? [record] : []
      case 'notice/posted':
        return NOTICES_IN_MEMORY.has(record.data.kind) && onBranch({ branchId: record.data.branchId, seq: record.seq }) ? [{ ...record, data: { ...record.data, branchId: ROOT_BRANCH_ID } }] : []
      case 'handle/opened':
        return [record]
      default:
        return []
    }
  })
  const time = records.at(-1)?.time ?? 0
  return [...kept, { type: 'run/end', data: { runId: run.id, outcome: 'completed' }, seq: Number.MAX_SAFE_INTEGER, time }]
}

interface Memory {
  readonly messages: ReadonlySet<string>
  readonly deleted: ReadonlySet<string>
  readonly lastRequest: ReadonlyMap<string, number>
  readonly requestOfCall: ReadonlyMap<string, number>
}

function memoryUntil(fold: FoldedSession, run: FoldedAssistantMessage, requestIndex: number): Memory {
  const timeline = numberedTimeline(fold, run.branchId)
  const last = timeline.findIndex(({ entry }) => entry.kind === 'step' && entry.message.id === run.id && entry.requestIndex === requestIndex)
  const seen = timeline.slice(0, last + 1)
  const lastRequest = new Map<string, number>()
  const requestOfCall = new Map<string, number>()
  for (const { entry } of seen) {
    if (entry.kind !== 'step') continue
    lastRequest.set(entry.message.id, Math.max(lastRequest.get(entry.message.id) ?? 0, entry.requestIndex ?? 0))
    for (const part of entry.parts) if (part.kind === 'tool') requestOfCall.set(callKey(entry.message.id, part.id), part.requestIndex)
  }
  return {
    messages: new Set(seen.map(({ entry }) => entry.message.id)),
    deleted: new Set(seen.flatMap(({ entry, deleted }) => (deleted ? [entry.message.id] : []))),
    lastRequest,
    requestOfCall,
  }
}

function callKey(runId: string, callId: string): string {
  return `${runId}\u0000${callId}`
}

export function renumbered(records: readonly SealedSessionRecord[], lastSeq: number): SealedSessionRecord[] {
  const before = records.map((record) => record.seq)
  return records.map((record, index) => {
    const seq = lastSeq + index + 1
    if (record.type !== 'request/recipe') return { ...record, seq }
    const readThrough = lastSeq + before.filter((old) => old <= (record.data.readThrough ?? 0)).length
    return { ...record, seq, data: { ...record.data, readThrough } }
  })
}

export async function movedTo(destination: ForkDestination, records: readonly SealedSessionRecord[]): Promise<SealedSessionRecord[]> {
  for (const hash of new Set(records.flatMap((record) => hashesIn(record.data)))) await destination.blob(hash)
  return Promise.all(records.map(async (record): Promise<SealedSessionRecord> => {
    if (record.type === 'message/user') {
      return { ...record, data: { ...record.data, attachments: await Promise.all(record.data.attachments.map(async (attachment) => ({ ...attachment, path: await destination.file(attachment.path) }))) } }
    }
    if (record.type === 'handle/opened' && record.data.file !== null) {
      const file = await destination.output(record.data.file)
      const { source } = record.data
      return { ...record, data: { ...record.data, file, source: source.ref === record.data.file ? { ...source, ref: file } : source } }
    }
    return record
  }))
}

function hashesIn(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return []
  if (isRef(value)) return [value.hash]
  return (Array.isArray(value) ? value : Object.values(value)).flatMap(hashesIn)
}

export interface ForkFiles {
  readonly storage: Storage
  readonly outputs: Pick<ToolOutputs, 'dirOf' | 'give'>
}

export function forkDestination({ storage, outputs }: ForkFiles, fromId: string, toId: string): ForkDestination {
  const blobs = storage.blobs(storage.pathOf('sessions', toId, 'blobs'))
  const source = storage.blobs(storage.pathOf('sessions', fromId, 'blobs'))
  const filesDir = storage.pathOf('sessions', fromId, SESSION_FILES_DIR)
  return {
    blob: (hash) => blobs.linkFrom(source, hash),
    file: async (file) => {
      if (path.dirname(file) !== filesDir) return file
      const target = storage.pathOf('sessions', toId, SESSION_FILES_DIR, path.basename(file))
      await fs.mkdir(path.dirname(target), { recursive: true })
      return linkedOr(file, target, () => fs.link(file, target))
    },
    output: async (file) => {
      if (path.dirname(file) !== outputs.dirOf(fromId)) return file
      const name = path.basename(file)
      const target = path.join(outputs.dirOf(toId), name)
      return linkedOr(file, target, () => outputs.give(file, toId, name))
    },
  }
}

async function linkedOr(file: string, target: string, link: () => Promise<unknown>): Promise<string> {
  try {
    await link()
    return target
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'EEXIST') return target
    if (code === 'ENOENT') return file
    throw err
  }
}
