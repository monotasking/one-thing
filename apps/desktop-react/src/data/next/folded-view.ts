import { messagesOnBranch } from '@onething/contract/session-branch'
import type {
  FoldedAssistantMessage,
  FoldedMessage,
  FoldedPart,
  FoldedSession,
  FoldedUserMessage,
} from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { isRef, type Inline, type Ref } from '@onething/contract/shapes'
import type { ProjectedMessage } from '../chat-fold'

/**
 * **新后端的折账 → 屏幕上那棵消息树**(S4-b 笔 2,纯函数;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.3)。
 *
 * 新机器(`chat-machine-next.ts`)手里是契约 `fold` 折出来的 `FoldedSession`;组件吃的是旧形
 * `ProjectedMessage`。U14 允许新消息「长得像旧形」,所以这里只做一件事:把一条 `FoldedMessage` 摆成
 * 一条 `ProjectedMessage`,组件、呈现器、`assemble` 那一层一个字不改。
 *
 * ── 身份稳定(风险 §8 第三条)────────────────────────────────────────────
 * 按 `FoldedMessage` **对象身份**记忆:契约 `fold` 只换被改的那一条消息(`patchMessage` 拷一次数组、
 * 换一格),没动的消息对象原样留着 —— 于是这里交出去的 `ProjectedMessage` 也原样是上一次那一个,
 * `assemble` 按消息身份记的那层 WeakMap 缓存照旧命中,列表 key 与滚动锚点不抖。正在长的那一条
 * (在飞的块盖在它上面)另记一格:块没变就还是同一个对象。
 *
 * ── 这一笔画什么、不画什么 ──────────────────────────────────────────────
 *  · 只取**根分支**(契约 `messagesOnBranch`,与后端算同一条分支链);分支切换是笔 7;
 *  · 文字与思考按块摆进 `contentParts`(`turnIndex` = 请求序号),工具只画**名字与状态**(参数、结果、
 *    用时是笔 6 的 `ProjectedToolCall`),经 `steps` 让 `synthesizeCoreToolAnchors` 按请求插锚点 ——
 *    于是一轮多次请求时,工具卡落在它那次请求的文字之后,而不是全挂在末尾;
 *  · 超过 64KB 的正文(`Ref`)这一笔画空(`session.blob` 是笔 6);图片画成旧形的 blob 引用;
 *  · 删了的消息不画;通知、压缩折痕、附件预览是笔 6 / 笔 9。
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
}

export interface FoldedView {
  /** 根分支上、没删的消息,按账本次序。 */
  readonly messages: ProjectedMessage[]
  /** 根分支上正在跑的那一轮(助手消息 id = runId);没有就缺席。 */
  readonly activeMessageId?: string
}

type ContentPart = NonNullable<ProjectedMessage['contentParts']>[number]
type ToolCall = NonNullable<ProjectedMessage['toolCalls']>[number]
type Step = NonNullable<ProjectedMessage['steps']>[number]

/** 不带在飞块的那一份:按 `FoldedMessage` 身份记。 */
const settled = new WeakMap<FoldedMessage, ProjectedMessage>()
/** 盖着在飞块的那一份:同一条消息、同一组块(按 `liveKey`)就还是同一个对象。 */
const streaming = new WeakMap<FoldedMessage, { liveKey: string; message: ProjectedMessage }>()

/**
 * 整棵树。`live` 是机器手里那张在飞表(键随意,值是块);只有根分支上正在长的那条助手消息会吃它。
 */
export function foldedView(fold: FoldedSession, live: Iterable<LivePart> = []): FoldedView {
  const byRun = groupLiveByRun(live)
  const messages: ProjectedMessage[] = []
  let activeMessageId: string | undefined
  for (const message of messagesOnBranch(fold, ROOT_BRANCH_ID)) {
    if (message.deleted) continue
    if (message.role === 'assistant' && message.status === 'streaming') activeMessageId = message.id
    const parts = message.role === 'assistant' && message.status === 'streaming' ? byRun.get(message.id) : undefined
    messages.push(parts && parts.length > 0 ? projectStreaming(message as FoldedAssistantMessage, parts) : projectFoldedMessage(message))
  }
  return activeMessageId === undefined ? { messages } : { messages, activeMessageId }
}

