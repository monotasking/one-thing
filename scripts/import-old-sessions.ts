import { createHash } from 'node:crypto'
import { promises as fs, existsSync, readFileSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { foldSessionProjection, materializeNode } from '@shared/session/projection/chat-messages'
import { blobRefWantsBase64, resolveProjectionBlobText, type ProjectionMaterializeOptions } from '@shared/session/projection/blobs'
import { materializePartText, materializeSteps, materializeToolCalls, type AssistantNode } from '@shared/session/projection/reducer'
import type { ProjectedChatMessage, ProjectedStep, ProjectedStepUsage, ProjectedToolCall } from '@shared/session/projection/types'
import type { SessionLogEventRecord } from '@shared/session/events/types'
import { ROOT_BRANCH_ID, type SessionRecord, type Usage } from '@onething/contract/session-records'
import { foldAll, type FoldedAssistantMessage, type FoldedPart } from '@onething/contract/session-fold'
import { branchTimeline } from '@onething/contract/session-branch'
import type { Attachment, Inline, Ref } from '@onething/contract/shapes'
import { noopLogger } from '@onething/backend-next/logging'
import { SessionLedger, modelHistoryOf } from '@onething/backend-next/session'
import { Storage, parseLedgerText } from '@onething/backend-next/storage'

const HOME = os.homedir()
const OLD_ROOT = path.join(HOME, '.onething')
const PROTECTED_ROOTS = [OLD_ROOT, path.join(HOME, '.onething-next')]
const COMPACTED_CARD = 'context-compact'
const NO_RESULT_TEXT = '(旧会话里这次调用没有留下结果)'
const EMPTY_HASH = createHash('sha256').update('').digest('hex').slice(0, 16)
const PROVIDER_NAMES: Readonly<Record<string, string>> = { codex: 'chatgpt', 'grok-oauth': 'grok' }
const PROVIDER_BY_MODEL: readonly (readonly [RegExp, string])[] = [[/^deepseek/, 'deepseek'], [/^gpt/, 'chatgpt'], [/^claude/, 'claude'], [/^grok/, 'grok'], [/^gemini/, 'gemini'], [/^glm/, 'zhipu'], [/^kimi/, 'kimi'], [/^qwen/, 'qwen']]

interface OldMeta {
  readonly id: string
  readonly name?: string
  readonly kind?: string
  readonly agentId?: string
  readonly createdAt: number
  readonly workingDirectory?: string
  readonly lastProvider?: string
  readonly lastModel?: string
  readonly isPinned?: boolean
  readonly isArchived?: boolean
  readonly archivedAt?: number
}

interface OldAttachment {
  readonly fileName?: string
  readonly filePath?: string
  readonly mimeType?: string
  readonly size?: number
  readonly mediaAssetId?: string
  readonly base64Data?: unknown
}

interface Call {
  readonly id: string
  readonly name: string
  readonly args: unknown
  readonly startedAt: number
  readonly endedAt: number
  readonly result: string
  readonly ok: boolean
  readonly denied: boolean
}

interface Said {
  readonly kind: 'text' | 'reasoning'
  readonly text: string
}

interface Step {
  readonly said: Said[]
  readonly calls: Call[]
  usage?: ProjectedStepUsage
}

interface OldSession {
  readonly meta: OldMeta
  readonly messages: readonly { readonly message: ProjectedChatMessage; readonly run: AssistantNode | null }[]
  readonly view: ProjectionMaterializeOptions
  readonly issues: string[]
}

type Tally = Record<string, number>

const count = (tally: Tally, key: string, by = 1): void => { tally[key] = (tally[key] ?? 0) + by }
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

async function readOld(id: string): Promise<OldSession | null> {
  const dir = path.join(OLD_ROOT, 'sessions', id)
  const eventsFile = path.join(dir, 'events.jsonl')
  if (!existsSync(path.join(dir, 'meta.json')) || !existsSync(eventsFile)) return null
  const meta = JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8')) as OldMeta
  if (meta.kind !== undefined || meta.agentId === 'radio-dj') return null
  const events = (await fs.readFile(eventsFile, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as SessionLogEventRecord)
  const issues: string[] = []
  const view: ProjectionMaterializeOptions = {
    resolveBlob: (ref) => {
      const file = path.join(dir, 'blobs', ref.hash)
      if (!existsSync(file)) return undefined
      return readFileSync(file).toString(blobRefWantsBase64(ref) ? 'base64' : 'utf8')
    },
    onIssue: (issue) => { issues.push(`${issue.kind}:${issue.where}`) },
  }
  const state = foldSessionProjection(events)
  const messages = state.nodes.filter((node) => !node.hidden).map((node) => ({ message: materializeNode(node, view), run: node.kind === 'assistant' ? node : null }))
  const has = (role: string): boolean => messages.some(({ message }) => message.role === role)
  return has('user') && has('assistant') ? { meta, messages, view, issues } : null
}

function resultText(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((item) => resultText(item) ?? '').join('\n')
  if (!isRecord(value)) return null
  for (const key of ['text', 'output', 'content', 'error']) {
    const text = resultText(value[key])
    if (text !== null && (text !== '' || key === 'error')) return text
  }
  return typeof value.output === 'string' || typeof value.text === 'string' ? '' : JSON.stringify(value)
}

function flatSteps(steps: readonly ProjectedStep[] | undefined): ProjectedStep[] {
  return (steps ?? []).flatMap((step) => [step, ...flatSteps(step.childSteps)])
}

function callOf(call: ProjectedToolCall, step: ProjectedStep | undefined, name: string): Call {
  const candidates = [resultText(call.result), step?.result, call.error, step?.error, call.rejectionReason].filter((text): text is string => typeof text === 'string')
  const text = candidates.find((candidate) => candidate !== '') ?? candidates[0] ?? NO_RESULT_TEXT
  const startedAt = call.startTime ?? call.timestamp
  return {
    id: call.id, name, args: call.arguments ?? {}, startedAt, endedAt: call.endTime ?? startedAt, result: text,
    ok: call.status === 'completed' && !(isRecord(call.result) && (call.result.success === false || call.result.isError === true)), denied: call.rejected === true || (isRecord(call.result) && call.result.rejected === true),
  }
}

function stepsByTurn(): { readonly at: (turn: number) => Step; readonly inOrder: () => Step[] } {
  const steps = new Map<number, Step>()
  return {
    at: (turn) => {
      const known = steps.get(turn) ?? { said: [], calls: [] }
      steps.set(turn, known)
      return known
    },
    inOrder: () => [...steps].sort(([a], [b]) => a - b).map(([, step]) => step).filter((step) => step.said.length > 0 || step.calls.length > 0),
  }
}

function stepsOfRun(run: AssistantNode, message: ProjectedChatMessage, view: ProjectionMaterializeOptions): Step[] {
  const turns = stepsByTurn()
  let turn = 1
  for (const index of [...run.partOrder].sort((a, b) => a - b)) {
    const part = run.parts.get(index)
    if (part === undefined) continue
    turn = part.turnIndex ?? run.turnByRequest.get(part.requestIndex) ?? turn
    if ((part.kind === 'text' || part.kind === 'reasoning') && part.text) turns.at(turn).said.push({ kind: part.kind, text: resolveProjectionBlobText(part.text, view, 'part.text', run.messageId) })
  }
  const steps = flatSteps(materializeSteps(run, view))
  const calls = new Map([...steps.flatMap((step) => (step.toolCall === undefined ? [] : [step.toolCall])), ...materializeToolCalls(run, view)].map((call) => [call.id, call]))
  for (const id of run.toolOrder) {
    const call = calls.get(id)
    const tool = run.tools.get(id)
    if (call !== undefined && tool !== undefined) turns.at(tool.turnIndex).calls.push(callOf(call, steps.find((step) => step.toolCallId === id), tool.name))
  }
  for (const call of message.toolCalls ?? []) if (!run.tools.has(call.id)) turns.at(turn).calls.push(callOf(call, undefined, call.toolName))
  for (const [index, usage] of run.usageByTurn) turns.at(index).usage = usage
  return turns.inOrder()
}

function stepsOfImported(message: ProjectedChatMessage, tally: Tally): Step[] {
  const turns = stepsByTurn()
  const steps = flatSteps(message.steps)
  const parts = message.contentParts ?? []
  let turn = 1
  for (const part of parts) {
    turn = part.turnIndex ?? turn
    if (part.type === 'text' || part.type === 'reasoning') turns.at(turn).said.push({ kind: part.type, text: part.content })
    if (part.type === 'image') count(tally, '助手图片未转')
  }
  for (const step of steps) if (step.usage !== undefined) turns.at(step.turnIndex ?? 1).usage = step.usage
  for (const call of message.toolCalls ?? []) {
    const step = steps.find((candidate) => candidate.toolCallId === call.id)
    turns.at(step?.turnIndex ?? turn).calls.push(callOf(call, step, call.toolName ?? call.toolId))
  }
  const reasoned = parts.flatMap((part) => (part.type === 'reasoning' ? [part.content] : [])).join('')
  if (message.reasoning && !reasoned.includes(message.reasoning)) turns.at(1).said.unshift({ kind: 'reasoning', text: message.reasoning })
  const ordered = turns.inOrder()
  const written = ordered.flatMap((step) => step.said.flatMap((said) => (said.kind === 'text' ? [said.text] : []))).join('')
  if (message.content.length > written.length && message.content.startsWith(written)) ordered.push({ said: [{ kind: 'text', text: message.content.slice(written.length) }], calls: [] })
  return ordered
}

function providerOf(provider: string | undefined, model: string | undefined): string {
  if (provider !== undefined) return PROVIDER_NAMES[provider] ?? provider
  return PROVIDER_BY_MODEL.find(([pattern]) => pattern.test(model ?? ''))?.[1] ?? 'unknown'
}

function usageOf(usage: ProjectedStepUsage): Usage {
  return {
    inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
    ...(usage.cacheReadTokens === undefined ? {} : { cachedInputTokens: usage.cacheReadTokens }),
    ...(usage.cacheWriteTokens === undefined ? {} : { cacheWriteInputTokens: usage.cacheWriteTokens }),
    ...(usage.reasoningTokens === undefined ? {} : { reasoningTokens: usage.reasoningTokens }),
  }
}

function mediaFiles(): ReadonlyMap<string, string> {
  const file = path.join(OLD_ROOT, 'media', 'index.json')
  if (!existsSync(file)) return new Map()
  const { assets } = JSON.parse(readFileSync(file, 'utf8')) as { readonly assets: unknown }
  const rows = (Array.isArray(assets) ? assets : Object.values(assets as object)) as Record<string, unknown>[]
  return new Map(rows.flatMap((row) => {
    const found = ['filePath', 'path', 'storagePath', 'relativePath'].map((key) => row[key]).find((value): value is string => typeof value === 'string')
    return found === undefined ? [] : [[String(row.id), path.isAbsolute(found) ? found : path.join(OLD_ROOT, 'media', found)] as const]
  }))
}

async function attachmentOf(old: OldAttachment, media: ReadonlyMap<string, string>, dirs: { readonly write: string; readonly recorded: string }, tally: Tally): Promise<Attachment> {
  const name = path.basename(old.fileName ?? old.filePath ?? 'attachment')
  const mime = old.mimeType ?? 'application/octet-stream'
  const read = (file: string | undefined): Promise<Buffer | null> => (file === undefined ? Promise.resolve(null) : fs.readFile(file).catch(() => null))
  const original = await read(old.filePath)
  if (original !== null && old.filePath !== undefined && !old.filePath.startsWith(`${OLD_ROOT}/`)) {
    count(tally, '附件:引用原文件')
    return { path: old.filePath, name, mime, bytes: original.length, sha256: sha256(original) }
  }
  const kept = original ?? await read(media.get(old.mediaAssetId ?? ''))
  const bytes = kept !== null ? kept : typeof old.base64Data === 'string' ? Buffer.from(old.base64Data.replace(/^data:[^,]*,/, ''), 'base64') : null
  if (bytes === null) {
    count(tally, '附件:内容找不到')
    return { path: old.filePath ?? path.join(dirs.recorded, name), name, mime, bytes: old.size ?? 0, sha256: '' }
  }
  const stored = `${sha256(bytes).slice(0, 12)}-${name}`
  await fs.mkdir(dirs.write, { recursive: true })
  await fs.writeFile(path.join(dirs.write, stored), bytes)
  count(tally, '附件:复制进会话')
  return { path: path.join(dirs.recorded, stored), name, mime, bytes: bytes.length, sha256: sha256(bytes) }
}

function compactionOf(message: ProjectedChatMessage): { readonly summary: string; readonly throughMessageId: string } | null {
  if (message.role !== 'system') return null
  try {
    const card = JSON.parse(message.content) as Record<string, unknown>
    if (card.type !== COMPACTED_CARD || card.status !== 'completed' || typeof card.summary !== 'string' || typeof card.compactedThroughMessageId !== 'string') return null
    return { summary: card.summary, throughMessageId: card.compactedThroughMessageId }
  } catch {
    return null
  }
}

function sayableName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'unknown'
}

async function convert(id: string, old: OldSession, out: string, recordedRoot: string, catalog: ReadonlySet<string>, media: ReadonlyMap<string, string>, tally: Tally): Promise<void> {
  const { meta } = old
  let clock = meta.createdAt
  const storage = new Storage({ root: out, log: noopLogger, now: () => clock })
  const ledger = await SessionLedger.open(storage, id)
  const put = async (time: number, record: SessionRecord): Promise<void> => {
    clock = time
    await ledger.append(record, { durable: false })
  }
  const workdir = meta.workingDirectory && existsSync(meta.workingDirectory) ? meta.workingDirectory : undefined
  const last = { providerId: providerOf(meta.lastProvider, meta.lastModel), modelId: meta.lastModel ?? '' }
  const usable = catalog.has(`${last.providerId}/${last.modelId}`)
  count(tally, usable ? '沿用原模型' : '改用缺省模型')
  count(tally, workdir === undefined ? '转成 chat' : '转成 coding')
  await put(meta.createdAt, { type: 'session/created', data: { kind: workdir === undefined ? 'chat' : 'coding', ...(meta.name ? { title: meta.name } : {}), ...(workdir === undefined ? {} : { workdir }), ...(usable ? last : {}) } })
  if (meta.isPinned) await put(meta.createdAt, { type: 'session/pinned', data: { pinned: true } })
  if (meta.isArchived) await put(meta.createdAt, { type: 'session/archived', data: { archived: true } })
  const dirs = { write: path.join(out, 'sessions', id, 'files'), recorded: path.join(recordedRoot, 'sessions', id, 'files') }
  const landed = new Set<string>()
  const callIds = new Set<string>()
  let userMessageId = ''
  for (const { message, run } of old.messages) {
    if (message.role === 'system') {
      const compaction = compactionOf(message)
      if (compaction !== null && landed.has(compaction.throughMessageId)) {
        await put(message.timestamp, { type: 'session/compacted', data: { ...compaction, by: 'ext:history-compact' } })
        count(tally, '压缩摘要')
      } else count(tally, compaction === null ? '跳过:失败的压缩卡片' : '跳过:压缩落点找不到')
      continue
    }
    landed.add(message.id)
    if (message.role === 'user') {
      const attachments: Attachment[] = []
      for (const attachment of (message.attachments ?? []) as OldAttachment[]) attachments.push(await attachmentOf(attachment, media, dirs, tally))
      await put(message.timestamp, { type: 'message/user', data: { id: message.id, branchId: ROOT_BRANCH_ID, content: message.content, attachments, source: 'user' } })
      userMessageId = message.id
      continue
    }
    const runId = message.id
    const started = message.timestamp
    await put(started, { type: 'run/start', data: {
      runId, branchId: ROOT_BRANCH_ID, userMessageId, origin: { sessionId: id, messageId: userMessageId }, providerId: providerOf(message.provider, message.model), modelId: message.model ?? 'unknown',
      environmentHash: EMPTY_HASH, environment: { blocks: [] },
    } })
    const steps = run === null ? stepsOfImported(message, tally) : stepsOfRun(run, message, old.view)
    const usageKnown = steps.some((step) => step.usage !== undefined)
    const thinkingFrom = typeof message.thinkingStartTime === 'number' ? message.thinkingStartTime : (run?.reasoningFirstAt ?? started)
    const thinkingTo = thinkingFrom + (typeof message.thinkingTime === 'number' ? Math.round(message.thinkingTime * 1000) : 0)
    let time = started
    let partIndex = 0
    let thought = false
    for (const [requestIndex, step] of steps.entries()) {
      for (const said of step.said) {
        const timed = said.kind === 'reasoning' && !thought
        thought ||= said.kind === 'reasoning'
        await put(time, { type: 'part/end', data: { runId, requestIndex, partIndex, kind: said.kind, content: said.text, startedAt: timed ? thinkingFrom : time, endedAt: timed ? thinkingTo : time } })
        partIndex += 1
      }
      const usage = step.usage ?? (!usageKnown && requestIndex === steps.length - 1 ? message.usage : undefined)
      if (usage !== undefined) await put(time, { type: 'request/response', data: { runId, requestIndex, usage: usageOf(usage), finish: step.calls.length > 0 ? 'tool_calls' : 'stop' } })
      const calls = step.calls.map((call) => {
        let unique = call.id.replace(/[^A-Za-z0-9_-]/g, '_') || 'call'
        for (let n = 2; callIds.has(unique); n += 1) unique = `${call.id}-${n}`
        callIds.add(unique)
        return { ...call, id: unique }
      })
      for (const call of calls) await put(call.startedAt, { type: 'toolCall/call', data: { runId, requestIndex, id: call.id, toolId: sayableName(call.name), args: call.args } })
      for (const call of calls) {
        await put(call.endedAt, { type: 'toolCall/result', data: { runId, id: call.id, result: { text: call.result }, ok: call.ok, ...(call.denied ? { decision: 'deny' } : {}) } })
        time = Math.max(time, call.endedAt)
      }
    }
    const error = typeof message.errorDetails === 'string' ? message.errorDetails : null
    const outcome = run?.outcome === 'error' || run?.outcome === 'interrupted' || (run === null && error !== null) ? 'failed' : run?.outcome === 'aborted' || message.isStreaming === true ? 'aborted' : 'completed'
    await put(time, { type: 'run/end', data: { runId, outcome, ...(outcome === 'failed' ? { error: { name: 'Error', message: error ?? '这一轮被打断了' } } : {}) } })
  }
  for (const issue of old.issues) count(tally, `旧数据缺块:${issue}`)
  await ledger.close()
}

async function verify(id: string, old: OldSession, out: string): Promise<{ readonly problems: string[]; readonly tally: Tally }> {
  const dir = path.join(out, 'sessions', id)
  const text = await fs.readFile(path.join(dir, 'ledger.jsonl'), 'utf8')
  const { records, goodLength } = parseLedgerText(text)
  const problems: string[] = []
  const tally: Tally = {}
  const expect = (ok: boolean, what: string): void => { if (!ok) problems.push(what) }
  expect(goodLength === Buffer.byteLength(text), '账本尾巴不完整')
  expect(records.every((record, index) => record.seq === index + 1), 'seq 不连续')
  const fold = foldAll(id, records as Parameters<typeof foldAll>[1])
  const load = (value: Inline | Ref): string => {
    if (typeof value === 'string') return value
    const ref = 'ref' in value ? value.ref : value
    const bytes = readFileSync(path.join(dir, 'blobs', ref.hash))
    expect(sha256(bytes) === ref.hash && bytes.length === ref.bytes, `大块内容校验不符 ${ref.hash}`)
    count(tally, '大块内容')
    return bytes.toString('utf8')
  }
  const partsText = (message: FoldedAssistantMessage, kind: 'text' | 'reasoning'): string => message.parts.flatMap((part) => (part.kind === kind ? [load(part.content)] : [])).join('')
  expect(fold.meta.title === (old.meta.name || null), '标题不同')
  expect(fold.meta.pinned === (old.meta.isPinned === true), '置顶不同')
  expect(fold.meta.archived === (old.meta.isArchived === true), '归档不同')
  expect(fold.meta.createdAt === old.meta.createdAt, '创建时间不同')
  const spoken = old.messages.filter(({ message }) => message.role !== 'system')
  expect(spoken.length === fold.messages.length, `消息数 旧 ${spoken.length} 新 ${fold.messages.length}`)
  for (const [index, { message, run }] of spoken.entries()) {
    const now = fold.messages[index]
    if (now === undefined) break
    const where = `第 ${index + 1} 条`
    expect(now.id === message.id && now.role === message.role && now.time === message.timestamp, `${where} 身份或时间不同`)
    count(tally, now.role === 'user' ? '用户消息' : '助手消息')
    if (now.role === 'user') {
      expect(load(now.content) === message.content, `${where} 用户正文不同`)
      expect(now.attachments.length === ((message.attachments as unknown[] | undefined)?.length ?? 0), `${where} 附件数不同`)
      continue
    }
    expect(now.status !== 'streaming', `${where} 没有收尾`)
    if (partsText(now, 'text') !== message.content) {
      const same = partsText(now, 'text').replace(/\s+/g, '') === message.content.replace(/\s+/g, '')
      if (same) count(tally, '正文只差空白')
      else if (run === null && partsText(now, 'text').startsWith(message.content)) count(tally, '分段正文比总正文更全')
      else problems.push(`${where} 助手正文不同 旧 ${message.content.length} 新 ${partsText(now, 'text').length} ${run === null ? '导入' : '事件'}`)
    }
    const reasoning = run === null ? message.reasoning ?? '' : materializePartText(run, 'reasoning', old.view)
    expect(run === null ? partsText(now, 'reasoning').includes(reasoning) : partsText(now, 'reasoning') === reasoning, `${where} 思考不同`)
    const tools = now.parts.filter((part): part is Extract<FoldedPart, { kind: 'tool' }> => part.kind === 'tool')
    const oldCalls = run === null ? message.toolCalls ?? [] : flatSteps(message.steps).flatMap((step) => (step.toolCall === undefined ? [] : [step.toolCall]))
    expect(tools.length === oldCalls.length, `${where} 工具调用数 旧 ${oldCalls.length} 新 ${tools.length}`)
    const newArgs = tools.map((tool) => JSON.stringify(tool.args)).sort()
    const oldArgs = oldCalls.map((call) => JSON.stringify(call.arguments ?? {})).sort()
    expect(JSON.stringify(newArgs) === JSON.stringify(oldArgs), `${where} 工具参数不同`)
    for (const tool of tools) {
      count(tally, '工具调用')
      if (tool.result === undefined) problems.push(`${where} 工具没有结果`)
      else if ('text' in tool.result && load(tool.result.text) === NO_RESULT_TEXT) count(tally, '工具无结果')
    }
  }
  const history = modelHistoryOf(fold, ROOT_BRANCH_ID, { section: () => '' } as unknown as Parameters<typeof modelHistoryOf>[2])
  const uses = history.flatMap(({ content }) => content.flatMap((part) => (part.kind === 'tool_use' ? [part.id] : [])))
  const answers = history.flatMap(({ content }) => content.flatMap((part) => (part.kind === 'tool_result' || part.kind === 'tool_result_blob' ? [part.toolUseId] : [])))
  expect(new Set(uses).size === uses.length, '工具调用 id 重复')
  expect(JSON.stringify([...uses].sort()) === JSON.stringify([...answers].sort()), '工具调用与结果不成对')
  expect(history[0]?.role === 'user', '给模型的历史不是从用户消息开始')
  expect(branchTimeline(fold, ROOT_BRANCH_ID).length > 0, '时间线是空的')
  return { problems, tally }
}

const CATALOG_PROVIDERS: Readonly<Record<string, string>> = { anthropic: 'claude', google: 'gemini', xai: 'grok', 'moonshotai-cn': 'kimi', zhipuai: 'zhipu', 'alibaba-cn': 'qwen' }

function catalogOf(file: string): ReadonlySet<string> {
  const { providers } = JSON.parse(readFileSync(file, 'utf8')) as { readonly providers: Record<string, readonly { readonly id: string }[]> }
  return new Set(Object.entries(providers).flatMap(([provider, models]) => models.map((model) => `${CATALOG_PROVIDERS[provider] ?? provider}/${model.id}`)))
}

const argument = (name: string): string | undefined => {
  const at = process.argv.indexOf(name)
  return at < 0 ? undefined : process.argv[at + 1]
}

async function main(): Promise<void> {
  const out = path.resolve(argument('--out') ?? '')
  if (argument('--out') === undefined || PROTECTED_ROOTS.some((root) => out === root || out.startsWith(`${root}/`))) throw new Error('要用 --out 指一个临时目录;不写 ~/.onething 与 ~/.onething-next')
  const [shard, shards] = (argument('--shard') ?? '0/1').split('/').map(Number)
  const catalog = catalogOf(argument('--catalog') ?? path.join(HOME, '.onething-next/ext/model-list/derived/models-dev.json'))
  const media = mediaFiles()
  const names = (await fs.readdir(path.join(OLD_ROOT, 'sessions'))).filter((name) => existsSync(path.join(OLD_ROOT, 'sessions', name, 'events.jsonl')))
  const bySize = names.map((name) => ({ name, size: statSync(path.join(OLD_ROOT, 'sessions', name, 'events.jsonl')).size })).sort((a, b) => b.size - a.size || a.name.localeCompare(b.name))
  const tally: Tally = {}
  const checked: Tally = {}
  const failures: { readonly id: string; readonly problems: string[] }[] = []
  let converted = 0
  for (const { name } of bySize.filter((_, index) => index % shards === shard)) {
    try {
      const old = await readOld(name)
      if (old === null) continue
      if (existsSync(path.join(out, 'sessions', name))) throw new Error('目标里已经有这个会话')
      await convert(name, old, out, path.resolve(argument('--recorded-root') ?? out), catalog, media, tally)
      converted += 1
      const { problems, tally: seen } = await verify(name, old, out)
      for (const [key, by] of Object.entries(seen)) count(checked, key, by)
      if (problems.length > 0) failures.push({ id: name, problems })
    } catch (err) {
      failures.push({ id: name, problems: [`抛错:${(err as Error).stack?.split('\n').slice(0, 3).join(' | ')}`] })
    }
  }
  process.stdout.write(`${JSON.stringify({ converted, tally, checked, failures })}\n`)
}

await main()
