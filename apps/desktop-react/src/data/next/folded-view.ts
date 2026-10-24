import { messagesOnBranch } from '@onething/contract/session-branch'
import type {
  FoldedAssistantMessage,
  FoldedMessage,
  FoldedPart,
  FoldedPermission,
  FoldedSession,
  FoldedUserMessage,
} from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type ToolResult } from '@onething/contract/session-records'
import { isRef, type Inline, type Ref } from '@onething/contract/shapes'
import { formatBytes } from '../../format/quantity'
import { t } from '../../i18n'
import type { ProjectedMessage } from '../chat-fold'
import type { ChatToolResultRef } from '../page-results'

/**
 * **新后端的折账 → 屏幕上那棵消息树**(S4-b 笔 2 立,笔 6a 把工具卡与大内容画全;纯函数;正本
 * `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.3、§6 笔 6)。
 *
 * 新机器(`chat-machine-next.ts`)手里是契约 `fold` 折出来的 `FoldedSession`;组件吃的是旧形
 * `ProjectedMessage`。U14 允许新消息「长得像旧形」,所以这里只做一件事:把一条 `FoldedMessage` 摆成
 * 一条 `ProjectedMessage`,组件、呈现器、`assemble` 那一层一个字不改。
 *
 * ── 身份稳定(风险 §8 第三条)────────────────────────────────────────────
 * 按 `FoldedMessage` **对象身份**记忆:契约 `fold` 只换被改的那一条消息(`patchMessage` 拷一次数组、
 * 换一格),没动的消息对象原样留着 —— 于是这里交出去的 `ProjectedMessage` 也原样是上一次那一个,
 * `assemble` 按消息身份记的那层 WeakMap 缓存照旧命中,列表 key 与滚动锚点不抖。
 *
 * 一条消息的成品除了它自己,还看几样「机器手里的、账本外的」事实,它们拼成那一格记忆的**键**:
 *  · 它引用的大内容取回来没有(`ViewExtras.blobs` / `fullOutputs`)—— 绝大多数消息一枚引用都没有,键是空串;
 *  · 只对正在长的那一条:在飞的块(按块的 seq)、在跑的工具此刻的输出尾巴(按 seq)、哪几次调用在等权限。
 * 键没变就还是同一个对象。正在长的那一条里,**每一次工具调用**另按契约那一格 part 的身份记(键是它此刻的状态、
 * 尾巴 seq、正文到没到手),所以一次 bash 的输出在长时,同一条消息里别的卡仍是原来那个对象。
 *
 * ── 工具卡(笔 6a)────────────────────────────────────────────────────────
 * 参数是 `toolCall/call` 里的完整参数;用时是契约折账记下的两条记录的时刻相减(`startedAt` / `endedAt`);
 * 结果摆成 `{ output }`(呈现器读 `toolOutputText` 的形态 2,兜底呈现器因此画正文而不是整份 JSON),
 * 结果里认得出的事实(bash 的退出码)由 `RESULT_FACTS` 登记表补进 `metadata` —— 一个工具一行,呈现器不改。
 * 状态一张表,写在 `toolStatus` 上。在跑的那次调用若有 `tool.output` 攒出来的尾巴,挂成 `progress.outputTail`。
 *
 * ── 大内容(笔 6a)────────────────────────────────────────────────────────
 *  · **正文**(用户消息、文字、思考)超过 64KB 时账本里只有一枚引用:没到手之前画一句占位(带大小),
 *    并经 `missingBlobs` 交给机器去取(`session.blob`);到手了就是全文,只换那一条消息;
 *  · **工具结果**进了 blob 或被截过(`fullBytes`)时,挂一枚壳认得的「还没取」引用(`page-results.ts` 那一形),
 *    卡被展开的那一刻由抽屉调 `fetchToolResult` 去取 —— 结果不在 `missingBlobs` 里,展开才取;
 *    截过的那份取回来是全文,完整输出已经清掉(`cleared`)时是截过的那份加一句 `chat.tool.nextFullOutputCleared`。
 *
 * ── 这一笔不画什么 ────────────────────────────────────────────────────────
 *  · 只取**根分支**(契约 `messagesOnBranch`,与后端算同一条分支链);分支切换是笔 7;
 *  · 删了的消息不画;通知、压缩折痕、附件预览是笔 6b / 笔 9;图片画成旧形的 blob 引用。
 */

