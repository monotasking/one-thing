import type { ContractClient } from '@onething/client-next/client-next-client'
import { modelCompareContract, type ModelCompareContract } from '@onething/contract/model-compare'
import { modelsContract, type ModelsContract } from '@onething/contract/models'
import { sessionContract, type PermissionCard, type SessionContract } from '@onething/contract/session'
import { fold as foldRecord, type FoldedPart, type FoldedSession, type FoldedUserMessage } from '@onething/contract/session-fold'
import { onChain } from '@onething/contract/session-branch'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '@onething/contract/session-records'
import type { SessionPage } from '@onething/contract/session-turns'
import type { Ref } from '@onething/contract/shapes'
import type { PermissionResponse } from '@shared/ipc/permissions'
import { createStore } from 'zustand/vanilla'
import { t, type MessageKey } from '../../i18n'
import { notify } from '../../services/notify'
import { backendHas } from '../../platform/backend-capabilities'
import { filePathOf } from '../../platform/host'
import { selectEngineBusy, type ChatRegistryHooks, type ChatSource, type ChatSourceState } from '../chat-backend'
import { reconcileOverlay, userMessageIds, type PendingSend } from '../chat-fold'
import { fileMimeType, readBase64 } from '../file-attachments'
import { markFirstScreenLanded, markFirstScreenPending } from '../first-screen'
import { messageOf } from '../kernel'
import { pageResultKey, type PageResultReference } from '../page-results'
import { NO_PERMISSION_ASKS, type PermissionAsk } from '../permission-ask'
import { readSessionBranch, saveSessionBranch } from '../session-view-state'
import { foldedView, type BlobBody, type FullOutput, type LivePart } from './folded-view'
import { LiveParts } from './live-parts'
import { cursorOf, derivedCursor, latestBranchAmong, mergeOlderPage, withOlder, type PageCursor } from './session-pages'
import { nextDecisionOf, permissionLane, respondFailureText, waitingPermissions } from './permission-lane'
import {
  needsModelInputs,
  outgoingAttachments,
  refusedByModel,
  sendFailureText,
  type AttachmentIo,
  type ModelInputs,
  type OutgoingAttachment,
} from './attachments-next'
import { ToolTails, toolOutputOf } from './tool-tails'
import { nextApi } from './next-connection'

/**
 * **新后端那一台「一条会话一台」的聊天数据机器**(S4-b 笔 2「第一条路」立,笔 4 换上按 seq 补齐;正本
 * `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.3、§3、§6 笔 2 / 笔 4)。
 *
 * 与旧机器(`../chat-machine-legacy.ts`)交**同一份** `ChatSourceState`,所以组件一个字不改;里面的词汇
 * 全是新后端的:账本记录、契约 `fold`、`part.chunk` 信号。谁造它、谁喂它:`chat-backend-next.ts` 造,
 * 把全局流上这条会话的记录与块喂进进料口(`NextChatMachine`),流断过又接上时叫它补齐。
 *
 * ── 一句话 ────────────────────────────────────────────────────────────
 * **屏幕上那棵树 = 契约 `fold` 折出来的会话 + 在飞的块 + overlay**,摆成旧形那一步是纯函数
 * `folded-view.ts`,在飞的块按 seq 接是 `live-parts.ts`,在跑的工具的输出尾巴是 `tool-tails.ts`。这只文件里没有一处
 * 「从记录推导消息结构」的代码。
 *
 * ── 取数与增量 ─────────────────────────────────────────────────────────
 *  1. **起底**:先等全局流接上(`registry.ensureSubscribed()`,先订上再拉),再取**最新那一页**(笔 11:`session.page`,
 *     `NEXT_PAGE_LIMIT` 条左右,按轮凑、轮不拆;手里因此是一份**部分折账**,拼法与游标在 `session-pages.ts`)。取哪条分支:
 *     本机记着的那条;没记过就先取根分支那一页,会话分过叉时每条分支再取一页最新的一轮比一比,落在最近有动静的那条
 *     (U54 ①,`latestBranchAmong`)。起底期间到的记录先攒着,回来按 seq 排空;这条会话正有一轮在跑就再问一次
 *     `inFlight`(半截回复);
 *  2. **增量**:记录按本账的 `lastSeq` —— 不大于它就丢,正好接上就用契约 `fold` 折进去(契约 `fold` 对手里没有的消息
 *     是恒等的,部分折账上照样成立),跳号就发 `session.ledger({after: lastSeq})`;**同时只有一发在飞**,期间到的记录先攒着,
 *     回来连同应答按序排空。应答自己接不上(账本被别处改写)、或者排空之后仍跳号而这一发没让 `lastSeq` 前进,才**重取那几页**
 *     (笔 11 起不再整份 `get`:最新那一页起往上翻,翻到盖住手里最早那一条为止,屏上已有的那一截不缩);
 *  2b. **往上翻**(笔 11,`loadOlder`):按游标取更早的那一页、拼到手里那份前面(`mergeOlderPage`),`olderTick` 进一格;
 *     **换到一条手里没有的分支**(打开时就有、页里只有它分叉之前那一段的分支)先取它自己那一页、换掉手里那份,取回来之前
 *     屏上照旧摆原来那条;那一页之后才开出来的分支(重试)借父分支的游标,不取(`derivedCursor`);
 *  3. **在飞的块**:`part.chunk` 进在飞表(`live-parts.ts`):不大于已知的丢、正好接上的接、跳号的攒着并问
 *     `inFlight({branchId})`,把块的文字与 seq 换成后端那一份,再把攒着的帧按序排空;同时只有一发在飞;
 *     这一块的 `part/end`(工具参数是 `toolCall/call`)落账时从表里撤下;
 *  4. **又接上了**(流断过,`handleReconnect`):补一发 `ledger({after})`,补完这条会话还有在跑的轮就再问
 *     `inFlight`。补齐时在飞表里没有、账本里也还没有的块,手里那截字留着(§3,判词在 `live-parts.ts` 头上);
 *  5. **停靠着又接上了**(`deferCatchUp` / `runDeferredCatchUp`):先只攒着、不发请求,由 `chat-backend-next.ts`
 *     排队逐台补(同时最多一发);排到之前被取回来(`open()`)就当场补;
 *  6. **工具的实时输出**(笔 6a):`tool.output` 进尾巴表(`tool-tails.ts`),卡上挂成 `progress.outputTail`;那次调用的
 *     `toolCall/result` 落账(或整轮收场)时撤下。掉线期间的不补(契约 `recover: null`);
 *  7. **大内容**(笔 6a):超过 64KB 的正文在 `compose` 之后排队逐份取(`session.blob`,同时一发,让出首屏那一帧);
 *     工具结果的全文等抽屉展开时调 `fetchToolResult` 才取(进了 blob 的走 `session.blob`,截过的走
 *     `session.toolOutput`),取件进度落在 `toolResults` 那一格,取回来的全文只换含它的那一条消息。从哪取由手里那份折账里
 *     那次调用说;那次调用所在的消息不在手里(机器重建过,只有最新那一页)时先往上翻、把那一页拉上来再取(笔 11)。
 *     压缩摘要也可能是一枚引用(笔 6b),它和正文一起进待取列表;
 *  8. **折痕、通知、插话、排队、失败**(笔 6b):全是 `folded-view.ts` 的摆放,这里只多交一格 `ledgerNotices`(别的会话
 *     推来的通知),以及活性读数改按 runId 对(插话会把屏上在长的那一格换成 `<runId>#<请求号>`);
 *  9. **权限卡**(笔 10):车道由纯函数 `permission-lane.ts` 从折账摆出来(规矩写在那只文件头上);这里只做两件事 ——
 *     卡出现、或者 `permission/*` 记录到达时问一次 `session.pendingPermissions`(要「以后不问」那一颗的字;同一会话
 *     同时一发,在飞期间又有新卡就回来再问一次),以及答卡:先把卡置成「已答」再发 `respondPermission`,收尾归
 *     `permission/answered` 记录(别处答掉的同一条路),发不出去才退回、说一句人话;
 * 10. **分支与重试**(笔 7):这台机器看**一条分支**(屏上的消息、忙不忙、权限卡都按它;每 (会话, 分支) 一个槽)。
 *     起底时落在本机记着的那条(`session-view-state.ts`),没记过就落在最近有动静的那条(笔 11 起每条分支取一页最新的一轮
 *     比,`latestBranchAmong`);想看的那条还没折进来(重试的应答比 `branch/created` 先到)时照旧摆手里那条,折进来那一帧再换。
 *     `showBranch` 换到手里有的分支(那串页那条,或那一页之后才开出来的、借得到游标的)当场换(不等推屏那一帧);换到打开时
 *     就有、手里只有它分叉之前那一段的分支,先取它那一页,取回来那一帧再换(笔 11)。都本机记下;发送带这条分支的 id
 *     (根分支不带);停止照旧停整条会话。重试 = `session.retry({messageId: 那一轮
 *     回答的用户消息})`,应答回来就换到新分支;新那一轮还没上屏时立 `retryPending` 闩,上屏那一帧撤,`RETRY_SETTLE_MS`
 *     是保险丝。带渠道的会话不画重试(`retryHidden`)。
 *
 * 状态机一张表(谁触发 → 做什么)写在 `pump` 上。
 *
 * 11. **改了再发、换几个模型对比**(10-26):两件都从这一句**之前那条**开分支(分叉点由 `folded-view.ts` 摆放时一起算出,
 *     `forkPoints`;这一句是已装载那一段的第一句时先往上翻)。改了再发 = `session.branch` → 等那条分支折进手里 → 换过去 →
 *     像发一句新话那样挂 overlay、发进那条分支(原来那句的附件按路径带上);换几个模型对比 = `modelCompare.start`(后端挂了
 *     那份契约才交这一口),起成了屏幕不动,对比卡与各家分支从账本折出来。这条分支在跑时两件都挡住、说一句。
 *
 * ── 这一笔明确不做的(状态里照样有那几格,交空 / 恒等)────────────────────
 * 附件笔 9 接上了(见 `dispatch` 与 `attachments-next.ts`);上一页笔 11 接上了
 * (`hasMoreBefore` / `loadingOlder` / `olderTick` 三格是真的)。
 */
