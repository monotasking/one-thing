import { branchTimeline, onBranchChain, onChain, type TimelineUser } from '@onething/contract/session-branch'
import type {
  FoldedAssistantMessage,
  FoldedBranch,
  FoldedCompaction,
  FoldedMessage,
  FoldedNotice,
  FoldedPart,
  FoldedPermission,
  FoldedSession,
  FoldedUserMessage,
} from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type NoticeKind, type ToolResult } from '@onething/contract/session-records'
import { isRef, type Inline, type Ref } from '@onething/contract/shapes'
import type { TurnBlock } from '@onething/contract/stages'
import { formatBytes } from '../../format/quantity'
import { t, type MessageKey } from '../../i18n'
import type { LedgerNotice, ProjectedBranches, ProjectedMessage, ProjectedTurnContext } from '../chat-view-types'
import type { ChatToolResultRef } from '../page-results'
import type { LoadedRange } from './session-pages'

/**
 * **新后端的折账 → 屏幕上那棵消息树**(S4-b 笔 2 立,笔 6a 把工具卡与大内容画全,笔 6b 补折痕、通知、插话、排队、
 * 失败;纯函数;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.3、§6 笔 6)。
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
 * 笔 6b 起还有三样派生的格:拆开的一轮按段 id 记(块对象逐个比)、上下文更新按两份环境块的身份记、压缩标记与通知
 * 按契约那一条对象记 —— 依赖折账别处的东西都在各自的键里(`projectSegment` / `turnContextOf` / `projectSeam` /
 * `noticeRow`),摆放本身按折账对象记一次(`layoutOf`)。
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
 * ── 摆放(笔 6b)────────────────────────────────────────────────────────────
 * 先排出**这条分支在屏上的次序**(`Layout`,只看折账,按折账对象记一次;每帧只重摆消息、不重排),规矩全是后端的:
 *  · **次序就是契约的分支时间线**(`branchTimeline`,与后端组模型历史、选压缩落点同一个函数;正本
 *    `request-composition.md` §5.0):用户消息按自己的 seq,一轮的每一步(一次请求)排在它的读点之后;
 *  · **排队**(别的会话来的话,`queuedFor`)时间线摆在为它起的那一轮之前。为它预铸的那一轮还没起时时间线不摆它
 *    (这一轮的模型看不到它),屏上照样要有:按账本次序跟在最后;
 *  · **插话**就是一轮跑着时到的普通用户消息:读点在它之后的那几步画在它后面,于是那一轮被它隔成几段 —— 第一段
 *    id 是 runId,后面每段是 `<runId>#<这一段第一步的请求号>`(确定的,滚动锚点与列表 key 才稳);收场的样子(在长、
 *    失败)只挂在最后一段上。读点还没越过它的(下一次请求还没开,或者这一轮没再走一步就收场了)按次序画在这一轮后面;
 *  · **压缩折痕**:与旧界面一样,**每一次压缩各一道** —— 凡是落点在这条分支可见消息里的压缩(`fold.compactions`)
 *    都摆成一条旧形的压缩标记(role system,正文是 `context-compact` 那段 JSON,段表里的压缩那一型认领它),各按
 *    自己的 seq 插在消息之间 —— 旧界面的标记也是压缩那一刻追加在末尾的。契约的 `compactionOn`(落点最靠后的那一次)
 *    是模型历史的判据,这里不用它挑。摘要是一枚引用时进 `missingBlobs`;
 *  · **上下文更新折痕**:相邻两轮(屏上次序)`run/start` 的 `environment.blocks` 按 key 做差,挂成后一轮那条用户消息
 *    的 `turnContext`(聊天区把它画在那条用户消息与回答之间)。第一轮与空的比,和旧界面第一轮把全部块都发一遍同一个样;
 *  · **别的会话推来的通知**(`notice/posted`)按 seq 插在消息之间,不进消息列表,交成 `ledgerNotices`(每条说清排在
 *    哪条消息之前)。
 * 失败(`run/end failed`,含后端重拉补记的那一句)不用另摆:最后一段的 `errorDetails` 就是后端原话,聊天区画错误卡。
 *
 * ── 分支(笔 7)──────────────────────────────────────────────────────────
 * 摆的是**一条分支**(`ViewExtras.branchId`,缺席 = 根分支):契约 `branchTimeline` / `messagesOnBranch` 的那条分支链,与
 * 后端组模型历史同一个函数。摆放按 (折账对象, 分支) 记一次。分了叉的那条用户消息(有分支从它开出去)挂一格 `branches`:
 * 从这里分出去的几条(第一条是它本来所在的那条,其余按开出来的先后)与此刻看的是第几条,聊天区照它画「‹ 2 / 3 ›」。
 * 只认从**用户消息**开出去的叉(重试就是这样开的);从回答或从头开出去的(「改了再发」,S4-b 不做)不画控件。
 *
 * ── 部分折账(笔 11)──────────────────────────────────────────────────────
 * 机器手里可能只是几页(`session.page` 拼起来的,`session-pages.ts`):最新那一页、翻上来的几页、流上后来到的记录。
 * 摆法一个字不变,只多看 `ViewExtras.loaded` 那三格已装载那一段**之前**的事实:
 *  · 哪些消息、通知算这条分支上的,按页答的那条链判(`onChain(loaded.chain)`)—— 部分折账里缺分叉点那条消息时,契约的
 *    `onBranchChain` / `branchTimeline` 会把父分支分叉之后的消息也算进来(它们可能是流上后来到的);
 *  · 压缩折痕数「压了几条」加上 `messagesBefore`;落点在更早那一页的压缩,等那一页翻上来才画(落点不在手里就不摆);
 *  · 第一轮的上下文更新折痕跟 `blocksBefore`(之前最后一轮的环境块)比,不跟空的比。
 * 一页页拼起来摆出来的,与整份摆出来的逐字相等(`folded-view.test.ts` 拿金样与大夹具钉着)。
 *
 * ── 这一笔不画什么 ────────────────────────────────────────────────────────
 *  · 删了的消息不画;助手产的图画成旧形的 blob 引用。用户消息的附件(笔 9)摆成旧形的附件那一格,预览与两种标记按
 *    `slot` 去问(`next/attachment-preview-next.ts`),这里不读盘。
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
  /** 摆哪条分支(笔 7);缺席 = 根分支。机器保证它在折账里。 */
  readonly branchId?: string
  /**
   * 手里是一份部分折账(笔 11,按页拼的)时,这条分支已装载那一段之前的事实(判词在文件头「部分折账」)。缺席 = 整份。
   * 机器保证同一段的这一格是同一个对象(摆放按它的身份记)。
   */
  readonly loaded?: LoadedRange
}