/** 在飞的一块(`part.chunk` 攒出来的,还没有 `part/end` / `toolCall/call` 落账)。 */
export interface LivePart {
  readonly runId: string
  readonly requestIndex: number
  readonly partIndex: number
  readonly kind: 'text' | 'reasoning' | 'image' | 'tool_input'
  readonly text: string
  /** 这一块收到的最后一批的 seq(同一块从 1 数)。 */
  readonly seq: number
  readonly tool?: { readonly id: string; readonly name: string }
  /** 本机收到最后一批的时刻(参数还在流的那张卡的静默读数用它;后端那一份补回来的没有)。 */
  readonly at?: number
}

/** 在跑的那次工具调用此刻的输出尾巴(`tool.output` 攒出来的,`tool-tails.ts`)。 */
export interface ToolTail {
  readonly runId: string
  /** 收下的最后一批的 seq。 */
  readonly seq: number
  /** 清洗过的最后几行。 */
  readonly outputTail: string
  /** 本机收到最后一批的时刻。 */
  readonly at: number
}

/** 一份取回来的 blob(`session.blob` 的应答,或者取不到)。 */
export type BlobBody =
  | { readonly text: string }
  | { readonly base64: string; readonly mime: string | null }
  | { readonly failed: true }

/** 一次截过的工具结果的全文(`session.toolOutput` 的应答)。 */
export type FullOutput = { readonly text: string } | { readonly cleared: true }

/** 机器手里的、账本外的几样事实。全可缺(缺 = 一样都没有)。 */
export interface ViewExtras {
  /** 在跑的调用此刻的输出尾巴,按 `toolCallId`。 */
  readonly tails?: ReadonlyMap<string, ToolTail>
  /** 取回来的 blob,按哈希。 */
  readonly blobs?: ReadonlyMap<string, BlobBody>
  /** 取回来的截过的工具结果全文,按 `toolCallId`。 */
  readonly fullOutputs?: ReadonlyMap<string, FullOutput>
}

export interface FoldedView {
  /** 根分支上、没删的消息,按账本次序。 */
  readonly messages: ProjectedMessage[]
  /** 根分支上正在跑的那一轮(助手消息 id = runId);没有就缺席。 */
  readonly activeMessageId?: string
  /** 根分支上要画、还没到手的**正文** blob(去重)。工具结果的不在这里:那是展开时才取。 */
  readonly missingBlobs: readonly Ref[]
}

type ContentPart = NonNullable<ProjectedMessage['contentParts']>[number]
type ToolCall = NonNullable<ProjectedMessage['toolCalls']>[number]
type Step = NonNullable<ProjectedMessage['steps']>[number]
type ToolPart = Extract<FoldedPart, { kind: 'tool' }>

/** 截过的结果在「还没取」那枚引用上带的开头(与旧后端页侧表的 `PAGE_RESULT_PREVIEW_CHARS` 同值)。 */
export const RESULT_PREVIEW_CHARS = 200

/**
 * **结果里认得出的事实**,一个工具一行(登记表,不在别处点名工具):`metadata` 里那几格是呈现器读的
 * (`toolDetails`),新后端的结果只有一段文字,所以从文字里认。认不出就不写 —— 不编一个默认值。
 */
const RESULT_FACTS: Readonly<Record<string, (text: string) => Record<string, unknown> | undefined>> = {
  bash: bashExitFacts,
}

