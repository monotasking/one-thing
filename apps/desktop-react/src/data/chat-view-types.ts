/**
 * **聊天区那棵消息树的形状 —— 壳自己的一份**(S4-b 笔 6b 立;正本
 * `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 6)。
 *
 * 组件、呈现器、`assemble` 吃的「一条消息」从前是 `@shared` 投影的返回值类型
 * (`materializeChatMessages` 的 `ProjectedChatMessage`)。新数据层(`data/next/folded-view.ts`)
 * 只是把新折账摆成同一个形,它不该为此去认识旧投影;S4-e 删 `@shared` 时也不该再动一遍组件。
 * 所以形状落在这里:**结构与 `@shared/session/projection/types.ts` 逐字相同**(字段名、可选性、
 * 字面量联合),旧实现与组件都从这里引。两份相同由 `chat-view-types.test.ts` 的类型断言钉着
 * (tsc 判;那只测试引 `@shared`,S4-e 与它一起删)。
 *
 * 这里只放形状,不放行为。注释只留「这一格是什么」;每一格从账本怎么来,看两套数据层各自的实现。
 */

export type ProjectedToolCallStatus =
  | 'pending'
  | 'queued'
  | 'received'
  | 'executing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'input-streaming'

export interface ProjectedToolCall {
  id: string
  toolId: string
  toolName: string
  arguments: Record<string, unknown>
  status: ProjectedToolCallStatus
  result?: unknown
  error?: string
  rejected?: boolean
  rejectionReason?: string
  timestamp: number
  /** 参数流收齐的时刻。 */
  receivedAt?: number
  startTime?: number
  endTime?: number
  /** `endTime − startTime`。 */
  durationMs?: number
  /** 收场时确认闸已经关上的那一位。 */
  requiresConfirmation?: boolean
  /** 参数还在流式生成时的原始 JSON 片段。 */
  streamingArgs?: string
  /** 本机上一次收到这次调用的数据的时刻(活性读数的判据,不进账本)。 */
  liveAt?: number
  /** 执行中的过程读数(快照,后一条整条替换前一条)。 */
  progress?: ProjectedToolProgress
  /** edit / write 的结构化 diff(不透明)。 */
  changes?: unknown
}

/** 一次调用此刻的过程读数。三格全可选:报得出哪格才有哪格。 */
export interface ProjectedToolProgress {
  message?: string
  /** 已完成比例 ∈ [0,1]。 */
  ratio?: number
  /** 此刻最后几行给人看的输出。 */
  outputTail?: string
}

export type ProjectedStepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'awaiting-confirmation'
  | 'cancelled'

export interface ProjectedStepUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  providerCostUSD?: number
}

/** 一步的种类(bash 按命令内容分 command / file-read / skill-read)。 */
export type ProjectedStepType = 'skill-read' | 'tool-call' | 'thinking' | 'file-read' | 'file-write' | 'command'

export interface ProjectedStep {
  id: string
  type: ProjectedStepType
  title: string
  /** 父调用之下的子步骤。 */
  childSteps?: ProjectedStep[]
  status: ProjectedStepStatus
  timestamp: number
  turnIndex?: number
  toolCallId?: string
  toolCall?: ProjectedToolCall
  result?: string
  error?: string
  rejected?: boolean
  rejectionReason?: string
  partialResult?: unknown
  partialResultIsPartial?: boolean
  usage?: ProjectedStepUsage
}

export type ProjectedContentPart =
  | { type: 'text'; content: string; turnIndex?: number; partIndex?: number }
  | { type: 'reasoning'; content: string; turnIndex?: number; partIndex?: number }
  | { type: 'image'; blob: { hash: string; bytes: number; mime?: string }; turnIndex?: number; partIndex?: number }
  | { type: 'provider-data'; providerData: unknown; turnIndex?: number }
  | { type: 'provider-data'; blob: { hash: string; bytes: number; mime?: string }; turnIndex?: number }

/** 收场原因上屏那一档的种类(壳按它查文案表)。 */
export type ProjectedStopKind = 'output-limit' | 'content-filter'

/** 这一轮为什么提前结束;正常收场时缺席。 */
export interface ProjectedMessageStop {
  kind: ProjectedStopKind
  reason: string
  maxTokens?: number
  outputTokens?: number
  reasoningTokens?: number
}

/** 这一轮没有发给用户选的那一家;没切时缺席。 */
export interface ProjectedMessageRoute {
  requested: string
  provider: string
  reason: 'sibling-api'
}

/** 这一轮开头补给模型的上下文变了哪几块(回合的事实;今天没有界面消费者)。 */
export interface ProjectedTurnContext {
  set?: Record<string, string>
  removed?: string[]
}

/**
 * **这条用户消息处分了叉**(新后端的重试 / 开分支,S4-b 笔 7):从这里分出去的几条分支与此刻看的是第几条。聊天区照它在
 * 气泡下画「‹ 2 / 3 ›」。旧后端没有分支,永远缺席。
 *
 * 它挂在消息的 `branches` 那一格上,但**不进 `ProjectedMessage` 的具名字段**:那个形与 `@shared` 的投影钉成逐字相同
 * (`chat-view-types.test.ts`),新后端独有的格走索引签名,读的人经 `projectedBranchesOf` 认形。
 */