export interface FoldedView {
  /** 这条分支上、没删的消息,按屏上的次序(见文件头「摆放」)。 */
  readonly messages: ProjectedMessage[]
  /** 这条分支上正在跑的那一轮在屏上的**最后一段**(没拆就是 runId,拆过是 `<runId>#<请求号>`);没有就缺席。 */
  readonly activeMessageId?: string
  /** 这条分支上正在跑的那一轮的 runId(活性读数按它对:在飞块与工具尾巴都按 runId 记)。 */
  readonly activeRunId?: string
  /** 这条分支上要画、还没到手的**正文** blob(去重;含压缩摘要)。工具结果的不在这里:那是展开时才取。 */
  readonly missingBlobs: readonly Ref[]
  /** 别的会话推来的通知,按 seq 排好、各自说清排在哪条消息之前。 */
  readonly ledgerNotices: readonly LedgerNotice[]
  /**
   * 在屏上的那几轮的 runId(笔 10:权限卡只画这几轮的;别的分支上那一轮的卡,它的工具卡不在屏上,卡也不画)。
   * 按折账对象记,与摆放同一份。
   */
  readonly shownRuns: ReadonlySet<string>
}

/** 压缩折痕那条旧形标记的 id 开头(后面跟 `session/compacted` 的 seq)。 */
export const COMPACT_SEAM_ID_PREFIX = 'compact:'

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
  const layout = layoutOf(fold, extras.branchId ?? ROOT_BRANCH_ID, extras.loaded)
  const byRun = groupLiveByRun(live)
  const asks = asksOf(fold.permissions)
  const messages: ProjectedMessage[] = []
  const missing = new Map<string, Ref>()
  for (const slot of layout.slots) {
    if (slot.kind === 'seam') {
      const ref = refOf(slot.compaction.summary)
      if (ref && !extras.blobs?.has(ref.hash)) missing.set(ref.hash, ref)
      messages.push(projectSeam(slot, extras))
      continue
    }
    const deps = depsOf(slot.message)
    for (const ref of deps.textRefs) if (!extras.blobs?.has(ref.hash)) missing.set(ref.hash, ref)
    if (slot.kind === 'user') {
      const base = project(slot.message, deps, [], asks, extras)
      const withContext = slot.blocks ? withTurnContext(base, slot.blocks, extras, missing) : base
      messages.push(slot.branches ? withBranches(withContext, slot.branches) : withContext)
      continue
    }
    const runLive = slot.message.status === 'streaming' ? (byRun.get(slot.message.id) ?? []) : []
    messages.push(
      slot.segment === null
        ? project(slot.message, deps, runLive, asks, extras)
        : projectSegment(slot.message, slot.segment, deps, runLive, asks, extras),
    )
  }
  const missingBlobs = missing.size === 0 ? NO_REFS : [...missing.values()]
  return {
    messages,
    ...(layout.activeMessageId !== undefined ? { activeMessageId: layout.activeMessageId, activeRunId: layout.activeRunId } : {}),
    missingBlobs,
    ledgerNotices: layout.notices,
    shownRuns: layout.shownRuns,
  }
}