/** bash 的结果最后一行是 `[exit N]`(`toolkit-tool-bash.ts` 的 `endingLine`);被信号杀掉 / 超时的那两种没有退出码。 */
function bashExitFacts(text: string): Record<string, unknown> | undefined {
  const match = /\[exit (\d+)\]\s*$/.exec(text.slice(-48))
  return match ? { exitCode: Number(match[1]) } : undefined
}

const NO_REFS: readonly Ref[] = Object.freeze([])

/** 一条消息引用的大内容(按消息身份记,账本那一份不变它就不变)。 */
interface Deps {
  /** 正文(用户消息 / 文字 / 思考)的引用。 */
  readonly textRefs: readonly Ref[]
  /** 结果进了 blob 的那几次调用:`[callId, 哈希]`。 */
  readonly resultRefs: ReadonlyArray<readonly [string, string]>
  /** 结果被截过的那几次调用的 id。 */
  readonly fullCalls: readonly string[]
}

const NO_DEPS: Deps = Object.freeze({ textRefs: NO_REFS, resultRefs: [], fullCalls: [] })

const depsCache = new WeakMap<FoldedMessage, Deps>()
const messageCache = new WeakMap<FoldedMessage, { key: string; message: ProjectedMessage }>()
const toolCache = new WeakMap<ToolPart, { key: string; call: ToolCall; step: Step }>()
const askCache = new WeakMap<readonly FoldedPermission[], Asks>()

/** 权限车道里此刻在等的、以及被中止收掉的那几次调用(按 `permissions` 数组身份记)。 */
interface Asks {
  readonly waiting: ReadonlySet<string>
  readonly aborted: ReadonlySet<string>
}

/**
 * 整棵树。`live` 是机器手里那张在飞表(键随意,值是块);只有根分支上正在长的那条助手消息会吃它。
 */
export function foldedView(fold: FoldedSession, live: Iterable<LivePart> = [], extras: ViewExtras = {}): FoldedView {
  const byRun = groupLiveByRun(live)
  const asks = asksOf(fold.permissions)
  const messages: ProjectedMessage[] = []
  const missing = new Map<string, Ref>()
  let activeMessageId: string | undefined
  for (const message of messagesOnBranch(fold, ROOT_BRANCH_ID)) {
    if (message.deleted) continue
    const deps = depsOf(message)
    for (const ref of deps.textRefs) if (!extras.blobs?.has(ref.hash)) missing.set(ref.hash, ref)
    const streaming = message.role === 'assistant' && message.status === 'streaming'
    if (streaming) activeMessageId = message.id
    messages.push(project(message, deps, streaming ? (byRun.get(message.id) ?? []) : [], asks, extras))
  }
  const missingBlobs = missing.size === 0 ? NO_REFS : [...missing.values()]
  return activeMessageId === undefined ? { messages, missingBlobs } : { messages, activeMessageId, missingBlobs }
}

/** 一条已落账的消息(不带在飞块)。按对象身份记忆。 */
export function projectFoldedMessage(message: FoldedMessage, extras: ViewExtras = {}): ProjectedMessage {
  return project(message, depsOf(message), [], NO_ASKS, extras)
}

const NO_ASKS: Asks = Object.freeze({ waiting: new Set<string>(), aborted: new Set<string>() })

function project(message: FoldedMessage, deps: Deps, live: readonly LivePart[], asks: Asks, extras: ViewExtras): ProjectedMessage {
  const key = messageKey(message, deps, live, asks, extras)
  const hit = messageCache.get(message)
  if (hit && hit.key === key) return hit.message
  const projected = message.role === 'user' ? projectUser(message, extras) : projectAssistant(message, live, asks, extras)
  messageCache.set(message, { key, message: projected })
  return projected
}

/**
 * 记忆的键。大内容那一段只有引用了才算(绝大多数消息是空串);在长的那一条再加上在飞块、尾巴与等权限。
 * 已经收场的消息不吃尾巴与权限:收场之后它们按定义不变(工具的尾巴落账即撤,权限先于结果落账)。
 */