/** 一条已落账的消息(不带在飞块)。按对象身份记忆。 */
export function projectFoldedMessage(message: FoldedMessage): ProjectedMessage {
  const hit = settled.get(message)
  if (hit) return hit
  const projected = message.role === 'user' ? projectUser(message) : projectAssistant(message, [])
  settled.set(message, projected)
  return projected
}

function projectStreaming(message: FoldedAssistantMessage, parts: readonly LivePart[]): ProjectedMessage {
  const liveKey = parts.map((part) => `${part.requestIndex}.${part.partIndex}.${part.seq}`).join('|')
  const hit = streaming.get(message)
  if (hit && hit.liveKey === liveKey) return hit.message
  const projected = projectAssistant(message, parts)
  streaming.set(message, { liveKey, message: projected })
  return projected
}

function projectUser(message: FoldedUserMessage): ProjectedMessage {
  return {
    id: message.id,
    role: 'user',
    content: inlineString(message.content),
    timestamp: message.time,
    eventSeq: message.seq,
  }
}

function projectAssistant(message: FoldedAssistantMessage, live: readonly LivePart[]): ProjectedMessage {
  const running = message.status === 'streaming'
  const contentParts: ContentPart[] = []
  const toolCalls: ToolCall[] = []
  const steps: Step[] = []
  let text = ''

  const pushTool = (id: string, toolName: string, turnIndex: number, status: ToolCall['status'], stepStatus: Step['status']) => {
    const call: ToolCall = { id, toolId: toolName, toolName, arguments: {}, status, timestamp: message.time }
    toolCalls.push(call)
    steps.push({ id, type: 'tool-call', title: toolName, status: stepStatus, timestamp: message.time, turnIndex, toolCallId: id, toolCall: call })
  }

  for (const part of message.parts) {
    const piece = settledPart(part)
    if (piece) {
      contentParts.push(piece)
      if (piece.type === 'text') text += piece.content
      continue
    }
    if (part.kind !== 'tool') continue
    const [status, stepStatus] = toolStatus(part, running)
    pushTool(part.id, part.toolId, part.requestIndex, status, stepStatus)
  }

  for (const part of live) {
    if (part.kind === 'text' || part.kind === 'reasoning') {
      contentParts.push({ type: part.kind, content: part.text, turnIndex: part.requestIndex })
      if (part.kind === 'text') text += part.text
    } else if (part.kind === 'tool_input' && part.tool) {
      pushTool(part.tool.id, part.tool.name, part.requestIndex, 'input-streaming', 'running')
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
function settledPart(part: FoldedPart): ContentPart | undefined {
  if (part.kind === 'text' || part.kind === 'reasoning') {
    return { type: part.kind, content: inlineString(part.content), turnIndex: part.requestIndex }
  }
  if (part.kind === 'image') {
    const ref = refOf(part.content)
    return ref ? { type: 'image', blob: { hash: ref.hash, bytes: ref.bytes, ...(ref.mime ? { mime: ref.mime } : {}) }, turnIndex: part.requestIndex } : undefined
  }
  return undefined
}

/**
 * 工具块的两档状态(调用一格、步骤一格)。还没结果时:这一轮还在跑就是「执行中」,这一轮已经收场
 * (中止 / 出错)就是「取消了」—— 与旧投影对收场时还开着的调用的判法同一句。
 */
function toolStatus(part: Extract<FoldedPart, { kind: 'tool' }>, running: boolean): [ToolCall['status'], Step['status']] {
  if (part.status === 'pending') return running ? ['executing', 'running'] : ['cancelled', 'cancelled']
  return part.ok === false ? ['failed', 'failed'] : ['completed', 'completed']
}

/** 正文:字符串原样;超过 64KB 的引用这一笔画空(笔 6 接 `session.blob`)。 */
function inlineString(content: Inline | Ref): string {
  return typeof content === 'string' ? content : ''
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