/* ── 摆放(笔 6b)──────────────────────────────────────────────────────── */

/** 拆开的一轮里的一段:请求号落在 `[from, to)` 里的块归它。 */
interface Segment {
  /** 第一段是 runId,后面每段是 `<runId>#<from>`。 */
  readonly id: string
  readonly from: number
  readonly to: number
  /** 最后一段:收场的样子(在长、失败)只挂在它上面。 */
  readonly last: boolean
  /** 这一段从什么时候算起(第一段是 `run/start`,后面是并进来的那句话)。 */
  readonly time: number
}

/** 上下文更新那一格的两份环境块:上一轮的(第一轮是 null)与这一轮的。 */
interface BlockPair {
  readonly prev: readonly TurnBlock[] | null
  readonly cur: readonly TurnBlock[]
}

type Slot =
  | { readonly kind: 'user'; readonly message: FoldedUserMessage; readonly blocks?: BlockPair; readonly branches?: ProjectedBranches }
  /** `segment: null` = 这一轮没拆,整条一格(id 就是 runId)。 */
  | { readonly kind: 'run'; readonly message: FoldedAssistantMessage; readonly segment: Segment | null }
  | { readonly kind: 'seam'; readonly compaction: FoldedCompaction; readonly count: number }

interface Layout {
  readonly slots: readonly Slot[]
  readonly notices: readonly LedgerNotice[]
  readonly activeMessageId?: string
  readonly activeRunId?: string
  readonly shownRuns: ReadonlySet<string>
}

const NO_NOTICES: readonly LedgerNotice[] = Object.freeze([])
const NO_RUNS: ReadonlySet<string> = new Set()
/**
 * 摆放只看折账、分支与已装载那一段之前的事实,按 (折账对象, 分支) 记、那一格(`loaded`)按对象身份比(两条记录之间
 * 每帧推屏都命中;来一条记录换一个折账对象,重排一次;切分支是同一份折账上的另一格,切回来还是那一份)。
 */
const layoutCache = new WeakMap<FoldedSession, Map<string, { readonly loaded: LoadedRange | undefined; readonly layout: Layout }>>()

function slotId(slot: Slot): string {
  if (slot.kind === 'seam') return `${COMPACT_SEAM_ID_PREFIX}${slot.compaction.seq}`
  if (slot.kind === 'run') return slot.segment?.id ?? slot.message.id
  return slot.message.id
}

/** 一轮在屏上的一段:时间线上这一轮挨着的几步(中间没有别的话隔开)合成一段。 */
interface RunGroup {
  readonly message: FoldedAssistantMessage
  /** 这一段第一步的请求号(还没发过请求的一轮是 0)。 */
  readonly from: number
  /** 这一段最后一步的请求号 + 1。 */
  to: number
  readonly at: number
  /** 续写那一段从什么时候算起:隔开它的第一句话;第一段是 `run/start`。 */
  readonly time: number
}