function messageKey(message: FoldedMessage, deps: Deps, live: readonly LivePart[], asks: Asks, extras: ViewExtras): string {
  let key = deps === NO_DEPS ? '' : depsKey(deps, extras)
  if (message.role !== 'assistant' || message.status !== 'streaming') return key
  key += '#'
  for (const part of live) key += `${part.requestIndex}.${part.partIndex}.${part.seq}|`
  for (const part of message.parts) {
    if (part.kind !== 'tool' || part.status === 'done') continue
    key += `${part.id}:${asks.waiting.has(part.id) ? 'w' : ''}${extras.tails?.get(part.id)?.seq ?? ''}|`
  }
  return key
}

function depsKey(deps: Deps, extras: ViewExtras): string {
  let key = ''
  for (const ref of deps.textRefs) key += blobMark(extras.blobs?.get(ref.hash))
  for (const [, hash] of deps.resultRefs) key += blobMark(extras.blobs?.get(hash))
  for (const id of deps.fullCalls) key += fullMark(extras.fullOutputs?.get(id))
  return key
}

function blobMark(body: BlobBody | undefined): string {
  if (!body) return '-'
  return 'failed' in body ? 'f' : 'text' in body ? 't' : 'b'
}

function fullMark(output: FullOutput | undefined): string {
  if (!output) return '-'
  return 'cleared' in output ? 'c' : 't'
}

function depsOf(message: FoldedMessage): Deps {
  const hit = depsCache.get(message)
  if (hit) return hit
  const textRefs: Ref[] = []
  const resultRefs: Array<readonly [string, string]> = []
  const fullCalls: string[] = []
  if (message.role === 'user') {
    const ref = refOf(message.content)
    if (ref) textRefs.push(ref)
  } else {
    for (const part of message.parts) {
      if (part.kind === 'text' || part.kind === 'reasoning') {
        const ref = refOf(part.content)
        if (ref) textRefs.push(ref)
      } else if (part.kind === 'tool' && part.result) {
        const ref = resultRefOf(part.result)
        if (ref) resultRefs.push([part.id, ref.hash])
        else if ('fullBytes' in part.result && part.result.fullBytes !== undefined) fullCalls.push(part.id)
      }
    }
  }
  const deps = textRefs.length + resultRefs.length + fullCalls.length === 0 ? NO_DEPS : { textRefs, resultRefs, fullCalls }
  depsCache.set(message, deps)
  return deps
}

function asksOf(permissions: readonly FoldedPermission[]): Asks {
  if (permissions.length === 0) return NO_ASKS
  const hit = askCache.get(permissions)
  if (hit) return hit
  const waiting = new Set<string>()
  const aborted = new Set<string>()
  for (const permission of permissions) {
    if (permission.toolCallId === null) continue
    if (permission.decision === null) waiting.add(permission.toolCallId)
    else if (permission.by === 'aborted') aborted.add(permission.toolCallId)
  }
  const asks = { waiting, aborted }
  askCache.set(permissions, asks)
  return asks
}

function projectUser(message: FoldedUserMessage, extras: ViewExtras): ProjectedMessage {
  return {
    id: message.id,
    role: 'user',
    content: textOf(message.content, extras),
    timestamp: message.time,
    eventSeq: message.seq,
  }
}