export interface ProjectedBranches {
  /** 此刻看的那条在 `ids` 里的下标。 */
  index: number
  /** 分出去的几条分支的 id:第一条是这条消息本来所在的那条,其余按开出来的先后。 */
  ids: readonly string[]
}

/** 这条消息的分叉那一格;形不对或缺席 = 没分叉。 */
export function projectedBranchesOf(message: ProjectedMessage): ProjectedBranches | undefined {
  const raw = message.branches as Partial<ProjectedBranches> | undefined
  if (!raw || !Array.isArray(raw.ids) || raw.ids.length < 2 || typeof raw.index !== 'number') return undefined
  return raw as ProjectedBranches
}

/**
 * **这条回答的译文**(新后端扩展「自动翻译」记在账本里的 `ext/translate/result`)。聊天区在回答下面画一行可展开的译文。
 * 走索引签名那一格 `translation`(理由同 `branches`),读的人经 `projectedTranslationOf` 认形;没开那只扩展就永远缺席。
 */
export interface ProjectedTranslation {
  /** 译成哪种语言(设置里写的那个,原样)。 */
  target: string
  text: string
}

export function projectedTranslationOf(message: ProjectedMessage): ProjectedTranslation | undefined {
  const raw = message.translation as Partial<ProjectedTranslation> | undefined
  return raw && typeof raw.text === 'string' && typeof raw.target === 'string' ? (raw as ProjectedTranslation) : undefined
}

/** 一次「换几个模型对比」里的一家:哪个模型、它那条分支(分支还没开出来时缺席)、那一轮此刻怎样。 */
export interface ProjectedCompareEntry {
  providerId: string
  modelId: string
  branchId?: string
  /** `pending` = 还没看到这一轮(分支没开出来、或这一轮不在手里)。 */
  status: 'pending' | 'streaming' | 'completed' | 'failed'
}

/** 一次对比(扩展「分叉对比模型」记在账本里的三条折出来的)。 */
export interface ProjectedCompareRun {
  jobId: string
  /** `running` = 还没收场(各家在答,或在写对比)。 */
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  entries: readonly ProjectedCompareEntry[]
  /** 对比那一段;还没写出来是 null。 */
  verdict: string | null
}

/**
 * **从这一句起的几次对比**:挂在一轮起头那条用户消息上(那一处就是对比的分叉点之后的第一句),走索引签名那一格 `compare`,
 * 读的人经 `projectedCompareOf` 认形。旧后端永远缺席。
 */
export interface ProjectedCompare {
  runs: readonly ProjectedCompareRun[]
}

export function projectedCompareOf(message: ProjectedMessage): ProjectedCompare | undefined {
  const raw = message.compare as Partial<ProjectedCompare> | undefined
  return raw && Array.isArray(raw.runs) && raw.runs.length > 0 ? (raw as ProjectedCompare) : undefined
}

/**
 * **这条用户消息能「改了再发」/「换几个模型对比」**:它起了一轮、是这条会话自己发的(新后端;插进上一轮里的话与别的会话
 * 推来的话不算)。走索引签名那一格 `turnStart`,读的人经 `projectedTurnStartOf` 认形。旧后端永远缺席。
 */
export function projectedTurnStartOf(message: ProjectedMessage): boolean {
  return message.turnStart === true
}

/** 屏幕上的一条消息。 */
export interface ProjectedMessage {
  id: string
  role: 'user' | 'assistant' | 'error' | 'system'
  content: string
  timestamp: number
  isStreaming?: boolean
  errorDetails?: string
  reasoning?: string
  toolCalls?: ProjectedToolCall[]
  contentParts?: ProjectedContentPart[]
  model?: string
  provider?: string
  agentId?: string
  steps?: ProjectedStep[]
  skillUsed?: string
  thinkingTime?: number
  turnContext?: ProjectedTurnContext
  stop?: ProjectedMessageStop
  route?: ProjectedMessageRoute
  usage?: ProjectedStepUsage
  /** 这条消息由账本上哪一条开头。 */
  eventSeq?: number
  [key: string]: unknown
}

/**
 * **别的会话推到这条会话里的一条通知**(新后端的 `notice/posted`:最终回复、要授权、状态、文件;S4-b 笔 6b)。
 *
 * 它在账本里、按 seq 排,所以由数据层说清**排在哪条消息之前**;聊天区只照这一格摆,复用 ACP 提醒那一种
 * 系统行(`content/message/AgentNoticeRow.tsx`)。旧后端没有这件事。
 */
export interface LedgerNotice {
  /** 账本里那条通知的 id(也是 React key)。 */
  id: string
  /** 排在哪条消息之前(那条消息的 id);缺席 = 排在最后一条消息之后。 */
  beforeMessageId?: string
  /** 只上图标的级别色。 */
  level: 'info' | 'warn'
  /** 「T1 查超时 的回复」这一格:谁、说的是哪一种事。 */
  who: string
  /** 原话(文件那一种后面跟附件名)。 */
  message: string
  /** 点一下要去的那条会话;缺席 = 这一行不可点(来源就是这条会话自己)。 */
  openSessionId?: string
}