type Group = { readonly user: TimelineUser } | { readonly run: RunGroup }

function layoutOf(fold: FoldedSession, branchId: string, loaded: LoadedRange | undefined): Layout {
  const byBranch = layoutCache.get(fold) ?? new Map<string, { readonly loaded: LoadedRange | undefined; readonly layout: Layout }>()
  layoutCache.set(fold, byBranch)
  const hit = byBranch.get(branchId)
  if (hit && hit.loaded === loaded) return hit.layout
  // 哪些算这条分支上的:整份按折账自己的链(契约 `onBranchChain`),部分折账按页答的那条链(判词在文件头「部分折账」)。
  const onBranch = loaded ? onChain(loaded.chain) : onBranchChain(fold, branchId)
  const timeline = loaded ? branchTimeline(fold, branchId).filter((entry) => onBranch(entry.message)) : branchTimeline(fold, branchId)
  const visible = fold.messages.filter((m) => onBranch(m) && !m.deleted)
  const forks = forksOf(fold.branches)
  const chain = chainOf(fold.branches, branchId)
  const placedIds = new Set(timeline.map((entry) => entry.message.id))
  // 契约的时间线不摆为它预铸的那一轮还没起的排队消息(这一轮的模型看不到它),屏上照样要有:按账本次序跟在最后。
  const unplaced: TimelineUser[] = visible.flatMap((m) => (m.role === 'user' && !placedIds.has(m.id) ? [{ kind: 'user' as const, message: m, at: m.seq }] : []))

  // 时间线上同一轮挨着的几步合成一段;被话隔开就是新的一段(续写)。
  const groups: Group[] = []
  const blocks = new Map<string, BlockPair>()
  // 已装载那一段的第一轮跟它之前最后一轮的环境块比(整份时之前什么都没有)。
  let prevBlocks: readonly TurnBlock[] | null = loaded?.blocksBefore ?? null
  let firstWordsSinceStep: FoldedUserMessage | null = null
  const runsSeen = new Set<string>()
  for (const entry of [...timeline, ...unplaced]) {
    if (entry.kind === 'user') {
      firstWordsSinceStep ??= entry.message
      groups.push({ user: entry })
      continue
    }
    const message = entry.message
    const previous = groups.at(-1)
    const requestIndex = entry.requestIndex ?? 0
    if (previous !== undefined && 'run' in previous && previous.run.message.id === message.id) {
      previous.run.to = requestIndex + 1
    } else {
      const continued = runsSeen.has(message.id)
      runsSeen.add(message.id)
      groups.push({ run: { message, from: requestIndex, to: requestIndex + 1, at: entry.at, time: continued ? (firstWordsSinceStep?.time ?? message.time) : message.time } })
      if (!continued) {
        if (!blocks.has(message.userMessageId)) blocks.set(message.userMessageId, { prev: prevBlocks, cur: message.environmentBlocks })
        prevBlocks = message.environmentBlocks
      }
    }
    firstWordsSinceStep = null
  }
  const segmentCount = new Map<string, number>()
  for (const group of groups) if ('run' in group) segmentCount.set(group.run.message.id, (segmentCount.get(group.run.message.id) ?? 0) + 1)

  // 落点在这条分支可见消息里的压缩每一次各一道(与旧界面同:一次压缩一条标记);折账里按落账次序,也就是 seq 次序。
  // 条数从这条分支的开头数:部分折账加上已装载那一段之前的条数;落点不在手里的(在更早那一页)等它翻上来再画。
  const before = loaded?.messagesBefore ?? 0
  const positions = new Map(visible.map((m, index) => [m.id, index]))
  const seams: Array<Extract<Slot, { kind: 'seam' }>> = fold.compactions.flatMap((compaction) => {
    const at = positions.get(compaction.throughMessageId)
    return at === undefined ? [] : [{ kind: 'seam' as const, compaction, count: before + at + 1 }]
  })
  const notices = fold.notices.filter(onBranch)

  const slots: Slot[] = []
  const rows: LedgerNotice[] = []
  let waiting: FoldedNotice[] = []
  let nextNotice = 0
  let nextSeam = 0
  const emit = (slot: Slot): void => {
    const id = slotId(slot)
    for (const notice of waiting) rows.push(noticeRow(notice, id, fold.meta.id))
    waiting = []
    slots.push(slot)
  }
  /** seq 早于 `at` 的通知与压缩标记先摆(两者之间也按 seq)。通知等下一格摆出来才知道排在谁之前。 */
  const flushBefore = (at: number): void => {
    for (;;) {
      const notice = notices[nextNotice]
      const seam = seams[nextSeam]
      const seamDue = seam !== undefined && seam.compaction.seq < at
      if (notice !== undefined && notice.seq < at && (!seamDue || notice.seq < seam.compaction.seq)) {
        waiting.push(notice)
        nextNotice += 1
        continue
      }
      if (!seamDue) return
      nextSeam += 1
      emit(seam)
    }
  }

  let activeMessageId: string | undefined
  let activeRunId: string | undefined
  const shown = new Map<string, number>()
  for (const group of groups) {
    if ('user' in group) {
      const { message } = group.user
      flushBefore(group.user.at)
      const branches = branchesAt(message, forks, chain)
      emit({ kind: 'user', message, ...(blocks.has(message.id) ? { blocks: blocks.get(message.id) } : {}), ...(branches ? { branches } : {}) })
      continue
    }
    const { message, from, to, at, time } = group.run
    flushBefore(at)
    const index = shown.get(message.id) ?? 0
    shown.set(message.id, index + 1)
    const total = segmentCount.get(message.id) ?? 1
    const last = index === total - 1
    let id = message.id
    if (total === 1) {
      emit({ kind: 'run', message, segment: null })
    } else {
      // 中间那几段一块都没有就不画;最后一段总画 —— 在长、失败都挂在它上面。
      if (!last && !message.parts.some((p) => p.requestIndex >= from && p.requestIndex < to)) continue
      id = index === 0 ? message.id : `${message.id}#${from}`
      emit({ kind: 'run', message, segment: { id, from: index === 0 ? 0 : from, to: last ? Number.POSITIVE_INFINITY : to, last, time } })
    }
    if (last && message.status === 'streaming') {
      activeMessageId = id
      activeRunId = message.id
    }
  }
  flushBefore(Number.POSITIVE_INFINITY)
  for (const notice of waiting) rows.push(noticeRow(notice, undefined, fold.meta.id))

  const layout: Layout = {
    slots,
    notices: rows.length === 0 ? NO_NOTICES : rows,
    ...(activeMessageId !== undefined ? { activeMessageId, activeRunId } : {}),
    // 每一轮至少摆出一段(最后一段总画),所以排过的轮就是在屏上的轮。
    shownRuns: shown.size === 0 ? NO_RUNS : new Set(shown.keys()),
  }
  byBranch.set(branchId, { loaded, layout })
  return layout
}