function projectAssistant(message: FoldedAssistantMessage, live: readonly LivePart[], asks: Asks, extras: ViewExtras): ProjectedMessage {
  const running = message.status === 'streaming'
  const contentParts: ContentPart[] = []
  const toolCalls: ToolCall[] = []
  const steps: Step[] = []
  const settledTools = new Set<string>()
  let text = ''

  for (const part of message.parts) {
    if (part.kind === 'tool') {
      const { call, step } = projectTool(part, message, asks, extras)
      settledTools.add(part.id)
      toolCalls.push(call)
      steps.push(step)
      continue
    }
    const piece = settledPart(part, extras)
    if (!piece) continue
    contentParts.push(piece)
    if (piece.type === 'text') text += piece.content
  }

  for (const part of live) {
    if (part.kind === 'text' || part.kind === 'reasoning') {
      contentParts.push({ type: part.kind, content: part.text, turnIndex: part.requestIndex })
      if (part.kind === 'text') text += part.text
    } else if (part.kind === 'tool_input' && part.tool && !settledTools.has(part.tool.id)) {
      const call: ToolCall = {
        id: part.tool.id,
        toolId: part.tool.name,
        toolName: part.tool.name,
        arguments: {},
        status: 'input-streaming',
        timestamp: message.time,
        streamingArgs: part.text,
        ...(part.at !== undefined ? { liveAt: part.at } : {}),
      }
      toolCalls.push(call)
      steps.push(stepOf(call, part.requestIndex, 'running'))
    }
  }

  const error =
    message.status === 'failed'
      ? (message.error?.message ?? message.status)
      : message.status === 'rejected'
        ? (message.rejectedReason ?? message.status)
        : undefined

  return {
    id: message.id,
    role: 'assistant',
    content: text,
    timestamp: message.time,
    eventSeq: message.seq,
    provider: message.providerId,
    model: message.modelId,
    ...(contentParts.length > 0 ? { contentParts } : {}),
    ...(toolCalls.length > 0 ? { toolCalls, steps } : {}),
    ...(running ? { isStreaming: true as const } : {}),
    ...(error !== undefined ? { errorDetails: error } : {}),
  }
}

/** 文字 / 思考 / 图片这三种落了账的块 → 旧形的一格;工具块交回 undefined。 */
function settledPart(part: FoldedPart, extras: ViewExtras): ContentPart | undefined {
  if (part.kind === 'text' || part.kind === 'reasoning') {
    return { type: part.kind, content: textOf(part.content, extras), turnIndex: part.requestIndex }
  }
  if (part.kind === 'image') {
    const ref = refOf(part.content)
    return ref ? { type: 'image', blob: { hash: ref.hash, bytes: ref.bytes, ...(ref.mime ? { mime: ref.mime } : {}) }, turnIndex: part.requestIndex } : undefined
  }
  return undefined
}

/* ── 工具调用 ──────────────────────────────────────────────────────────── */

type CallStatus = ToolCall['status']
type StepStatus = Step['status']

/**
 * **一次调用的状态**(新折账 → 壳的两格,调用一格、步骤一格)。一张表:
 *
 * | 折账 | 调用 | 步骤 |
 * |---|---|---|
 * | 还没结果、这一轮在跑、权限车道里它的卡在等 | `pending` | `awaiting-confirmation` |
 * | 还没结果、这一轮在跑 | `executing` | `running` |
 * | 还没结果、这一轮已经收场(中止 / 出错 / 后端重启) | `cancelled` | `cancelled` |
 * | 有结果、`ok` | `completed` | `completed` |
 * | 有结果、不 ok、等卡时这一轮被中止(卡被 `aborted` 收掉) | `cancelled` | `cancelled` |
 * | 有结果、不 ok、没走到授权这一轮就中止了(`decision` 缺席、这一轮 `aborted`) | `cancelled` | `cancelled` |
 * | 有结果、不 ok、`decision: deny`(被拒 / 被扩展否决) | `failed` + `rejected` | `failed` |
 * | 有结果、不 ok(参数不对、执行失败……) | `failed` | `failed` |
 *
 * 参数还在流的那一种(在飞的 `tool_input` 块)是 `input-streaming` / `running`,不在这张表里(没有 part)。
 */
