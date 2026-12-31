/**
 * 投影输出的形状 —— 与 shared 层契约里的 `ChatMessage` / `Step` / `ToolCall` /
 * `ContentPart` **结构兼容**,但 core 不引用它们(零依赖层)。
 *
 * "结构兼容"的意思是:投影出的对象可以直接当 `ChatMessage` 用(字段名、可选性、
 * 字面量联合都对得上),但这里只声明投影**会填**的字段 —— 事件里没有的东西
 * 不出现在类型上,免得下一个人以为投影能给出它。
 */

import type { CoreStepType } from '@shared/engine/tool-step.js'
import type { ProjectedStopKind } from '@shared/session/projection/stop-reasons.js'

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
  ranBy?: string
  arguments: Record<string, unknown>
  status: ProjectedToolCallStatus
  result?: unknown
  error?: string
  rejected?: boolean
  rejectionReason?: string
  timestamp: number
  /** 参数流收齐的时刻(`assistant/part-end` 的 tool-input part)。 */
  receivedAt?: number
  startTime?: number
  endTime?: number
  /** `endTime − startTime`(引擎那份账里是同名字段)。 */
  durationMs?: number
  /** 收场时引擎写死的那一位(确认闸已经关上)。 */
  requiresConfirmation?: boolean
  /** 参数还在流式生成时的原始 JSON 片段;`tool/call` 一到就撤下。 */
  streamingArgs?: string
  /**
   * **上一次收到这次调用的数据是什么时候**(纪元毫秒),活性读数的判据(§6.6)。
   *
   * 它只活在**活尾巴**上,与 `streamingArgs` 同生共死:壳每收到一片
   * `tool-input-delta` 就把它推到此刻,`tool/call` 落账那一刻两格一起撤下。
   * **不进账本** —— 「上一次收到数据是多久之前」是这一台此刻的读数,不是会话的
   * 事实;重开会话看到的是结局,那时它按定义没有意义。
   *
   * 时刻由**收到那一端**盖(`Date.now()`),不抄事件里的时刻:要与它相减的是
   * 本机的「此刻」,拿对端的钟去减会在时钟有偏差时读出负数或一分钟的静默。
   */
  liveAt?: number
  /**
   * **执行中的过程读数**(C2-b,`apps/desktop-react/docs/workbench-2026-09.md`
   * §6.2 表「执行中」列)。
   *
   * 与上面那个 `liveAt` 同一条纪律,理由也同一条:它**不进账本** —— 「此刻跑到
   * 第 7 行」是过程,不是会话的事实;重开会话看到的是结局。产地是
   * `tool-progress` 那条只走 StreamChannel 的 chunk,折叠从不产出这一格,
   * 是壳把活流那一份**盖**在账本那次调用上。
   *
   * 快照语义:后一条整条替换前一条,不追加。
   */
  progress?: ProjectedToolProgress
  /**
   * edit/write 的结构化 diff(`CoreToolCallChangesLike`,§13.17)。工具卡的 diff
   * 视图读它;`tool/result.changes` 物化出来的那一份。不透明,不含 originalContent。
   */
  changes?: unknown
}

/** 一次调用此刻的过程读数(C2-b)。三格全可选:工具报得出哪格才有哪格。 */
export interface ProjectedToolProgress {
  /** 一句话:此刻在干什么。 */
  message?: string
  /** 已完成比例 ∈ [0,1]。算不出就缺席 —— 假进度条比没有更糟。 */
  ratio?: number
  /** 此刻最后几行给人看的输出(整段替换,不追加)。 */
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
  /**
   * 批 P-a:厂商报的本次请求成本(USD)。**只在 step 那一格**出现 —— 消息级
   * `usage` 走引擎累加器,累加器不带成本(见 `addUsage`)。
   */
  providerCostUSD?: number
}

export interface ProjectedStep {
  id: string
  /** 与引擎同一条派生规则(getStepType):bash 按命令内容分 command/file-read/skill-read。 */
  type: CoreStepType
  title: string
  /** G3:父调用之下的子步骤(`tool/call.parentCallId` 建起来的那一层)。 */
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
  /**
   * 结构化结局(工具卡渲染的那一份)。落盘时被摘掉,冷加载由
   * `rehydrateSessionFromStorage` 从 `toolCall.result` 算回来 —— 投影用同一条规则。
   */
  partialResult?: unknown
  partialResultIsPartial?: boolean
  usage?: ProjectedStepUsage
}