/* ── 分支(笔 7)──────────────────────────────────────────────────────── */

/** 从每条消息开出去的分支(按开出来的先后),按 `fold.branches` 对象身份记(只有 `branch/created` 换它)。 */
const forkCache = new WeakMap<FoldedSession['branches'], ReadonlyMap<string, readonly FoldedBranch[]>>()

function forksOf(branches: FoldedSession['branches']): ReadonlyMap<string, readonly FoldedBranch[]> {
  const hit = forkCache.get(branches)
  if (hit) return hit
  const forks = new Map<string, FoldedBranch[]>()
  // 折账按记录次序往对象上加分支,对象的键序就是开出来的先后。
  for (const branch of Object.values(branches)) {
    if (branch.fromMessageId === null || branch.parentBranchId === null) continue
    forks.set(branch.fromMessageId, [...(forks.get(branch.fromMessageId) ?? []), branch])
  }
  forkCache.set(branches, forks)
  return forks
}

/** 这条分支连同它的祖先(看这条分支时屏上那几段各属于谁)。 */
function chainOf(branches: FoldedSession['branches'], branchId: string): ReadonlySet<string> {
  const chain = new Set<string>()
  for (let at: string | null = branchId; at !== null && !chain.has(at); at = branches[at]?.parentBranchId ?? null) chain.add(at)
  return chain
}