function toolStatus(part: ToolPart, message: FoldedAssistantMessage, asks: Asks): { call: CallStatus; step: StepStatus; rejected?: true } {
  if (part.status === 'pending') {
    if (message.status !== 'streaming') return { call: 'cancelled', step: 'cancelled' }
    return asks.waiting.has(part.id) ? { call: 'pending', step: 'awaiting-confirmation' } : { call: 'executing', step: 'running' }
  }
  if (part.ok !== false) return { call: 'completed', step: 'completed' }
  if (part.decision === 'deny' && asks.aborted.has(part.id)) return { call: 'cancelled', step: 'cancelled' }
  if (part.decision === undefined && message.status === 'aborted') return { call: 'cancelled', step: 'cancelled' }
  if (part.decision === 'deny') return { call: 'failed', step: 'failed', rejected: true }
  return { call: 'failed', step: 'failed' }
}

function projectTool(part: ToolPart, message: FoldedAssistantMessage, asks: Asks, extras: ViewExtras): { call: ToolCall; step: Step } {
  const status = toolStatus(part, message, asks)
  const tail = status.call === 'executing' ? extras.tails?.get(part.id) : undefined
  const key = `${status.call}|${status.step}|${tail?.seq ?? ''}|${resultMark(part, extras)}`
  const hit = toolCache.get(part)
  if (hit && hit.key === key) return hit
  const result = part.status === 'done' && part.result ? part.result : undefined
  const body = result ? resultTextOf(part.id, result, extras) : undefined
  const call: ToolCall = {
    id: part.id,
    toolId: part.toolId,
    toolName: part.toolId,
    arguments: argumentsOf(part.args),
    status: status.call,
    timestamp: part.startedAt,
    startTime: part.startedAt,
    ...(part.endedAt !== undefined ? { endTime: part.endedAt, durationMs: Math.max(0, part.endedAt - part.startedAt) } : {}),
    ...(status.step === 'awaiting-confirmation' ? { requiresConfirmation: true } : part.status === 'done' ? { requiresConfirmation: false } : {}),
    ...(result && status.call === 'completed' ? { result: shapedResult(part, result, extras) } : {}),
    ...(body !== undefined && status.call !== 'completed' ? { error: body } : {}),
    ...(status.rejected && body !== undefined ? { rejected: true as const, rejectionReason: body } : {}),
    ...(tail ? { progress: { outputTail: tail.outputTail }, liveAt: tail.at } : {}),
  }
  const projected = { key, call, step: stepOf(call, part.requestIndex, status.step) }
  toolCache.set(part, projected)
  return projected
}

function stepOf(call: ToolCall, turnIndex: number, status: StepStatus): Step {
  return {
    id: call.id,
    type: 'tool-call',
    title: call.toolName,
    status,
    timestamp: call.timestamp,
    turnIndex,
    toolCallId: call.id,
    toolCall: call,
    ...(call.error !== undefined && status !== 'completed' ? { error: call.error } : {}),
    ...(call.rejected ? { rejected: true as const } : {}),
  }
}

/** 参数:对象原样(呈现器按键取);别的形(数组、字符串、null)包一层,不丢。 */
function argumentsOf(args: unknown): Record<string, unknown> {
  if (typeof args === 'object' && args !== null && !Array.isArray(args)) return args as Record<string, unknown>
  return args === undefined ? {} : { value: args }
}

/** 这次调用的结果此刻落在哪一档(记忆键的一格)。 */
function resultMark(part: ToolPart, extras: ViewExtras): string {
  if (!part.result) return ''
  const ref = resultRefOf(part.result)
  if (ref) return blobMark(extras.blobs?.get(ref.hash))
  return 'fullBytes' in part.result && part.result.fullBytes !== undefined ? fullMark(extras.fullOutputs?.get(part.id)) : ''
}

/**
 * 成功的结果在屏幕上的形:`{ output, metadata? }`;正文还没到手时是一枚「还没取」的引用(`page-results.ts`
 * 的 `{'@toolResult'}`,抽屉认它、展开时取),认得出的事实照样挂在旁边(行上的成果词因此不等正文)。
 */