export interface NextChatMachine extends ChatSource {
  /** 这条会话的一条账本记录(全局流按 `sessionId` 分进来)。 */
  handleRecord: (record: SealedSessionRecord) => void
  /** 这条会话的一帧 `part.chunk`。 */
  handleChunk: (payload: unknown) => void
  /** 这条会话的一批 `tool.output`(在跑的工具的实时输出)。 */
  handleToolOutput: (payload: unknown) => void
  /**
   * 全局流断过又接上了,这台在册:当场补齐(`ledger({after})`,再按需 `inFlight`),补完 resolve。
   * 补齐期间当前内容一像素不动;没起过底就是恒等(起底时整份里都有)。
   */
  handleReconnect: () => Promise<void>
  /**
   * 全局流断过又接上了,这台停靠着:先只攒着、不发请求。答「要不要排队」—— 正在补(上一次的还没完)就把
   * 这一次并进去,答 false;没起过底也答 false。
   */
  deferCatchUp: () => boolean
  /** 排到它了:还欠着一次补齐就补,补完 resolve;排到之前已经被取回来补过了就当场 resolve。 */
  runDeferredCatchUp: () => Promise<void>
}

export interface NextChatMachineDeps {
  /** `session` 契约的有类型调用。缺省经 `next-connection.ts`;测试拿假 fetch 喂的 `Transport` 换掉它。 */
  readonly api?: () => Promise<ContractClient<SessionContract>>
  /** `models` 契约(发带图片 / PDF 的消息之前查模型卡收不收得了,笔 9)。缺省经 `next-connection.ts`。 */
  readonly models?: () => Promise<ContractClient<ModelsContract>>
  /** `modelCompare` 契约(换几个模型对比,10-26)。缺省经 `next-connection.ts`;后端没挂这份契约时机器不交 `compareModels`。 */
  readonly compare?: () => Promise<ContractClient<ModelCompareContract>>
  /** 摆附件要用的几口(本机路径、mime、读字节,笔 9)。缺省是宿主的 `getPathForFile` 与 `FileReader`。 */
  readonly attachmentIo?: AttachmentIo
  /** 按帧合并的推屏。缺省 `requestAnimationFrame`(没有就退到 16ms 的定时器)。 */
  readonly raf?: (run: () => void) => void
  readonly now?: () => number
}

/** 按了停止、超过这么久还没收尾就说一句(与旧机器同值,只说不做)。 */
export const NEXT_ABORT_SETTLE_MS = 3000

/** 重试的应答回来了、新那一轮过这么久还没上屏,就撤掉 `retryPending` 闩并说一句(与旧机器的 `RETRY_SETTLE_MS` 同值)。 */
export const NEXT_RETRY_SETTLE_MS = 3000

/** 改了再发:开出来的分支最多等这么久折进手里再换过去(推送一般几毫秒就到;到点没到也照换,折进来那一帧屏幕自己跟上)。 */
export const NEXT_EDIT_BRANCH_WAIT_MS = 2000

/**
 * **一页拉几条消息**(笔 11;`session.page` 的 `limit`,后端按轮凑够它就停、轮不拆)。与旧机器的 `CHAT_PAGE_LIMIT`、
 * 聊天区一帧摆几条的 `CHAT_TAIL_WINDOW` 同一个数、两个产地(一个是取数预算、一个是渲染预算,判词在旧机器那一格上):
 * 冷载首屏只要盖住一屏多一点。真店规模的大会话上一页是 12 轮、约 1.3MB,prod 渲染层从解析完到最后一条进视口约
 * 130–170ms(10-25 量,`gate:next-chat-layout` ③;同一份夹具上 12 条约 105ms)—— 第 5 轴 300ms 冷载里剩下的那一截归后端
 * 首开,所以数不往小里压,与旧那一侧同数。
 */
export const NEXT_PAGE_LIMIT = 24

/** 重取那几页时(补齐接不上)最多往上翻几页去盖住手里最早那一条(与旧机器的 `CHAT_PAGE_HUNT_LIMIT` 同值)。 */
export const NEXT_PAGE_HUNT_LIMIT = 8

/** 起底 / 补齐期间最多攒这么多条记录,再多就丢掉最早的 —— 丢出来的缺口下一发 `ledger({after})` 照样补得回来。 */
const PENDING_RECORD_CAP = 1024

/** 问 `inFlight` 期间(或跳号等着问)最多攒这么多帧;再多丢最早的,丢出来的缺口由 `part/end` 落账时整块换掉。 */
const CHUNK_BACKLOG_CAP = 1024

const NO_TOOL_RESULT_FETCHES: Readonly<Record<string, 'loading' | 'failed'>> = Object.freeze({})

const defaultRaf: (run: () => void) => void =
  typeof requestAnimationFrame === 'function'
    ? (run) => void requestAnimationFrame(() => run())
    : (run) => void setTimeout(run, 16)

const CHUNK_KINDS = new Set(['text', 'reasoning', 'image', 'tool_input'])

type ChunkFrame = LivePart & { sessionId: string }

/** `part.chunk` 的载荷(契约 `partChunkSignalSchema` 的形);形不对就交回 undefined。`at` 是本机收到它的时刻。 */
function chunkOf(payload: unknown, at: number): ChunkFrame | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const p = payload as Record<string, unknown>
  if (typeof p.sessionId !== 'string' || typeof p.runId !== 'string') return undefined
  if (typeof p.requestIndex !== 'number' || typeof p.partIndex !== 'number' || typeof p.seq !== 'number') return undefined
  if (typeof p.kind !== 'string' || !CHUNK_KINDS.has(p.kind) || typeof p.text !== 'string') return undefined
  const tool = p.tool as { id?: unknown; name?: unknown } | undefined
  return {
    sessionId: p.sessionId,
    runId: p.runId,
    requestIndex: p.requestIndex,
    partIndex: p.partIndex,
    kind: p.kind as LivePart['kind'],
    text: p.text,
    seq: p.seq,
    at,
    ...(tool && typeof tool.id === 'string' && typeof tool.name === 'string' ? { tool: { id: tool.id, name: tool.name } } : {}),
  }
}

/** 一条会话里此刻有轮在跑的分支(根分支在前):补齐时逐条问 `inFlight({branchId})`。 */
function streamingBranches(fold: FoldedSession): string[] {
  const branches = new Set<string>()
  for (const message of fold.messages) {
    if (message.role === 'assistant' && message.status === 'streaming' && !message.deleted) branches.add(message.branchId)
  }
  return [...branches].sort((a, b) => Number(b === ROOT_BRANCH_ID) - Number(a === ROOT_BRANCH_ID))
}