/**
 * 这条用户消息分没分叉:有分支从它开出去(父分支就是它所在的那条)才算。几条的次序 = 它本来所在的那条在前、其余按开出来
 * 的先后;此刻看的那条 = 在这条分支链上的那一个子分支,都不在就是它本来所在的那条。
 */
function branchesAt(message: FoldedUserMessage, forks: ReadonlyMap<string, readonly FoldedBranch[]>, chain: ReadonlySet<string>): ProjectedBranches | undefined {
  const children = forks.get(message.id)?.filter((branch) => branch.parentBranchId === message.branchId)
  if (!children || children.length === 0) return undefined
  const ids = [message.branchId, ...children.map((branch) => branch.id)]
  const index = ids.findIndex((id, at) => at > 0 && chain.has(id))
  return { index: index < 0 ? 0 : index, ids }
}

const branchesCache = new WeakMap<ProjectedMessage, { key: string; message: ProjectedMessage }>()

/** 分了叉的用户消息挂上 `branches`(按底下那条消息的身份 + 这一格的内容记,切回来还是同一个对象)。 */
function withBranches(base: ProjectedMessage, branches: ProjectedBranches): ProjectedMessage {
  const key = `${branches.index}:${branches.ids.join(',')}`
  const hit = branchesCache.get(base)
  if (hit && hit.key === key) return hit.message
  const message: ProjectedMessage = { ...base, branches }
  branchesCache.set(base, { key, message })
  return message
}

/**
 * **打开会话落在哪条分支**(U54 ①):最近有动静的那条 —— 没删的消息里 seq 最大的那一条所在的分支(一轮的 seq 是它的
 * `run/start`);一条消息都没有就是根分支。
 */
export function latestBranchOf(fold: FoldedSession): string {
  let latest: FoldedMessage | undefined
  for (const message of fold.messages) if (!message.deleted && (latest === undefined || message.seq > latest.seq)) latest = message
  return latest && latest.branchId in fold.branches ? latest.branchId : ROOT_BRANCH_ID
}

/* ── 通知 ──────────────────────────────────────────────────────────────── */

const NOTICE_WHO: Readonly<Record<NoticeKind, MessageKey>> = {
  reply: 'chat.ledgerNotice.reply',
  permission: 'chat.ledgerNotice.permission',
  status: 'chat.ledgerNotice.status',
  file: 'chat.ledgerNotice.file',
}

/** 按通知对象记(折账只追加通知,没动的那几条对象原样);排在谁之前变了才换。 */
const noticeCache = new WeakMap<FoldedNotice, { before: string | undefined; row: LedgerNotice }>()

function noticeRow(notice: FoldedNotice, before: string | undefined, selfId: string): LedgerNotice {
  const hit = noticeCache.get(notice)
  if (hit && hit.before === before) return hit.row
  const from = notice.from.title ?? t('chat.ledgerNotice.someSession')
  const names = notice.attachments.map((attachment) => attachment.name)
  const row: LedgerNotice = {
    id: notice.id,
    ...(before !== undefined ? { beforeMessageId: before } : {}),
    level: notice.kind === 'permission' ? 'warn' : 'info',
    who: t(NOTICE_WHO[notice.kind], { from }),
    // 分隔号与压缩折痕标签那一手同:排版,不进字典。
    message: names.length > 0 ? `${notice.text}\n${t('chat.ledgerNotice.attachments', { names: names.join(' · ') })}` : notice.text,
    ...(notice.from.sessionId !== selfId ? { openSessionId: notice.from.sessionId } : {}),
  }
  noticeCache.set(notice, { before, row })
  return row
}

/* ── 压缩折痕 ──────────────────────────────────────────────────────────── */

const seamCache = new WeakMap<FoldedCompaction, { key: string; message: ProjectedMessage }>()

/**
 * 摆成一条旧形的压缩标记:role system,正文是 `context-compact` 那段 JSON(键序与 `@shared` 的
 * `buildContextCompactContent` 一致),段表里的压缩那一型(`content/compact/marker.ts`)认它、画折痕。新后端没有
 * 「正在压」的信号,压缩失败记成那一轮的 `run/end failed`(错误卡),所以这里恒是 completed。条数 = 这条分支上到落点
 * 为止(含)的可见消息数;前后读数新后端不记,标签只说条数。
 */