function shapedResult(part: ToolPart, result: ToolResult, extras: ViewExtras): unknown {
  const ref = resultRefOf(result)
  if (ref) {
    const body = extras.blobs?.get(ref.hash)
    if (body && 'text' in body) return withFacts(part.toolId, body.text)
    if (body && 'base64' in body && body.mime?.startsWith('image/')) {
      return { content: [{ type: 'image', data: body.base64, mimeType: body.mime }] }
    }
    return deferredResult(part.id, ref.bytes, ref.hash)
  }
  if (!('text' in result)) return undefined
  const text = typeof result.text === 'string' ? result.text : ''
  if (result.fullBytes === undefined) return withFacts(part.toolId, text)
  const full = extras.fullOutputs?.get(part.id)
  if (full && 'text' in full) return withFacts(part.toolId, full.text)
  if (full) return withFacts(part.toolId, `${text}\n\n${t('chat.tool.nextFullOutputCleared')}`)
  const facts = RESULT_FACTS[part.toolId]?.(text)
  return {
    ...deferredResult(part.id, result.fullBytes, `toolOutput:${part.id}`, text.slice(0, RESULT_PREVIEW_CHARS)),
    ...(facts ? { metadata: facts } : {}),
  }
}

function withFacts(toolId: string, text: string): { output: string; metadata?: Record<string, unknown> } {
  const facts = RESULT_FACTS[toolId]?.(text)
  return facts ? { output: text, metadata: facts } : { output: text }
}

function deferredResult(toolCallId: string, bytes: number, hash: string, preview?: string): ChatToolResultRef {
  return { '@toolResult': { toolCallId, slot: 'result', bytes, hash, ...(preview ? { preview } : {}) } }
}

/** 失败 / 被拒 / 中止时那句话(结果的文字;进了 blob 而没取的画占位)。 */
function resultTextOf(id: string, result: ToolResult, extras: ViewExtras): string | undefined {
  const ref = resultRefOf(result)
  if (ref) {
    const body = extras.blobs?.get(ref.hash)
    return body && 'text' in body ? body.text : t('chat.nextBlobPending', { size: formatBytes(ref.bytes) })
  }
  if (!('text' in result)) return undefined
  const full = result.fullBytes !== undefined ? extras.fullOutputs?.get(id) : undefined
  if (full && 'text' in full) return full.text
  return typeof result.text === 'string' ? result.text : undefined
}

/** 结果进了 blob 的那一枚引用(`{ text: { ref } }` 与 `{ ref }` 两种形)。 */
function resultRefOf(result: ToolResult): Ref | undefined {
  if ('ref' in result) return isRef(result.ref) ? result.ref : undefined
  return typeof result.text === 'string' ? undefined : refOf(result.text)
}

/* ── 正文 ──────────────────────────────────────────────────────────────── */

/** 正文:字符串原样;超过 64KB 的引用到手了是全文,没到手是一句占位(带大小)。 */
function textOf(content: Inline | Ref, extras: ViewExtras): string {
  if (typeof content === 'string') return content
  const ref = refOf(content)
  if (!ref) return ''
  const body = extras.blobs?.get(ref.hash)
  if (body && 'text' in body) return body.text
  return t(body && 'failed' in body ? 'chat.nextBlobFailed' : 'chat.nextBlobPending', { size: formatBytes(ref.bytes) })
}

function refOf(content: Inline | Ref): Ref | undefined {
  if (typeof content === 'string') return undefined
  if (isRef(content)) return content
  return content.ref
}

function groupLiveByRun(live: Iterable<LivePart>): Map<string, LivePart[]> {
  const byRun = new Map<string, LivePart[]>()
  for (const part of live) {
    const list = byRun.get(part.runId)
    if (list) list.push(part)
    else byRun.set(part.runId, [part])
  }
  for (const list of byRun.values()) list.sort((a, b) => a.requestIndex - b.requestIndex || a.partIndex - b.partIndex)
  return byRun
}