export function createNextChatMachine(
  sessionId: string,
  registry: ChatRegistryHooks,
  deps: NextChatMachineDeps = {},
): NextChatMachine {
  const api = deps.api ?? (() => nextApi(sessionContract))
  const modelsApi = deps.models ?? (() => nextApi(modelsContract))
  const compareApi = deps.compare ?? (() => nextApi(modelCompareContract))
  const attachmentIo: AttachmentIo = deps.attachmentIo ?? { pathOf: filePathOf, mimeOf: fileMimeType, readBase64 }
  const raf = deps.raf ?? defaultRaf
  const now = deps.now ?? Date.now

  /* ── 这台机器的活状态(不是可渲染状态:屏幕要的是 compose 之后写进 store 的那几格)── */

  /** 折到手的会话(笔 11 起是几页拼起来的部分折账,见 `session-pages.ts`);undefined = 还没起过底。 */
  let fold: FoldedSession | undefined
  /** 手里那几页是按哪条分支取的、翻到哪了;与 `fold` 同生同灭(换一份折账就换它)。 */
  let cursor: PageCursor | undefined
  /** 那几页拉下来时折账里已有的分支(之后才开出来的分支借这份游标,判词在 `session-pages.ts`)。 */
  let knownAtPage: ReadonlySet<string> = new Set()
  /** 往上翻那一发在飞(同时只有一发;取工具结果要找那次调用时也走它)。 */
  let olderInFlight: Promise<boolean> | undefined
  /** 欠着一发:换到一条手里没有的分支,要先取它那一页(目标分支)。 */
  let branchWanted: string | undefined
  /** 取那一页的那一发在飞(目标分支;在飞时推屏不再欠第二发)。 */
  let branchLoading: string | undefined
  /** 起底 / `ledger` / 取页那一发在飞(同时只有一发)。在飞期间到的记录进 `pending`。 */
  let ledgerBusy = false
  /** `inFlight` 那一发在飞(同时只有一发)。在飞期间到的帧进 `backlog`。 */
  let askBusy = false
  /** 欠着一发 `ledger({after: lastSeq})`(跳号了 / 又接上了)。 */
  let needLedger = false
  /** 欠着一次 `inFlight`(块跳号了 / 又接上了 / 起底时正有一轮在跑)。 */
  let wantInFlight = false
  /** 停靠着又接上了:欠着的那两件先不做,等排到(`runDeferredCatchUp`)或被取回(`open`)。 */
  let deferred = false
  /** 攒着的记录(起底 / 补齐在飞,或者跳号之后等补齐)。排空之后剩下的一定在一个缺口之后。 */
  let pending: SealedSessionRecord[] = []
  /** 攒着的帧(问 `inFlight` 期间到的,或者跳号等着问的)。 */
  let backlog: ChunkFrame[] = []
  /** 等「这台机器把欠着的都做完」的人(`handleReconnect` / `runDeferredCatchUp` 交出去的那些 promise)。 */
  let idleWaiters: Array<() => void> = []
  /** 在飞表(键 `runId:请求:块`,按 seq 接)。 */
  const live = new LiveParts()
  /** 在跑的工具此刻的输出尾巴(按 `toolCallId`)。 */
  const tails = new ToolTails()
  /** 取回来的 blob(按哈希):正文自己排队取,工具结果展开时取。 */
  const blobBodies = new Map<string, BlobBody>()
  /** 取回来的截过的工具结果全文(按 `toolCallId`)。 */
  const fullOutputs = new Map<string, FullOutput>()
  /** 等着取的正文 blob(先来先取,同时一发)。 */
  let blobQueue: Ref[] = []
  const blobQueued = new Set<string>()
  let blobBusy = false
  let lastDelta: { messageId: string; at: number } | undefined
  let lastActivity: { messageId: string; at: number } | undefined
  /** 此刻在跑的那一轮(上一次 compose 摆出来的;停止的宽限提示按它判「收没收尾」)。 */
  let activeRunId: string | undefined
  /** 在屏上的那几轮(上一次 compose 摆出来的;权限卡只画这几轮的)。 */
  let shownRuns: ReadonlySet<string> = new Set()
  /** `session.pendingPermissions` 答回来的卡(按 requestId):「以后不问」那一颗的字只有它答得出。 */
  const askCards = new Map<string, PermissionCard>()
  /** 问过一次的卡(答回来了,或者问不到):问过之前不上车道(判词在 `permission-lane.ts` 头上)。 */
  const askChecked = new Set<string>()
  /** 在飞那一发问的是哪几张;undefined = 没有在飞的(同一会话同时一发)。 */
  let askCovering: ReadonlySet<string> | undefined
  /** 欠着一发:`permission/*` 记录到了,或者又接上了。 */
  let askWanted = false
  /** 答出去了、等 `permission/answered` 收尾的卡:requestId → 答了哪一下。 */
  const answering = new Map<string, PermissionResponse>()
  /** 想看的那条分支(起底时定,`showBranch` / 重试换它);undefined = 还没起过底。 */
  let wantBranch: string | undefined
  /** 屏上此刻摆的那条分支(想看的那条还没折进来时它还是上一条)。 */
  let shownBranch: string | undefined
  /** 重试那一发在飞(连点第二下是恒等)。 */
  let retrySending = false
  /** 重试回来了、新那一轮还没上屏:它在哪条分支、哪一轮。上屏那一帧撤。 */
  let retryTarget: { branchId: string; runId: string } | undefined
  let retryWatch: ReturnType<typeof setTimeout> | undefined
  /** overlay 里每一格发往哪条分支(重试那一格照旧发往那条)。 */
  const entryBranches = new Map<string, string>()
  /** 改了再发那一格带着原来那句的附件(按路径引用;重试那一格照旧带着)。 */
  const entryRefs = new Map<string, readonly { path: string }[]>()
  /** 屏上能改了再发 / 换几个模型对比的那几句的分叉点(上一次 compose 摆出来的,`foldedView` 的 `forkPoints`)。 */
  let forkPoints: ReadonlyMap<string, string | null> = new Map()
  /** 等一条刚开出来的分支折进手里的人(改了再发)。 */
  const branchWaiters = new Map<string, Array<() => void>>()
  /** 起底 / 补齐的防串号闸,也是 `dispose` 作废在飞回调的那一手。 */
  let openSeq = 0
  let opening: Promise<void> | undefined
  let pushScheduled = false
  let entrySeq = 0
  let abortWatch: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  const nextEntryId = () => `out-${(entrySeq += 1)}`

  /*
   * store 的工厂里定义、工厂外面用(与旧机器同一个写法):这几口要读上面那堆活状态,而它们的作用域
   * 就在这只函数里。工厂是同步跑完的,所以出了 `createStore` 那一句它一定填好了。
   */
  let internals: {
    load: () => Promise<void>
    onRecord: (record: SealedSessionRecord) => void
    onChunk: (payload: unknown) => void
    onToolOutput: (payload: unknown) => void
    onReconnect: () => Promise<void>
    defer: () => boolean
    runDeferred: () => Promise<void>
    fetchResult: (ref: PageResultReference) => void
    pageBack: () => Promise<boolean>
    tearDown: () => void
  } | undefined

  const store = createStore<ChatSourceState>()((set, get) => {
    function compose(): void {
      if (!fold || disposed) return
      const branchId = branchToShow(fold)
      const range = rangeOf(fold, branchId)
      const view = foldedView(fold, live.values(), { tails: tails.map, blobs: blobBodies, fullOutputs, branchId, ...(range ? { loaded: range } : {}) })
      noteShownBranch(fold, branchId)
      // 重试那一轮在它那条分支上上屏了:闩撤掉(与这一帧的消息同一次 `set`)。
      const retryLanded = retryTarget !== undefined && branchId === retryTarget.branchId && view.shownRuns.has(retryTarget.runId)
      if (retryLanded) {
        retryTarget = undefined
        clearRetryWatch()
      }
      const activeMessageId = view.activeMessageId
      // 活性读数按 runId 记(在飞块、工具尾巴都是);屏上那一条可能是拆开那一轮的最后一段(`<runId>#<请求号>`)。
      activeRunId = view.activeRunId
      shownRuns = view.shownRuns
      forkPoints = view.forkPoints
      for (const [branchId, waiters] of branchWaiters) {
        if (!(branchId in fold.branches)) continue
        branchWaiters.delete(branchId)
        for (const wake of waiters) wake()
      }
      const prevNotices = get().ledgerNotices
      // 车道与消息同一次 `set`:工具卡翻成「等授权」与卡出现是同一帧的事。
      const permissions = laneNow()
      set({
        status: 'ready',
        error: undefined,
        messages: view.messages,
        activeMessageId,
        // 活性读数只对此刻在跑的那一条成立(与旧机器同一条闸)。
        lastDeltaAt: activeRunId !== undefined && lastDelta?.messageId === activeRunId ? lastDelta.at : undefined,
        lastActivityAt: activeRunId !== undefined && lastActivity?.messageId === activeRunId ? lastActivity.at : undefined,
        overlay: reconcileOverlay(get().overlay, view.messages),
        // 逐条同一个对象就还交上一份(摆放每来一条记录重排一次,通知多半没变;聊天区按这一格的身份订阅)。
        ledgerNotices: prevNotices !== undefined && sameItems(prevNotices, view.ledgerNotices) ? prevNotices : view.ledgerNotices,
        permissions,
        retryHidden: fold.meta.channel !== undefined,
        // 已装载那一段之上还有没有更早的(这条分支的游标说;借来的游标与父分支同一句)。
        hasMoreBefore: range?.hasMoreBefore ?? false,
        ...(retryLanded ? { retryPending: undefined } : {}),
      })
      if (view.missingBlobs.length > 0) wantBlobs(view.missingBlobs)
      pumpAsks()
    }

    /** 这条分支在手里那几页上的游标:就是那一串页的,或者借得到的;借不到 = 手里没有它(要先取它那一页)。 */
    function rangeOf(current: FoldedSession, branchId: string): PageCursor | undefined {
      return cursor ? derivedCursor(current, cursor, branchId, knownAtPage) : undefined
    }

    /* ── 分支(笔 7)──────────────────────────────────────────────────── */

    /**
     * 这一帧摆哪条分支。想看的那条(起底时定:取的那一页是哪条分支就是哪条,见 `firstFold`)还没折进来就照旧摆手里那条
     * (一条不在折账里的分支摆出来是一屏空白);折进来了、但手里那几页借不到它的游标(它分叉之后的消息不在手里),
     * 照旧摆手里那条,并欠一发去取它那一页(笔 11,`loadBranchPage`)。
     */
    function branchToShow(current: FoldedSession): string {
      wantBranch ??= cursor?.branchId ?? ROOT_BRANCH_ID
      if (wantBranch in current.branches) {
        if (rangeOf(current, wantBranch)) return wantBranch
        if (branchWanted !== wantBranch && branchLoading !== wantBranch) {
          branchWanted = wantBranch
          // 推屏那一帧里不派活:排到这一帧之后(`pump` 自己看在飞的那一发)。
          queueMicrotask(pump)
        }
      }
      if (shownBranch !== undefined && shownBranch in current.branches && rangeOf(current, shownBranch)) return shownBranch
      return cursor?.branchId ?? ROOT_BRANCH_ID
    }

    /**
     * 屏上换了一条分支就本机记下。起底那一次只在这条会话真有分支时记 —— 一条没分过叉的会话没什么可记的,记了反而让它
     * 以后有了分支时打开不再落到最近有动静的那条。
     */
    function noteShownBranch(current: FoldedSession, branchId: string): void {
      if (branchId === shownBranch) return
      const first = shownBranch === undefined
      shownBranch = branchId
      if (!first || Object.keys(current.branches).length > 1) saveSessionBranch(sessionId, branchId)
    }

    function clearRetryWatch(): void {
      if (retryWatch) clearTimeout(retryWatch)
      retryWatch = undefined
    }

    /** 重试那一发的回音:应答回来了 → 换到新分支;新那一轮还没上屏就立闩、上保险丝。 */
    function retryAnswered(clickedId: string, answer: { branchId: string; runId: string }): void {
      retryTarget = answer
      wantBranch = answer.branchId
      compose()
      if (!retryTarget) return
      set({ retryPending: { messageId: clickedId, at: now() } })
      clearRetryWatch()
      retryWatch = setTimeout(() => {
        retryWatch = undefined
        if (disposed || get().retryPending?.messageId !== clickedId) return
        retryTarget = undefined
        set({ retryPending: undefined })
        notify({ level: 'warn', source: 'chat.retry', title: t('notify.retryStuck'), body: t('notify.retryStuckHint') })
      }, NEXT_RETRY_SETTLE_MS)
    }

    /** 重试没发出去:后端说「这条分支还有一轮在跑」/「带渠道的会话不能重试」时各说一句人话,别的照抄原话。 */
    function retryRefused(error: unknown): void {
      const code = (error as { code?: unknown } | null)?.code
      if (code === 'SESSION_RUNNING') {
        notify({ level: 'warn', source: 'chat.retry', title: t('notify.retryBusy') })
        return
      }
      if (code === 'CHANNEL_NO_BRANCH') {
        notify({ level: 'warn', source: 'chat.retry', title: t('chat.nextRetryChannel') })
        return
      }
      const failure = messageOf(error)
      notify({ level: 'error', source: 'chat.retry', title: t('notify.retryFailed'), body: failure, detail: failure })
    }

    /* ── 改了再发、换几个模型对比(10-26)────────────────────────────────── */

    /** 一条刚开出来的分支折进手里(或到点)才 resolve:换过去之前等它,免得改过的那一句先画在原来那条分支的末尾。 */
    function whenBranchFolded(branchId: string): Promise<void> {
      if (!fold || branchId in fold.branches) return Promise.resolve()
      return new Promise((resolve) => {
        const wake = (): void => {
          clearTimeout(timer)
          const rest = (branchWaiters.get(branchId) ?? []).filter((one) => one !== wake)
          if (rest.length > 0) branchWaiters.set(branchId, rest)
          else branchWaiters.delete(branchId)
          resolve()
        }
        const timer = setTimeout(wake, NEXT_EDIT_BRANCH_WAIT_MS)
        branchWaiters.set(branchId, [...(branchWaiters.get(branchId) ?? []), wake])
      })
    }

    /**
     * 这一句的分叉点(它之前那条消息的 id,会话开头是 null)。它是已装载那一段的第一句、之前那条在更早那一页时先往上翻,翻到
     * 摆得出它为止;翻不到(或这一句本来就不能改了再发)答 undefined。
     */
    async function forkPointOf(messageId: string): Promise<string | null | undefined> {
      for (let hunted = 0; ; hunted += 1) {
        if (forkPoints.has(messageId)) return forkPoints.get(messageId)
        if (hunted >= NEXT_PAGE_HUNT_LIMIT || disposed || !(await pageBack())) return undefined
      }
    }

    /** 这一句此刻能不能从它那里重来:有这句、这条会话没接渠道、这条分支没在跑。挡住时说一句(`busyKey`)、答 undefined。 */
    function turnSource(messageId: string, busyKey: MessageKey): FoldedUserMessage | undefined {
      if (!sessionId || !fold || disposed) return undefined
      if (get().retryHidden) return undefined
      if (selectEngineBusy(get())) {
        notify({ level: 'warn', source: 'chat.branch', title: t(busyKey) })
        return undefined
      }
      const source = fold.messages.find((message) => message.id === messageId)
      return source?.role === 'user' && !source.deleted ? source : undefined
    }

    /** 开分支 / 起对比被后端拒了:这条分支还有一轮在跑、接渠道的会话各说一句人话,别的照抄后端原话。 */
    function branchRefused(error: unknown, busyKey: MessageKey, failedKey: MessageKey): void {
      const code = (error as { code?: unknown } | null)?.code
      if (code === 'SESSION_RUNNING') {
        notify({ level: 'warn', source: 'chat.branch', title: t(busyKey) })
        return
      }
      if (code === 'CHANNEL_NO_BRANCH') {
        notify({ level: 'warn', source: 'chat.branch', title: t('chat.edit.channel') })
        return
      }
      const failure = messageOf(error)
      notify({ level: 'error', source: 'chat.branch', title: t(failedKey), body: failure, detail: failure })
    }

    /**
     * **改了再发**:从这一句之前那条开一条分支(会话开头是 null,契约 `session.branch`),等它折进手里,换过去,再像发一句新话那样
     * 挂一格 overlay、发进那条分支 —— 认领、失败重试、气泡都是发送那一套。原来那一句的附件按路径原样带上。
     */
    async function editTurn(messageId: string, text: string): Promise<boolean> {
      const body = text.trim()
      const source = body ? turnSource(messageId, 'chat.edit.busy') : undefined
      if (!source) return false
      const fromMessageId = await forkPointOf(messageId)
      if (fromMessageId === undefined || disposed) return false
      let branchId: string
      try {
        branchId = (await (await api()).commands.branch({ sessionId, fromMessageId })).branchId
      } catch (error) {
        if (!disposed) branchRefused(error, 'chat.edit.busy', 'notify.editFailed')
        return false
      }
      await whenBranchFolded(branchId)
      if (disposed) return false
      wantBranch = branchId
      const refs = source.attachments.map((attachment) => ({ path: attachment.path }))
      const entry: PendingSend = {
        id: nextEntryId(),
        kind: 'pending',
        messageId: crypto.randomUUID(),
        text: body,
        attachments: refs.length,
        status: 'sending',
        seenUserIds: userMessageIds(get().messages),
      }
      entryBranches.set(entry.id, branchId)
      if (refs.length > 0) entryRefs.set(entry.id, refs)
      set((prev) => ({ overlay: [...prev.overlay, entry], sentTick: prev.sentTick + 1 }))
      compose()
      void dispatch(entry.id, body, entry.messageId)
      return true
    }

    /**
     * **换几个模型对比**:这一句的原话交给每个模型各答一遍(契约 `modelCompare.start`,分叉点是它之前那条)。起成了屏幕不动 ——
     * 各家的分支与对比卡从账本里那三条记录折出来(`ext-view-model-compare.ts`)。这一句是一枚引用(超过 64KB)而全文还没取回来时不起。
     */
    async function compareTurn(messageId: string, models: readonly { providerId: string; modelId: string }[]): Promise<boolean> {
      const source = models.length >= 2 ? turnSource(messageId, 'chat.compare.busy') : undefined
      if (!source) return false
      const content = source.content
      const blob = typeof content === 'string' ? undefined : blobBodies.get(content.ref.hash)
      const prompt = typeof content === 'string' ? content : blob && 'text' in blob ? blob.text : ''
      if (!prompt.trim()) return false
      const fromMessageId = await forkPointOf(messageId)
      if (fromMessageId === undefined || disposed) return false
      try {
        await (await compareApi()).commands.start({ sessionId, prompt, models: models.map((model) => ({ providerId: model.providerId, modelId: model.modelId })), fromMessageId })
        return true
      } catch (error) {
        if (!disposed) branchRefused(error, 'chat.compare.busy', 'notify.compareFailed')
        return false
      }
    }

    function schedulePush(): void {
      if (pushScheduled) return
      pushScheduled = true
      raf(() => {
        pushScheduled = false
        if (disposed) return
        try {
          compose()
        } catch {
          // 纪律:组合失败永不抛进渲染路径,保持上一份。
        }
      })
    }

    function markActivity(runId: string, delta: boolean): void {
      const at = now()
      if (delta) lastDelta = { messageId: runId, at }
      lastActivity = { messageId: runId, at }
    }

    /* ── 大内容 ────────────────────────────────────────────────────────── */

    /** 正文里还没到手的那几份排进队;队空着就起一发(让出这一帧:首屏先画占位)。 */
    function wantBlobs(refs: readonly Ref[]): void {
      for (const ref of refs) {
        if (blobBodies.has(ref.hash) || blobQueued.has(ref.hash)) continue
        blobQueued.add(ref.hash)
        blobQueue.push(ref)
      }
      if (!blobBusy && blobQueue.length > 0) {
        blobBusy = true
        setTimeout(() => void fetchNextBlob(), 0)
      }
    }

    async function fetchNextBlob(): Promise<void> {
      const ref = blobQueue.shift()
      if (!ref || disposed) {
        blobBusy = false
        return
      }
      const token = openSeq
      let body: BlobBody
      try {
        body = await readBlob(ref.hash)
      } catch {
        body = { failed: true }
      }
      if (token !== openSeq || disposed) return
      blobBodies.set(ref.hash, body)
      blobQueued.delete(ref.hash)
      schedulePush()
      if (blobQueue.length > 0) setTimeout(() => void fetchNextBlob(), 0)
      else blobBusy = false
    }

    async function readBlob(hash: string): Promise<BlobBody> {
      const client = await api()
      const got = await client.queries.blob({ sessionId, hash })
      return 'text' in got ? { text: got.text } : { base64: got.base64, mime: got.mime }
    }

    /** 取件进度那一格:`undefined` = 撤掉(取到了,或不用取了)。 */
    function markToolResult(key: string, state: 'loading' | 'failed' | undefined): void {
      const prev = get().toolResults
      if (state === undefined) {
        if (!(key in prev)) return
        const next = { ...prev }
        delete next[key]
        set({ toolResults: Object.keys(next).length === 0 ? NO_TOOL_RESULT_FETCHES : next })
        return
      }
      if (prev[key] !== state) set({ toolResults: { ...prev, [key]: state } })
    }

    /**
     * 展开了一张结果还没到手的卡(`ToolDrawer` 挂载那一刻)。幂等:在飞的不重发,到手了的当场返回;上一次取不到的
     * 再取一次。从哪取由折账说(那次调用的结果是 blob 引用就 `session.blob`,截过就 `session.toolOutput`),不看引用上的
     * 那枚 `hash`(那是缓存键)。
     */
    function fetchResult(ref: PageResultReference): void {
      if (!sessionId || !fold || disposed) return
      const key = pageResultKey(ref)
      if (get().toolResults[key] === 'loading') return
      const part = toolPartOf(fold, ref.toolCallId)
      if (!part) {
        // 那次调用所在的消息不在手里:先往上翻、把那一页拉上来再取(`huntCall`);上面没有了就是没有这次调用。
        if (cursor?.hasMoreBefore) void huntCall(ref, key)
        return
      }
      const result = part.status === 'done' ? part.result : undefined
      if (!result) return
      const blobRef = 'ref' in result ? result.ref : typeof result.text === 'string' ? undefined : result.text.ref
      if (!blobRef && !('text' in result && result.fullBytes !== undefined)) return
      if (blobRef) {
        const held = blobBodies.get(blobRef.hash)
        if (held && !('failed' in held)) return
        blobBodies.delete(blobRef.hash)
      } else if (fullOutputs.has(ref.toolCallId)) {
        return
      }
      const token = openSeq
      markToolResult(key, 'loading')
      void (async () => {
        try {
          if (blobRef) {
            const body = await readBlob(blobRef.hash)
            if (token !== openSeq || disposed) return
            // 取到的是二进制而它又不是图片:屏上没有画法,照「读不到」说(与旧机器的大结果同一句)。
            if ('base64' in body && !body.mime?.startsWith('image/')) {
              markToolResult(key, 'failed')
              return
            }
            blobBodies.set(blobRef.hash, body)
          } else {
            const client = await api()
            const got = await client.queries.toolOutput({ sessionId, callId: ref.toolCallId })
            if (token !== openSeq || disposed) return
            fullOutputs.set(ref.toolCallId, 'text' in got ? { text: got.text } : { cleared: true })
          }
          // 先换消息、再撤进度那一格:同一拍里两件事,抽屉不会先看到一帧「展开时取」。
          compose()
          markToolResult(key, undefined)
        } catch {
          if (token !== openSeq || disposed) return
          markToolResult(key, 'failed')
        }
      })()
    }

    /* ── 权限卡(笔 10)────────────────────────────────────────────────── */

    /** 此刻的车道(上一条车道没变就还是它)。顺手扔掉折账里已经答掉的那几张的账外事实。 */
    function laneNow(): Readonly<Record<string, PermissionAsk>> {
      if (!fold) return NO_PERMISSION_ASKS
      for (const permission of fold.permissions) {
        if (permission.decision === null) continue
        askCards.delete(permission.requestId)
        askChecked.delete(permission.requestId)
        answering.delete(permission.requestId)
      }
      return permissionLane(fold.permissions, shownRuns, { cards: askCards, checked: askChecked, answering }, get().permissions)
    }

    /** 只换车道那一格(答卡、问回来):当场写,不等推屏那一帧 —— 点下去的那一帧卡就得变。 */
    function publishLane(): void {
      if (!fold || disposed) return
      const permissions = laneNow()
      if (permissions !== get().permissions) set({ permissions })
    }

    /**
     * 要不要问一次 `pendingPermissions`:折账里有在等的卡,而且欠着一发(`permission/*` 记录到了 / 又接上了),或者有
     * 一张还没问过、也不在在飞那一发里。同时只有一发;在飞时什么都不做,回来再判一次。停靠着又接上了、还没排到补齐的
     * 那台先不问(补完账本推屏那一帧再判)。
     */
    function pumpAsks(): void {
      if (!fold || disposed || deferred || askCovering !== undefined) return
      const waiting = waitingPermissions(fold.permissions)
      if (waiting.length === 0) {
        askWanted = false
        return
      }
      const unasked = waiting.some((p) => !askCards.has(p.requestId) && !askChecked.has(p.requestId))
      if (!askWanted && !unasked) return
      askWanted = false
      void lookUpAsks(new Set(waiting.map((p) => p.requestId)))
    }

    /** 问一次。答回来的卡记下;问的那几张不论答没答到都算问过(问不到的照旧画,只是没有「以后不问」那一颗)。 */
    async function lookUpAsks(covering: ReadonlySet<string>): Promise<void> {
      const token = openSeq
      askCovering = covering
      try {
        const client = await api()
        const cards = await client.queries.pendingPermissions({ sessionId })
        if (token !== openSeq || disposed) return
        for (const card of cards) askCards.set(card.requestId, card)
      } catch {
        // 问不到:落到下面照样算问过。
      } finally {
        if (token === openSeq && !disposed) {
          for (const requestId of covering) askChecked.add(requestId)
          askCovering = undefined
          publishLane()
          pumpAsks()
        }
      }
    }

    /* ── 记录 ──────────────────────────────────────────────────────────── */

    function hold(record: SealedSessionRecord): void {
      pending.push(record)
      if (pending.length > PENDING_RECORD_CAP) pending.shift()
    }

    /**
     * 正好接上的那一条折进去:撤掉它说的在飞块。「这条会话一轮跑完了」经注册表广播(改动面据此重问一次 git)——
     * 只认增量折进来的 `run/end`(活的、补齐补回来的、排空的);整份 `get` 里带着的那些不喊。
     */
    function foldIn(record: SealedSessionRecord): void {
      fold = foldRecord(fold!, record)
      live.retire(record)
      tails.retire(record)
      if (record.type === 'run/end') registry.announceRunEnded(sessionId)
      // 权限记录到了:对一次账(问的那一发在推屏那一帧派,见 `pumpAsks`)。
      if (record.type.startsWith('permission/')) askWanted = true
    }

    /** 攒着的按 seq 排空:不大于 `lastSeq` 的丢、正好接上的折,剩下的(在一个缺口之后)留着。 */
    function drainPending(): void {
      if (!fold || pending.length === 0) return
      const sorted = [...pending].sort((a, b) => a.seq - b.seq)
      const rest: SealedSessionRecord[] = []
      for (const record of sorted) {
        if (record.seq <= fold.lastSeq || record.seq === rest.at(-1)?.seq) continue
        if (rest.length === 0 && record.seq === fold.lastSeq + 1) foldIn(record)
        else rest.push(record)
      }
      pending = rest
    }

    /** `ledger({after})` 的应答按 seq 折进去。答「接得上」:应答自己没有缺口、第一条正好接着 `lastSeq`。 */
    function foldLedger(records: readonly SealedSessionRecord[]): boolean {
      for (const record of [...records].sort((a, b) => a.seq - b.seq)) {
        if (record.seq <= fold!.lastSeq) continue
        if (record.seq !== fold!.lastSeq + 1) return false
        foldIn(record)
      }
      return true
    }

    /* ── 按页取(笔 11)──────────────────────────────────────────────────── */

    /** 一页(`session.page`;根分支不带 `branchId`,与发送同一个口径)。 */
    async function fetchPage(branchId: string, options: { readonly before?: string; readonly limit?: number } = {}): Promise<SessionPage> {
      const client = await api()
      return client.queries.page({
        sessionId,
        ...(branchId !== ROOT_BRANCH_ID ? { branchId } : {}),
        ...(options.before ? { before: options.before } : {}),
        limit: options.limit ?? NEXT_PAGE_LIMIT,
      })
    }

    /**
     * 换上一份新的几页:折账、游标、那时已有的分支一起换;撤掉折账能确认落过账的块,排空攒着的记录。答 `'gap'` =
     * 排空之后仍跳号。
     */
    function adoptPages(next: FoldedSession, nextCursor: PageCursor): 'ok' | 'gap' {
      fold = next
      cursor = nextCursor
      knownAtPage = new Set(Object.keys(next.branches))
      live.pruneAgainst(next)
      tails.pruneAgainst(next)
      drainPending()
      return pending.length > 0 ? 'gap' : 'ok'
    }

    /**
     * 一条分支最新那一页,再往上翻、直到盖住 `cover` 那条消息(或翻到头、或翻满 `NEXT_PAGE_HUNT_LIMIT` 页)——
     * 重取时屏上已有的那一截不缩(律②)。作废了答 undefined。
     */
    async function fetchPages(token: number, branchId: string, cover?: string): Promise<{ fold: FoldedSession; cursor: PageCursor } | undefined> {
      const first = await fetchPage(branchId)
      if (token !== openSeq || disposed) return undefined
      let merged = first.fold
      let at = cursorOf(first)
      for (let hunted = 0; cover !== undefined && hunted < NEXT_PAGE_HUNT_LIMIT; hunted += 1) {
        if (merged.messages.some((m) => m.id === cover) || !at.hasMoreBefore || !at.before) break
        const older = await fetchPage(at.branchId, { before: at.before })
        if (token !== openSeq || disposed) return undefined
        merged = mergeOlderPage(merged, older.fold)
        at = withOlder(at, older)
      }
      return { fold: merged, cursor: at }
    }

    /**
     * 打开时取的那一页(判词在文件头「取数与增量」1):本机记着的那条分支(后来没了就退到根分支);没记过而会话分过叉,
     * 每条分支再取一页最新的一轮,落在最近有动静的那条。作废了答 undefined。
     */
    async function openingPage(token: number): Promise<SessionPage | undefined> {
      const remembered = readSessionBranch(sessionId)
      if (remembered !== undefined && remembered !== ROOT_BRANCH_ID) {
        try {
          const page = await fetchPage(remembered)
          return token === openSeq && !disposed ? page : undefined
        } catch (error) {
          if ((error as { code?: unknown } | null)?.code !== 'BRANCH_NOT_FOUND') throw error
        }
      }
      const root = await fetchPage(ROOT_BRANCH_ID)
      if (token !== openSeq || disposed) return undefined
      const others = Object.keys(root.fold.branches).filter((id) => id !== ROOT_BRANCH_ID)
      if (remembered !== undefined || others.length === 0) return root
      const probes = [root]
      for (const branchId of others) {
        probes.push(await fetchPage(branchId, { limit: 1 }))
        if (token !== openSeq || disposed) return undefined
      }
      const latest = latestBranchAmong(probes, ROOT_BRANCH_ID)
      if (latest === ROOT_BRANCH_ID) return root
      const page = await fetchPage(latest)
      return token === openSeq && !disposed ? page : undefined
    }

    /** 手里那串页那条分支上最早的那一条(重取时要盖住它)。 */
    function oldestHeld(): string | undefined {
      if (!fold || !cursor) return undefined
      const onBranch = onChain(cursor.chain)
      return fold.messages.find((message) => !message.deleted && onBranch(message))?.id
    }

    /**
     * **往上翻一页**(判词在文件头 2b):按游标取更早的那一页、拼到手里那份前面。同时只有一发(在飞时调用者共享那一发);
     * 作废了、或者等它回来时手里那串页换了(换分支、重取),这一页丢掉、答 false。取不到也答 false,一格不动。
     */
    function pageBack(): Promise<boolean> {
      if (olderInFlight) return olderInFlight
      const at = cursor
      if (!fold || disposed || !at?.hasMoreBefore || !at.before) return Promise.resolve(false)
      const before = at.before
      const token = openSeq
      set({ loadingOlder: true })
      olderInFlight = (async () => {
        try {
          const page = await fetchPage(at.branchId, { before })
          if (token !== openSeq || disposed || !fold || cursor !== at) return false
          fold = mergeOlderPage(fold, page.fold)
          cursor = withOlder(at, page)
          // 「刚刚往前接了一页」与新的那几条同一次推屏(聊天区拿它当扩窗补偿的触发沿)。
          set((prev) => ({ olderTick: prev.olderTick + 1 }))
          compose()
          return true
        } catch {
          // 取不到就一格不动:顶端那行读数回到「还有更早的」,人再翻一次就是再发一次(律②)。
          return false
        } finally {
          // 同时只有一发,所以收尾就是撤掉在飞那一格(作废了的那一发不碰新的那一程)。
          if (token === openSeq && !disposed) {
            olderInFlight = undefined
            set({ loadingOlder: false })
          }
        }
      })()
      return olderInFlight
    }

    /**
     * 那次调用所在的消息不在手里(笔 6a 交回、笔 11 补上):往上一页页翻,直到它在手里、或者翻到头;找到了照常取,
     * 翻到头还没有就是读不到。取件那一格整段挂着「在取」。
     */
    async function huntCall(ref: PageResultReference, key: string): Promise<void> {
      const token = openSeq
      markToolResult(key, 'loading')
      while (token === openSeq && !disposed && fold && !toolPartOf(fold, ref.toolCallId) && cursor?.hasMoreBefore) {
        if (!(await pageBack())) break
      }
      if (token !== openSeq || disposed) return
      markToolResult(key, undefined)
      if (fold && toolPartOf(fold, ref.toolCallId)) fetchResult(ref)
      else markToolResult(key, 'failed')
    }

    /**
     * 换到一条手里没有的分支:取它那一页、换掉手里那份(屏上一直摆原来那条,换上那一帧才换;`branchToShow`)。等它回来时
     * 人又换了一条:这一页照样换上(它是一份新鲜的折账),摆哪条由 `branchToShow` 再判。取不到就退回原来那条、说一句。
     */
    async function loadBranchPage(branchId: string): Promise<void> {
      const token = openSeq
      ledgerBusy = true
      try {
        const page = await fetchPage(branchId)
        if (token !== openSeq || disposed) return
        const outcome = adoptPages(page.fold, cursorOf(page))
        if (outcome === 'gap') needLedger = true
        if (streamingBranches(fold!).length > 0) wantInFlight = true
        compose()
      } catch (error) {
        if (token !== openSeq || disposed) return
        if (wantBranch === branchId) wantBranch = shownBranch
        const failure = messageOf(error)
        notify({ level: 'warn', source: 'chat.branch', title: t('chat.branch.loadFailed'), body: failure, detail: failure })
      } finally {
        if (token === openSeq && !disposed) {
          branchLoading = undefined
          ledgerBusy = false
          pump()
        }
      }
    }

    /** 起底:取那一页(`openingPage`),换上。正有一轮在跑就再问一次 `inFlight`;排空之后仍跳号就补一发 `ledger`。 */
    async function firstFold(): Promise<void> {
      const token = openSeq
      ledgerBusy = true
      try {
        const page = await openingPage(token)
        if (!page) return
        const outcome = adoptPages(page.fold, cursorOf(page))
        if (outcome === 'gap') needLedger = true
        wantBranch = page.branchId
        if (streamingBranches(fold!).length > 0) wantInFlight = true
        compose()
      } catch (error) {
        if (token !== openSeq || disposed) return
        // 读不到:那句原话上屏,手里那份(若有)留着(律②:错误与旧数据共存)。
        set({ status: 'error', error: messageOf(error) })
      } finally {
        if (token === openSeq && !disposed) {
          ledgerBusy = false
          pump()
        }
      }
    }

    /**
     * **按 seq 补齐**:`ledger({after: lastSeq})`,连同在飞期间攒着的按序排空。
     *  · 接上了、也没有剩下的缺口 → 完事;
     *  · 接上了、还剩缺口、但这一发让 `lastSeq` 前进了 → 再补一发(还是同时只有一发);
     *  · 应答自己接不上(账本被别处改写),或者一步都没前进 → **重取那几页**(笔 11:不在几十 MB 上整份读;最新那一页起
     *    往上翻到盖住手里最早那一条,`fetchPages`);重取之后还跳号就不在一份迟到的应答上转圈,剩下的丢掉,等下一条记录
     *    再撞。重取之后在跑的轮再问一次 `inFlight`(折账里没有块号)。
     */
    async function catchUpLedger(): Promise<void> {
      const token = openSeq
      ledgerBusy = true
      const base = fold!.lastSeq
      try {
        const client = await api()
        const { records } = await client.queries.ledger({ sessionId, after: base })
        if (token !== openSeq || disposed || !fold) return
        const connected = foldLedger(records)
        drainPending()
        if (connected && (pending.length === 0 || fold.lastSeq > base)) {
          if (pending.length > 0) needLedger = true
          compose()
          return
        }
        const refetched = await fetchPages(token, cursor?.branchId ?? ROOT_BRANCH_ID, oldestHeld())
        if (!refetched) return
        const outcome = adoptPages(refetched.fold, refetched.cursor)
        if (outcome === 'gap') pending = []
        if (streamingBranches(fold!).length > 0) wantInFlight = true
        compose()
      } catch (error) {
        if (token !== openSeq || disposed) return
        set({ status: 'error', error: messageOf(error) })
      } finally {
        if (token === openSeq && !disposed) {
          ledgerBusy = false
          pump()
        }
      }
    }

    /* ── 在飞的块 ──────────────────────────────────────────────────────── */

    /**
     * 一帧按 seq 进在飞表。`listed` 给了 = 这是问完 `inFlight` 之后排空攒着的那批:刚拿到的那一份就是后端那一刻的
     * 真相,这时还跳号的帧(那一块已经收尾、或者它那一轮还没进折账)不再追问,丢掉,手里那截字等 `part/end` 换。
     */
    function takeChunk(frame: ChunkFrame, listed: ReadonlySet<string> | undefined): void {
      const verdict = live.chunk(frame)
      if (verdict === 'applied') {
        markActivity(frame.runId, frame.kind === 'text' || frame.kind === 'reasoning')
        schedulePush()
        return
      }
      if (verdict !== 'gap' || listed) return
      stash(frame)
      wantInFlight = true
      pump()
    }

    function stash(frame: ChunkFrame): void {
      backlog.push(frame)
      if (backlog.length > CHUNK_BACKLOG_CAP) backlog.shift()
    }

    /**
     * 问 `inFlight`:这条会话里有轮在跑的每条分支各问一次,列着的块换成后端那一份(没列着的留着,`live-parts.ts`
     * 头上那条),再把攒着的帧按序排空。问不到就只排空 —— 手里的字留着,跳号的那几帧等 `part/end` 换。
     */
    async function askInFlight(): Promise<void> {
      const token = openSeq
      askBusy = true
      const listed = new Set<string>()
      const branches = streamingBranches(fold!)
      try {
        const client = await api()
        for (const branchId of branches) {
          const answer = await client.queries.inFlight({ sessionId, branchId })
          if (token !== openSeq || disposed) return
          for (const key of live.adopt(answer)) {
            listed.add(key)
            const part = live.get(key)
            if (part) markActivity(part.runId, part.kind === 'text' || part.kind === 'reasoning')
          }
        }
      } catch {
        // 问不到:落到下面照常排空。
      } finally {
        if (token === openSeq && !disposed) {
          askBusy = false
          const frames = backlog
          backlog = []
          for (const frame of frames) takeChunk(frame, listed)
          schedulePush()
          pump()
        }
      }
    }

    /*
     * ── 状态机:谁触发 → 做什么(一张表,`pump` 是唯一的派活处)──────────────────────────
     *
     * | 收到 | 做什么 |
     * |---|---|
     * | 记录,`seq ≤ lastSeq` | 丢 |
     * | 记录,`seq = lastSeq + 1`,没有一发在飞 | 折进去、撤它说的在飞块、排空攒着的、按帧推屏 |
     * | 记录,跳号 | 攒着,欠一发 `ledger({after})` |
     * | 记录,`ledger` / `get` 在飞 | 攒着(回来按序排空) |
     * | `ledger` 回来 | 折应答 + 排空;还剩缺口且前进了 → 再欠一发;接不上 / 没前进 → 整份 `get` |
     * | 帧,接上 / 不大于已知 / 已落账 | 接 / 丢 / 丢 |
     * | 帧,跳号 | 攒着,欠一次 `inFlight` |
     * | 帧,`inFlight` 在飞 | 攒着(回来按序排空,跳号的不再追问) |
     * | 又接上了(在册) | 欠一发 `ledger` 与一次 `inFlight`,当场做 |
     * | 又接上了(停靠) | 同上,但先 `deferred`:只攒不发,等排到或被取回 |
     *
     * 两件欠账一次只派一件、先 `ledger` 后 `inFlight`(补完账本才知道哪几条分支还在跑);都还清了叫醒等着的人。
     */
    function pump(): void {
      if (disposed) {
        settleIdle()
        return
      }
      if (fold && !deferred && !ledgerBusy && !askBusy) {
        // 换分支那一页最先:它是一份新鲜的折账,欠着的 `ledger` 回来之后照样排空(`adoptPages`)。
        if (branchWanted !== undefined) {
          const target = branchWanted
          branchWanted = undefined
          branchLoading = target
          void loadBranchPage(target)
          return
        }
        if (needLedger) {
          needLedger = false
          void catchUpLedger()
          return
        }
        if (wantInFlight) {
          wantInFlight = false
          void askInFlight()
          return
        }
      }
      settleIdle()
    }

    function isIdle(): boolean {
      if (disposed) return true
      if (ledgerBusy || askBusy) return false
      return !fold || deferred || (!needLedger && !wantInFlight && branchWanted === undefined)
    }

    function settleIdle(): void {
      if (!isIdle() || idleWaiters.length === 0) return
      const waiters = idleWaiters
      idleWaiters = []
      for (const wake of waiters) wake()
    }

    function whenIdle(): Promise<void> {
      if (isIdle()) return Promise.resolve()
      return new Promise((resolve) => idleWaiters.push(resolve))
    }

    /* ── 起底 ──────────────────────────────────────────────────────────── */

    async function runLoad(): Promise<void> {
      if (disposed) return
      if (!sessionId) {
        // 没有会话 = 没什么可折的。这台机器恒 idle,屏幕上是那句空态。
        if (get().status === 'idle' && get().messages.length === 0) return
        set({ status: 'idle', error: undefined, messages: [], activeMessageId: undefined, lastDeltaAt: undefined, lastActivityAt: undefined })
        return
      }
      if (fold) {
        // 停靠着又接上过、还没排到:被取回来了就当场补(在册的机器不排队)。
        if (deferred) {
          deferred = false
          pump()
        }
        return
      }
      const token = openSeq
      if (get().messages.length === 0) set({ status: 'loading', error: undefined })
      await registry.ensureSubscribed()
      if (token !== openSeq || disposed) return
      await firstFold()
    }

    /** 起底(幂等;在飞的那一次由所有调用者共享)。首屏的两条边在这里宣布(与旧机器同一处)。 */
    function load(): Promise<void> {
      if (opening) return opening
      markFirstScreenPending(sessionId)
      const started = runLoad()
      opening = started
      void started.finally(() => {
        if (opening === started) opening = undefined
        markFirstScreenLanded(sessionId)
      })
      return started
    }

    /* ── 进料口 ────────────────────────────────────────────────────────── */

    function onRecord(record: SealedSessionRecord): void {
      if (disposed) return
      if (!fold) {
        // 起底在飞:攒着,回来排空。没人起底(只是被持有着)就不攒 —— 起底时整份里都有。
        if (opening || ledgerBusy) hold(record)
        return
      }
      if (ledgerBusy) {
        hold(record)
        return
      }
      if (record.seq <= fold.lastSeq) return
      if (record.seq !== fold.lastSeq + 1) {
        hold(record)
        needLedger = true
        pump()
        return
      }
      foldIn(record)
      drainPending()
      schedulePush()
    }

    function onChunk(payload: unknown): void {
      if (disposed) return
      const frame = chunkOf(payload, now())
      if (!frame || frame.sessionId !== sessionId) return
      if (askBusy) {
        stash(frame)
        return
      }
      takeChunk(frame, undefined)
    }

    /** 一批工具输出:进尾巴表,接上了就按帧推屏(起底之前收下的,起底之后一起画)。 */
    function onToolOutput(payload: unknown): void {
      if (disposed) return
      const frame = toolOutputOf(payload)
      if (!frame || frame.sessionId !== sessionId) return
      if (!tails.push(frame, now())) return
      markActivity(frame.runId, false)
      schedulePush()
    }

    /** 又接上了(在册):欠一发 `ledger` 与一次 `inFlight`,当场做;没起过底时等起底那一发回来再做。 */
    function onReconnect(): Promise<void> {
      if (disposed || (!fold && !opening)) return Promise.resolve()
      needLedger = true
      wantInFlight = true
      // 断线期间问不到的卡这一次补上「以后不问」那一颗(补完账本、推屏那一帧派)。
      askWanted = true
      deferred = false
      pump()
      return opening ? opening.then(whenIdle) : whenIdle()
    }

    /** 又接上了(停靠):正在补(或起底还在飞)就并进去,答 false,不用排队;闲着就先只攒着,答 true,排队。 */
    function defer(): boolean {
      if (disposed || (!fold && !opening)) return false
      needLedger = true
      wantInFlight = true
      askWanted = true
      if (!fold || ledgerBusy || askBusy) return false
      deferred = true
      return true
    }

    /** 排到它了。还欠着就补;排到之前被取回来补过了(`deferred` 已经清掉)就当场 resolve。 */
    function runDeferred(): Promise<void> {
      if (disposed || !deferred) return whenIdle()
      deferred = false
      pump()
      return whenIdle()
    }

    /**
     * 真发送 —— 成败都落在那一格 overlay 上,认领由 `reconcileOverlay` 负责(按 `messageId`)。
     *
     * 附件(笔 9,判词在 `attachments-next.ts`):@ 出来的文件与拖 / 选进来、宿主答得出路径的文件按 `{path}` 引用,
     * 粘贴的截图这类交字节。带图片或 PDF 时先问一次会话的模型卡(`session.environment` 说用哪一型,`models.list` 说它
     * 收不收得了),收不了就当场说一句、不发;问不到就照发,让后端判。
     */
    async function dispatch(entryId: string, text: string, messageId: string | undefined, segments?: PendingSend['segments'], files?: readonly File[]): Promise<void> {
      // 发往按下发送那一刻屏上那条分支(根分支不带 —— 契约里不给就是根分支)。
      const branchId = entryBranches.get(entryId) ?? shownBranch ?? ROOT_BRANCH_ID
      try {
        const client = await api()
        const attachments = await outgoingAttachments(segments, files, attachmentIo)
        const refused = needsModelInputs(attachments) ? await refusedForModel(client, attachments) : undefined
        if (refused) {
          failEntry(entryId, t('chat.nextAttachmentRefused', { name: refused.name }))
          return
        }
        const inputs = [...attachments.map((attachment) => attachment.input), ...(entryRefs.get(entryId) ?? [])]
        await client.commands.send({
          sessionId,
          text,
          ...(messageId ? { messageId } : {}),
          ...(branchId !== ROOT_BRANCH_ID ? { branchId } : {}),
          ...(inputs.length > 0 ? { attachments: inputs } : {}),
        })
      } catch (error) {
        // 附件那几种具名错误换一句人话;别的(`SESSION_NOT_FOUND` …)的 message 就是后端那句原话。
        failEntry(entryId, sendFailureText(error))
      }
    }

    /** 会话此刻的模型收不了的第一件附件;问不到模型卡(连不上、目录里没这一型)= undefined,照发。 */
    async function refusedForModel(client: ContractClient<SessionContract>, attachments: readonly OutgoingAttachment[]): Promise<OutgoingAttachment | undefined> {
      let inputs: ModelInputs | undefined
      try {
        const environment = await client.queries.environment({ sessionId })
        const list = await (await modelsApi()).queries.list({ providerId: environment.providerId, spaceId: environment.spaceId })
        inputs = list.models.find((model) => model.providerId === environment.providerId && model.id === environment.modelId)?.inputs
      } catch {
        inputs = undefined
      }
      return inputs ? refusedByModel(attachments, inputs) : undefined
    }

    function failEntry(entryId: string, error: string): void {
      if (disposed) return
      set((prev) => ({
        overlay: prev.overlay.map((entry) =>
          entry.kind === 'pending' && entry.id === entryId ? { ...entry, status: 'failed' as const, error } : entry,
        ),
      }))
      // 兜底的一声(与旧机器同):发失败的那一刻人可能已经切走了,气泡里那条重试条不在眼前。
      notify({ level: 'error', source: 'chat.send', title: t('notify.sendFailed'), body: error, detail: error })
    }

    function tearDown(): void {
      if (disposed) return
      disposed = true
      if (abortWatch) clearTimeout(abortWatch)
      abortWatch = undefined
      openSeq += 1
      opening = undefined
      fold = undefined
      cursor = undefined
      knownAtPage = new Set()
      olderInFlight = undefined
      branchWanted = undefined
      branchLoading = undefined
      ledgerBusy = false
      askBusy = false
      needLedger = false
      wantInFlight = false
      deferred = false
      pending = []
      backlog = []
      live.clear()
      tails.clear()
      blobBodies.clear()
      fullOutputs.clear()
      blobQueue = []
      blobQueued.clear()
      blobBusy = false
      lastDelta = undefined
      lastActivity = undefined
      activeRunId = undefined
      shownRuns = new Set()
      wantBranch = undefined
      shownBranch = undefined
      retrySending = false
      retryTarget = undefined
      clearRetryWatch()
      entryBranches.clear()
      entryRefs.clear()
      forkPoints = new Map()
      for (const waiters of branchWaiters.values()) for (const wake of waiters) wake()
      branchWaiters.clear()
      askCards.clear()
      askChecked.clear()
      askCovering = undefined
      askWanted = false
      answering.clear()
      pushScheduled = false
      settleIdle()
    }

    internals = { load, onRecord, onChunk, onToolOutput, onReconnect, defer, runDeferred, fetchResult, pageBack, tearDown }

    return {
      sessionId,
      status: 'idle',
      messages: [],
      overlay: [],
      permissions: NO_PERMISSION_ASKS,
      sentTick: 0,
      hasMoreBefore: false,
      loadingOlder: false,
      olderTick: 0,
      toolResults: NO_TOOL_RESULT_FETCHES,

      // 「换当前会话」是注册表的活,不是这台机器的。
      open: (next: string) => registry.openCurrent(next),

      send: (text, attachments = 0, segments, files) => {
        const body = text.trim()
        if (!body && !files?.length) return false
        if (!sessionId) return false
        const entry: PendingSend = {
          id: nextEntryId(),
          kind: 'pending',
          // 这条消息将来在账本上的 id,在这里就铸好:认领拿的就是它(新契约 `session.send` 收 `messageId`)。
          messageId: crypto.randomUUID(),
          text: body,
          ...(segments && segments.length > 0 ? { segments } : {}),
          attachments,
          ...(files?.length ? { files: [...files] } : {}),
          status: 'sending',
          seenUserIds: userMessageIds(get().messages),
        }
        entryBranches.set(entry.id, shownBranch ?? ROOT_BRANCH_ID)
        // 号与那条 overlay 同一次 `set`(跟随状态机看到「多了一条」与「这是我发的」是同一帧的事实)。
        set((prev) => ({ overlay: [...prev.overlay, entry], sentTick: prev.sentTick + 1 }))
        void dispatch(entry.id, body, entry.messageId, entry.segments, entry.files)
        return true
      },

      /**
       * 停止这一轮(停整条会话的所有分支)。没在跑就什么都不做;命令被收下之后壳不动屏幕,收尾由
       * `run/end` 记录负责;超过宽限还没收尾就说一句(只说不做)。发不出去是 error 档。
       */
      abort: () => {
        if (!sessionId || !selectEngineBusy(get())) return
        // 按 runId 盯(插话会把屏上那一格换成 `<runId>#<请求号>`,那不是收尾)。
        const focus = activeRunId
        void (async () => {
          try {
            const client = await api()
            await client.commands.abort({ sessionId })
          } catch (error) {
            const failure = messageOf(error)
            notify({ level: 'error', source: 'chat.abort', title: t('notify.abortFailed'), body: failure, detail: failure })
            return
          }
          if (disposed) return
          if (abortWatch) clearTimeout(abortWatch)
          abortWatch = setTimeout(() => {
            abortWatch = undefined
            if (disposed || activeRunId !== focus) return
            notify({ level: 'warn', source: 'chat.abort', title: t('notify.abortStuck'), body: t('notify.abortStuckHint') })
          }, NEXT_ABORT_SETTLE_MS)
        })()
      },

      retry: (entryId) => {
        const entry = get().overlay.find((item) => item.id === entryId)
        if (!entry || entry.kind !== 'pending' || !sessionId) return
        set((prev) => ({
          overlay: prev.overlay.map((item) =>
            item.id === entryId
              ? { ...item, status: 'sending' as const, error: undefined, seenUserIds: userMessageIds(get().messages) }
              : item,
          ),
        }))
        // 同一个 `messageId`:上一次既然没到账本,这个位置就还空着。附件照样跟着(段里 @ 的、overlay 上留着的文件)。
        void dispatch(entryId, entry.text, entry.messageId, entry.segments, entry.files)
      },

      /**
       * 重试一条已落账的回答(笔 7):对**这一轮回答的那条用户消息**调 `session.retry`,后端从它开一条新分支再答一次,
       * 原回答留在原分支上。动作行交来的是屏上那一格的 id —— 拆开那一轮的续写段是 `<runId>#<请求号>`,先映射回 runId
       * 再找它的 userMessageId。闸:带渠道的会话不许;这条分支在跑先停止(说一句);上一发还在飞或闩还立着是恒等。
       */
      regenerate: (messageId) => {
        if (!sessionId || !fold || !messageId || get().retryHidden) return false
        if (selectEngineBusy(get())) {
          notify({ level: 'warn', source: 'chat.retry', title: t('notify.retryBusy') })
          return false
        }
        if (retrySending || get().retryPending) return false
        const runId = messageId.split('#')[0]
        const run = fold.messages.find((m) => m.role === 'assistant' && m.id === runId)
        if (!run || run.role !== 'assistant') return false
        retrySending = true
        void (async () => {
          try {
            const client = await api()
            const answer = await client.commands.retry({ sessionId, messageId: run.userMessageId })
            if (disposed) return
            retryAnswered(messageId, { branchId: answer.branchId, runId: answer.runId })
          } catch (error) {
            if (disposed) return
            retryRefused(error)
          } finally {
            retrySending = false
          }
        })()
        return true
      },
      editMessage: (messageId, text) => editTurn(messageId, text),
      ...(backendHas('modelCompare') ? { compareModels: (messageId: string, models: readonly { providerId: string; modelId: string }[]) => compareTurn(messageId, models) } : {}),
      /** 换一条分支看:点下去的那一帧就换(当场 compose,不等推屏那一帧),本机记住。折账里没有这条就是恒等。 */
      showBranch: (branchId) => {
        if (!fold || disposed || !(branchId in fold.branches) || branchId === wantBranch) return
        wantBranch = branchId
        compose()
      },
      /**
       * 答一张卡(键是车道的键:调用 id,没有调用的卡是 requestId)。没有这张 / 已经答出去了 / 这颗键新契约答不出,
       * 都是恒等。先把卡置成「已答」再发(卡上那一排键当场变成一句「已允许 / 已拒绝」,连点第二下点不着);
       * 收尾归 `permission/answered` 记录,不归这一发的应答;发不出去(具名错误、连不上)才退回、说一句人话。
       */
      respondPermission: (key, decision) => {
        const ask = get().permissions[key]
        if (!sessionId || !ask || !ask.canRespond || ask.answered) return
        const reply = nextDecisionOf(decision, ask)
        if (!reply) return
        const requestId = ask.permissionId
        answering.set(requestId, decision)
        publishLane()
        void (async () => {
          try {
            const client = await api()
            await client.commands.respondPermission({ sessionId, requestId, decision: reply })
          } catch (error) {
            if (disposed || answering.get(requestId) !== decision) return
            answering.delete(requestId)
            publishLane()
            const failure = respondFailureText(error)
            notify({ level: 'error', source: 'chat.permission', title: t('notify.permissionFailed'), body: failure, detail: messageOf(error) })
          }
        })()
      },
      /** 再往前接一页(笔 11,`pageBack`)。已经在取、或者上面没有了,就是恒等;答这一下真的发出去没有。 */
      loadOlder: () => {
        if (!fold || disposed || olderInFlight || !cursor?.hasMoreBefore || !cursor.before) return false
        void internals?.pageBack()
        return true
      },
      // 抽屉展开时取结果全文(`fetchResult`,幂等)。
      fetchToolResult: (ref) => internals?.fetchResult(ref),

      dismiss: (entryId) => {
        entryBranches.delete(entryId)
        entryRefs.delete(entryId)
        set((prev) => ({ overlay: prev.overlay.filter((entry) => entry.id !== entryId) }))
      },

      notice: (kind) => {
        set((prev) => ({ overlay: [...prev.overlay, { id: nextEntryId(), kind: 'notice' as const, notice: kind }] }))
      },

      reset: () => registry.resetAll(),
    }
  })

  const inner = internals!
  return {
    sessionId,
    store,
    getState: () => store.getState(),
    setState: (partial) => store.setState(partial),
    open: () => inner.load(),
    handleRecord: (record) => inner.onRecord(record),
    handleChunk: (payload) => inner.onChunk(payload),
    handleToolOutput: (payload) => inner.onToolOutput(payload),
    handleReconnect: () => inner.onReconnect(),
    deferCatchUp: () => inner.defer(),
    runDeferredCatchUp: () => inner.runDeferred(),
    dispose: () => inner.tearDown(),
  }
}

/** 两份列表逐条是同一个对象。 */
function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a === b || (a.length === b.length && a.every((item, index) => item === b[index]))
}

/** 折账里那一次工具调用(从最近的消息往前找;只在人展开一张卡时调)。 */
function toolPartOf(fold: FoldedSession, toolCallId: string): Extract<FoldedPart, { kind: 'tool' }> | undefined {
  for (let i = fold.messages.length - 1; i >= 0; i -= 1) {
    const message = fold.messages[i]!
    if (message.role !== 'assistant') continue
    for (const part of message.parts) if (part.kind === 'tool' && part.id === toolCallId) return part
  }
  return undefined
}