function projectSeam(slot: Extract<Slot, { kind: 'seam' }>, extras: ViewExtras): ProjectedMessage {
  const ref = refOf(slot.compaction.summary)
  const key = `${slot.count}|${ref ? blobMark(extras.blobs?.get(ref.hash)) : ''}`
  const hit = seamCache.get(slot.compaction)
  if (hit && hit.key === key) return hit.message
  const message: ProjectedMessage = {
    id: `${COMPACT_SEAM_ID_PREFIX}${slot.compaction.seq}`,
    role: 'system',
    content: JSON.stringify({
      type: 'context-compact',
      status: 'completed',
      summary: textOf(slot.compaction.summary, extras),
      compactedMessageCount: slot.count,
      compactedThroughMessageId: slot.compaction.throughMessageId,
    }),
    timestamp: slot.compaction.time,
    eventSeq: slot.compaction.seq,
  }
  seamCache.set(slot.compaction, { key, message })
  return message
}

/* ── 上下文更新 ────────────────────────────────────────────────────────── */

/** 按这一轮的环境块数组身份记(一轮的块从 `run/start` 起就不变;两条消息之间折账只换被改的消息)。 */
const deltaCache = new WeakMap<readonly TurnBlock[], { prev: readonly TurnBlock[] | null; marks: string; delta: ProjectedTurnContext | null }>()
const turnContextCache = new WeakMap<ProjectedMessage, { delta: ProjectedTurnContext; message: ProjectedMessage }>()

/** 用户消息挂上这一轮的上下文更新(没变化就原样交回);块里有引用时那几枚进 `missing`。 */
function withTurnContext(base: ProjectedMessage, pair: BlockPair, extras: ViewExtras, missing: Map<string, Ref>): ProjectedMessage {
  const delta = turnContextOf(pair, extras, missing)
  if (delta === null) return base
  const hit = turnContextCache.get(base)
  if (hit && hit.delta === delta) return hit.message
  const message: ProjectedMessage = { ...base, turnContext: delta }
  turnContextCache.set(base, { delta, message })
  return message
}

/**
 * 两份环境块按 key 做差:新出现的与正文变了的进 `set`(值是这一轮的正文),上一轮有、这一轮没了的进 `removed`。
 * 顺序照这一轮块的次序(那是后端写下它们的次序),墓碑照上一轮的次序。
 */
function turnContextOf(pair: BlockPair, extras: ViewExtras, missing: Map<string, Ref>): ProjectedTurnContext | null {
  const marks = blockMarks(pair.prev, extras, missing) + '/' + blockMarks(pair.cur, extras, missing)
  const hit = deltaCache.get(pair.cur)
  if (hit && hit.prev === pair.prev && hit.marks === marks) return hit.delta
  const before = new Map((pair.prev ?? []).map((block) => [block.key, block.text]))
  const set: Record<string, string> = {}
  let changed = false
  for (const block of pair.cur) {
    const was = before.get(block.key)
    if (was !== undefined && sameInline(was, block.text)) continue
    set[block.key] = textOf(block.text, extras)
    changed = true
  }
  const keys = new Set(pair.cur.map((block) => block.key))
  const removed = (pair.prev ?? []).filter((block) => !keys.has(block.key)).map((block) => block.key)
  const delta = !changed && removed.length === 0 ? null : { ...(changed ? { set } : {}), ...(removed.length > 0 ? { removed } : {}) }
  deltaCache.set(pair.cur, { prev: pair.prev, marks, delta })
  return delta
}

/** 块正文里引用的取件状态(绝大多数块是字符串,这一格是空串);顺手把没到手的引用交给 `missing`。 */
function blockMarks(blocks: readonly TurnBlock[] | null, extras: ViewExtras, missing: Map<string, Ref>): string {
  if (blocks === null) return ''
  let marks = ''
  for (const block of blocks) {
    if (typeof block.text === 'string') continue
    const ref = refOf(block.text)
    if (!ref) continue
    const body = extras.blobs?.get(ref.hash)
    if (!body) missing.set(ref.hash, ref)
    marks += blobMark(body)
  }
  return marks
}

function sameInline(a: Inline, b: Inline): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b
  return refOf(a)?.hash === refOf(b)?.hash
}