/**
 * `partIndex` 只在 `ProjectionMaterializeOptions.includePartIndex` 打开时才有
 * (R 线 R2,壳侧水位合并要认段;默认档一律缺席,影子对账因此零感知)。
 */
export type ProjectedContentPart =
  | { type: 'text'; content: string; turnIndex?: number; partIndex?: number }
  | { type: 'reasoning'; content: string; turnIndex?: number; partIndex?: number }
  | { type: 'image'; blob: { hash: string; bytes: number; mime?: string }; turnIndex?: number; partIndex?: number }
  /**
   * A1:provider 让我们原样带回的那块不透明数据(Claude 的 thinking 签名 /
   * codex 的加密推理)。引擎那一格逐字是 `{type, providerData, turnIndex}`;
   * 载荷超 64KB 走了 blob 而当前没有 resolver 时,留 `blob` 引用(与 image 同款)。
   */
  | { type: 'provider-data'; providerData: unknown; turnIndex?: number }
  | { type: 'provider-data'; blob: { hash: string; bytes: number; mime?: string }; turnIndex?: number }

/**
 * **这一轮为什么提前结束**(2026-09-09)。
 *
 * 产地是账本上这次执行**最后一条** `request/end.stopReason`,附上同一条请求的
 * 配方与用量(`request/recipe.params.maxTokens` / `request/response.usage`)——
 * 三条事件早就有,缺的只是把它们 join 起来。哪些 reason 值得占屏幕由
 * `stop-reasons.ts` 那一张表说;这里只装结果。
 *
 * **正常收场时缺席**:`stop` / `tool_calls` 不进这一格(见那张表的理由)。
 * 流式期间也缺席 —— 这是「这一轮的结局」,run/end 之前它还不成立。
 */
export interface ProjectedMessageStop {
  /** 壳按它查文案表;壳里不出现 reason 的字面量。 */
  kind: ProjectedStopKind
  /** 归一后的原字面量。壳只在兜底句里原样摆出来,不拿它做判断。 */
  reason: string
  /** 这条请求发出去时定稿的 `maxTokens`。配方里没有就缺席,不猜。 */
  maxTokens?: number
  /** 这条请求真的产出了多少 token。 */
  outputTokens?: number
  /** 其中花在推理上的。它 ≥ outputTokens 时 = 「想完就没额度了」。 */
  reasoningTokens?: number
}

/**
 * **这一轮没有发给用户选的那一家**(批 6 提示行,正本
 * `docs/design/provider-settings-rework-2026-09.md` §9.2 / §10 拍点 7)。
 *
 * 产地是账本上这次执行最后一条 `request/header.route`(provider 取同一条的
 * `provider`)。今天只有 `'sibling-api'`:订阅额度用完,这一轮按 API 计费。
 * 流中与收场之后都在(它从这一轮第一条请求发出去那一刻起就是事实,不等结局)。
 */
export interface ProjectedMessageRoute {
  /** 用户选的那一家。 */
  requested: string
  /** 这一轮真正发给了谁。 */
  provider: string
  reason: 'sibling-api'
}

export interface ProjectedTurnContext {
  set?: Record<string, string>
  removed?: string[]
}

export interface ProjectedChatMessage {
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
  /** G5:这一轮激活了哪个技能(`skill/activated`)。 */
  skillUsed?: string
  /** G5:派生的思考时长(ms) —— 推理段的首尾差,没有推理时是首 token 的等待。 */
  thinkingTime?: number
  turnContext?: ProjectedTurnContext
  /** 这一轮最后一条请求为什么提前结束;正常 stop / tool_calls 时缺席。 */
  stop?: ProjectedMessageStop
  /** 这一轮切了家(订阅额度用完 → 同家 API);没切时缺席。 */
  route?: ProjectedMessageRoute
  usage?: ProjectedStepUsage
  /** 事件坐标:这条消息由哪条事件开头(§3.2 `ChatMessage.seq` 退役后的身份)。 */
  eventSeq?: number
  /** 老会话导入 / 用户消息原样带过来的其余字段。 */
  [key: string]: unknown
}

export interface ProjectChatMessagesResult {
  messages: ProjectedChatMessage[]
  /** 正在生成的那一条(`run/start` 之后、`run/end` 之前)。 */
  activeRun?: { runId: string; messageId: string }
}