/* ── 拆开的一轮 ────────────────────────────────────────────────────────── */

/**
 * 拆开那几段的记忆按段 id 记,而不是按消息对象:这一轮每落一条记录就换一个消息对象,而前面那几段的块一个都没动 ——
 * 按块对象逐个比上了就还是上一次那一个(列表里那几行不重渲)。拆开的轮很少,表封顶,满了丢最早的。
 */
const segmentMemo = new Map<string, { key: string; parts: readonly FoldedPart[]; message: ProjectedMessage }>()
const SEGMENT_MEMO_CAP = 256

function projectSegment(message: FoldedAssistantMessage, segment: Segment, deps: Deps, live: readonly LivePart[], asks: Asks, extras: ViewExtras): ProjectedMessage {
  const parts = message.parts.filter((part) => part.requestIndex >= segment.from && part.requestIndex < segment.to)
  const own = live.filter((part) => part.requestIndex >= segment.from && part.requestIndex < segment.to)
  const key = `${message.status}|${segment.last ? (message.error?.message ?? message.rejectedReason ?? '') : ''}|${segment.time}|${messageKey(message, deps, own, asks, extras)}`
  const hit = segmentMemo.get(segment.id)
  if (hit && hit.key === key && hit.parts.length === parts.length && hit.parts.every((part, index) => part === parts[index])) return hit.message
  const projected = projectAssistant(message, own, asks, extras, { id: segment.id, parts, last: segment.last, time: segment.time, first: segment.id === message.id })
  if (!segmentMemo.has(segment.id) && segmentMemo.size >= SEGMENT_MEMO_CAP) {
    const oldest = segmentMemo.keys().next().value
    if (oldest !== undefined) segmentMemo.delete(oldest)
  }
  segmentMemo.set(segment.id, { key, parts, message: projected })
  return projected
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
    ...(message.attachments.length > 0 ? { attachments: message.attachments.map((attachment, index) => attachmentOf(message.id, attachment, index)) } : {}),
  }
}

/**
 * 一件附件(契约 `Attachment { path, name, mime, bytes, sha256 }`,笔 9)→ 旧形的附件那一格(`data/message-attachments` 认的形):
 * 名字、路径、mime、大小照抄;`slot` 说它是哪条消息的第几个 —— 气泡里的预览按它问 `workspace.attachment`
 * (`next/attachment-preview-next.ts`),图的字节与「发送后改过」「文件已不在」两种标记都从那里来,不在这里读盘。
 */
function attachmentOf(messageId: string, attachment: FoldedUserMessage['attachments'][number], index: number): Record<string, unknown> {
  return {
    id: `${messageId}:attachment:${index}`,
    fileName: attachment.name,
    filePath: attachment.path,
    mimeType: attachment.mime,
    size: attachment.bytes,
    slot: { messageId, index },
  }
}

/** 摆成哪一格:整条(缺省),或者拆开的一轮里的一段(笔 6b)。 */
interface AssistantShape {
  readonly id: string
  readonly parts: readonly FoldedPart[]
  /** 收场的样子(在长、失败)只挂在最后一段上。 */
  readonly last: boolean
  readonly time: number
  /** 第一段才带 `eventSeq`(后面那几段不是由账本上哪一条开头的)。 */
  readonly first: boolean
}

function projectAssistant(message: FoldedAssistantMessage, live: readonly LivePart[], asks: Asks, extras: ViewExtras, shape?: AssistantShape): ProjectedMessage {
  const { id, parts, last, time, first } = shape ?? { id: message.id, parts: message.parts, last: true, time: message.time, first: true }
  const running = message.status === 'streaming' && last
  const contentParts: ContentPart[] = []
  const toolCalls: ToolCall[] = []
  const steps: Step[] = []
  const settledTools = new Set<string>()
  let text = ''

  for (const part of parts) {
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

  const error = !last
    ? undefined
    : message.status === 'failed'
      ? (message.error?.message ?? message.status)
      : message.status === 'rejected'
        ? (message.rejectedReason ?? message.status)
        : undefined

  return {
    id,
    role: 'assistant',
    content: text,
    timestamp: time,
    ...(first ? { eventSeq: message.seq } : {}),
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
