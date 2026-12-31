import { z } from 'zod'
import { defineContract } from './contract-define.js'
import type { FoldedSession } from './session-fold.js'
import type { RequestBudget, RunOutcome, SealedSessionRecord, Usage } from './session-records.js'
import type { SessionPage } from './session-turns.js'
import { settingRowSchema } from './task.js'
import type { ThinkingLevel } from './stages.js'
import { pickMatchSchema, type Page } from './shapes.js'

export type ToolOutput = { readonly text: string } | { readonly cleared: true }

export type SessionBlob =
  | { readonly hash: string; readonly bytes: number; readonly mime: string | null; readonly text: string }
  | { readonly hash: string; readonly bytes: number; readonly mime: string | null; readonly base64: string }

export const BLOB_HASH_PATTERN = /^[0-9a-f]{64}$/

export interface SessionBudget {
  readonly runId: string
  readonly requestIndex: number
  readonly budget: RequestBudget
  readonly usage: Usage | null
}

export interface SessionStatus {
  readonly running: boolean
  readonly runningBranches: readonly string[]
  readonly pendingPermissions: number
  readonly lastRunOutcome: RunOutcome | null
}

export const sessionKindSchema = z.enum(['chat', 'coding', 'project'])

export const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

export const SESSION_LEDGER_TAIL = 1024

export const sessionChannelSchema = z.object({
  id: z.string(),
  peer: z.object({ kind: z.enum(['user', 'group']), id: z.string(), name: z.string().optional() }),
})

export const sessionCardSchema = z.object({
  id: z.string(),
  kind: sessionKindSchema,
  spaceId: z.string(),
  title: z.string().nullable(),
  workdir: z.string().nullable(),
  parentSessionId: z.string().nullable(),
  ordinal: z.number().nullable(),
  channel: sessionChannelSchema.nullable(),
  providerId: z.string().nullable(),
  modelId: z.string().nullable(),
  /** 最后一次真正跑过一轮的服务商 / 型号（列表图标读它；老卡片没有这一格 = 用 providerId）。 */
  lastProviderId: z.string().nullable().optional(),
  lastModelId: z.string().nullable().optional(),
  pinned: z.boolean(),
  archived: z.boolean(),
  deleted: z.boolean(),
  createdAt: z.number().nullable(),
  updatedAt: z.number().nullable(),
  /*
   * **用户最后一次发消息的时刻**(2026-10-27)。列表的排序与「今天 / 昨天」分组都读它 ——
   * `updatedAt` 会被账本里任何一条记录推高(`run/end`、`permission/waived`、改名……),
   * 于是 AI 每回复一次,前端就把那条会话在组内重排一次。
   * 从没发过消息的为 `null`(新建会话按 `createdAt` 兜底)。
   */
  lastUserMessageAt: z.number().nullable().optional(),
  lastSeq: z.number(),
  match: pickMatchSchema.optional(),
})

export type SessionCard = z.infer<typeof sessionCardSchema>

export const permissionCardSchema = z.object({
  sessionId: z.string(),
  runId: z.string(),
  requestId: z.string(),
  toolCallId: z.string().nullable(),
  title: z.string(),
  effects: z.array(z.string()),
  alwaysLabel: z.string().nullable(),
})

export type PermissionCard = z.infer<typeof permissionCardSchema>

export const toolCatalogItemSchema = z.object({
  name: z.string(),
  description: z.string(),
  origin: z.string(),
  onSurface: z.boolean(),
})

export type ToolCatalogItem = z.infer<typeof toolCatalogItemSchema>

export interface MemorySources {
  readonly system: readonly { readonly id: string; readonly text: string; readonly by: string }[]
  readonly turn: readonly { readonly key: string; readonly by: string }[]
}

export interface RequestPreview {
  readonly providerId: string
  readonly modelId: string
  readonly thinking: ThinkingLevel | null
  readonly system: string
  readonly tools: readonly { readonly name: string; readonly description: string; readonly inputSchema: unknown }[]
  readonly environment: string | null
  readonly text: string
}

export const partChunkSignalSchema = z.object({
  sessionId: z.string(),
  runId: z.string(),
  requestIndex: z.number(),
  partIndex: z.number(),
  kind: z.enum(['text', 'reasoning', 'image', 'tool_input']),
  text: z.string(),
  seq: z.number(),
  tool: z.object({ id: z.string(), name: z.string() }).optional(),
})

export const toolOutputSignalSchema = z.object({
  sessionId: z.string(),
  runId: z.string(),
  toolCallId: z.string(),
  seq: z.number(),
  text: z.string(),
})

export const inFlightSchema = z.object({
  runId: z.string(),
  parts: z.array(z.object({ requestIndex: z.number(), partIndex: z.number(), kind: z.enum(['text', 'reasoning', 'image', 'tool_input']), text: z.string(), seq: z.number(), tool: z.object({ id: z.string(), name: z.string() }).optional() })),
}).nullable()

export type InFlight = z.infer<typeof inFlightSchema>

const sessionIdInput = z.object({ sessionId: z.string().min(1) })

const attachmentInputSchema = z.union([
  z.object({ path: z.string().min(1) }).strict(),
  z.object({ name: z.string().min(1), mime: z.string().min(1), data: z.base64() }).strict(),
])

export const sessionContract = defineContract('session', '会话:建(落在某个空间里,建时定下、不能挪)、开分支、发消息、重试(从一条用户消息开新分支再答一次)、把旧版本恢复成当前对话、中止、答权限卡、改设置(模型、思考、权限、工作目录、工具……),改名、归档、置顶、删除;读会话列表(可按空间筛)、折出来的会话、账本记录、环境、待答的卡、在飞的半截回复、进了 blobs/ 的大内容。每个(会话, 分支)同时只有一轮在跑,不同分支各跑各的。一个会话只有一条当前对话(整份折账里的 currentBranchId),其余的分支是旧版本或旁支;不写 branchId 的消息(人发的、线程的回话、定时器的、后台命令的结果)都进当前对话。', {
  commands: {
    create: {
      description: '建一个会话,返回它的 id。id 不给就由后端生成;给的话只能是 1–128 个字母、数字、_ 或 -(它会拼进账本目录的路径)。kind 不给就按有没有 workdir 或 parentSessionId 定:有 = coding,都没有 = chat;coding 必须带 workdir(线程除外),chat 不许带;project 可以不带 workdir(没有目录的项目只读,它的线程也没有目录),不许有父。带 parentSessionId 的是线程:只能是 coding,父必须是存在、没删的 project 会话,或者自己不是线程的 coding 会话,workdir 不写就继承父会话的、写了必须相同,父会话内的序号 ordinal 由后端按建立顺序排(删了的也占号)。spaceId 是会话落在哪个空间(spaces.list 里的 id),不给就是缺省空间 default;不在清单里拒(SPACE_NOT_FOUND),正在删的拒(SPACE_DELETING)。线程的空间跟父会话走:spaceId 不写就是父会话的,写了必须相同(THREAD_SPACE_MISMATCH)。渠道会话(卡片上 channel 不为 null 的,接 IM 的那种)只有声明了渠道的扩展能建,这里带 channel 或任何不认识的字段整条拒(INVALID_INPUT)。settings 是建时就填好的设置,格子与 session.configure 的 set 相同(workdir 除外,它有自己的参数):有一格不合法就整个不建。没填 yolo 又不是线程的,设置 permissions.defaultYolo 开着就记成开,来源写明是新建时的缺省;之后再改那个缺省,不影响已经建好的会话',
      input: z.strictObject({ id: z.string().regex(SESSION_ID_PATTERN).optional(), kind: sessionKindSchema.optional(), spaceId: z.string().min(1).optional(), title: z.string().optional(), workdir: z.string().optional(), parentSessionId: z.string().min(1).optional(), settings: z.record(z.string().min(1), z.unknown()).optional() }),
      output: z.object({ id: z.string() }),
    },
    branch: {
      description: '从一条消息处开一条分支,它立刻成为当前对话,原来那条变成旧版本:记 branch/created(current: true),父分支是那条消息所在的分支。分支里的模型历史 = 父分支链上到这条消息为止(含)的部分 + 分支自己的消息;父分支之后的消息看不到。消息必须是这个会话里存在、没删的(MESSAGE_NOT_FOUND)。fromMessageId 写 null 是从会话开头开:父分支是根分支 main,记的 fromMessageId 也是 null,分支的历史是空的,之后往它 send 就是从头另起(第一条用户消息「改了再发」就这样:从开头开分支、发改过的那句);fromMessageId 必须写,不写不算从开头。消息所在的那条分支(从开头开的看根分支 main)正有一轮在跑时答 SESSION_RUNNING、什么都不记,不管消息是那一轮的还是更早的,先等它收场或先中止;当前对话正有一轮在跑时也一样。带渠道的会话(卡片 channel 不为 null,接微信这类 IM 的)不能开分支,答 CHANNEL_NO_BRANCH',
      input: z.object({ sessionId: z.string().min(1), fromMessageId: z.string().min(1).nullable(), title: z.string().optional() }),
      output: z.object({ branchId: z.string() }),
    },
    send: {
      description: '发一条用户消息到当前对话。branchId 不用写;写了就必须是当前对话那条,旧版本只能看,往上面发答 BRANCH_NOT_CURRENT、什么都不记(要接着它聊,先 session.restore)。每条消息有来源 origin(最初是谁在哪个会话说的):经这里发的来源就是这个会话自己,入参里没有 origin(带了也被丢掉);扩展在一次工具调用里替那一轮发的消息,来源照抄那一轮的。这条分支正忙时:来源与正在跑的这一轮来自同一个会话就并入它(插话,steered true);来自别的会话就排队(queued true,消息照样先落账),这一轮结束后按到达顺序单独起一轮,runId 是预先铸好的那一轮的;起那一轮时队列里与它来自同一个会话的后续消息一起并进去。别的分支在跑不影响。attachments 每项是 { path }(绝对路径,记成引用)或 { name, mime, data }(data 是 base64,写一次进会话的 files/ 再记成引用);任何一项不合格整条拒,不记消息、不开轮',
      input: z.object({ sessionId: z.string().min(1), text: z.string(), messageId: z.string().min(1).optional(), attachments: z.array(attachmentInputSchema).optional(), branchId: z.string().min(1).optional() }),
      output: z.object({ messageId: z.string(), runId: z.string(), steered: z.boolean(), queued: z.boolean() }),
    },
    retry: {
      description: '重试:让模型对一条用户消息再答一次。从这条消息处(含)开一条新分支(记 branch/created,父分支是这条消息所在的分支,没有标题),不加新的用户消息,直接在新分支上跑一轮,新分支立刻成为当前对话(current: true):run/start 记新分支、userMessageId 是这条消息;这一轮模型看到的历史到这条消息为止(含它),原来的回答和之后的消息都留在原分支上,那条变成旧版本,用 session.restore 换回去照旧接着聊(「改了再发」是同一套分支:从这条消息之前那条开分支、往新分支 send 新文字)。只收用户消息:不在这个会话里或已删答 MESSAGE_NOT_FOUND,是模型的回答答 NOT_A_USER_MESSAGE。这条消息所在的分支正有一轮在跑时答 SESSION_RUNNING、什么都不记,不管这条消息是那一轮在答的、插进那一轮的还是更早的,先等它收场或先中止;当前对话正有一轮在跑时也一样。带渠道的会话(卡片 channel 不为 null)不能重试,答 CHANNEL_NO_BRANCH。这一轮的来源是这个会话自己(重试是用户在这里做的),回答不往别的会话推。这条消息带的图片或 PDF 会话现在的模型看不了答 ATTACHMENT_UNSUPPORTED_BY_MODEL,不开分支。之后这一轮与 send 起的一样:流式块、账本记录、信号都照常,在这条新分支上 send 就是接着它聊,abort / inFlight 给这条分支的 id;turnSetup 被扩展拒发答 RUN_REJECTED(分支与 run/rejected 已落账)。答新分支 branchId、被重答的这条消息 messageId 与这一轮的 runId',
      input: z.object({ sessionId: z.string().min(1), messageId: z.string().min(1) }),
      output: z.object({ branchId: z.string(), messageId: z.string(), runId: z.string() }),
    },
    restore: {
      description: '把一条分支恢复成当前对话:记 branch/restored,原来的当前对话变成旧版本,两边的消息都不动,随时能再换回去。对比模型时「用这个」也是它。之后不写 branchId 的消息都进这一条。已经是当前对话就什么都不记。当前对话正有一轮在跑时答 SESSION_RUNNING、什么都不记,先等它收场或先中止;要恢复的那条自己在跑不影响',
      input: z.object({ sessionId: z.string().min(1), branchId: z.string().min(1) }),
      output: z.object({ branchId: z.string() }),
    },
    compact: {
      description: '立刻把一条分支(branchId 不给 = 当前对话)的历史压短,不看用量到没到线。怎么压由负责压缩的那只扩展定(登记了 answer compact 的;自带的是 history-compact:最近 4 轮原样留,之前的写成摘要或目录),关着自动压缩也照样能手动压。压完记一条 session/compacted(by 是哪只扩展,reason 写 manual;自动压的没有 reason),之后这条分支的每一轮都从这个落点接着,别的分支不受影响。会话有轮在跑(任何一条分支)时拒(SESSION_RUNNING,压到一半起了一轮也拒);压到一半会话有了新动静、算出来的落点已经不合法答 COMPACT_STALE;没有可压的答 NOTHING_TO_COMPACT;没压成答 COMPACT_FAILED;历史由那只扩展自己管理、它不压,答 HISTORY_KEPT_BY_EXTENSION(details 带 by 与 name);没有扩展负责压缩答 COMPACT_UNAVAILABLE。凡是没压成的都什么都不记,会话照旧。同一个会话一次压一个,后到的等前一个做完再按那时的历史算。答落点 throughMessageId、写进去的 summary 与是谁压的 by',
      input: z.object({ sessionId: z.string().min(1), branchId: z.string().min(1).optional() }),
      output: z.object({ throughMessageId: z.string(), summary: z.string(), by: z.string() }),
    },
    abort: {
      description: '中止正在跑的一轮:给 branchId 只停那条分支的,不给就停这个会话所有分支的。只停正在跑的这一轮;排队等着的轮照常按顺序起(它们来自别的会话,这里的中止不替它们做主)',
      input: z.object({ sessionId: z.string().min(1), branchId: z.string().min(1).optional() }),
      output: z.object({ aborted: z.boolean() }),
    },
    respondPermission: {
      description: '答一张权限卡:allow 放行这一次,deny 拒绝。卡的 alwaysLabel 不为 null 时还能答 always:放行这一次,并由发起这次调用的工具记住、以后同样的调用不再问(记住什么由工具定,alwaysLabel 就是它在按钮上的说法);账本 permission/answered 记 decision allow 加 always true。alwaysLabel 为 null 的卡答 always 整条拒(ALWAYS_NOT_OFFERED),卡照旧等着。扩展替人答(比如渠道里回的数字)只有 allow / deny',
      input: z.object({ sessionId: z.string().min(1), requestId: z.string().min(1), decision: z.enum(['allow', 'deny', 'always']) }),
      output: z.object({ answered: z.boolean() }),
    },
    rename: {
      description: '改会话标题:去掉首尾空白后记 session/renamed(by user),答记下的标题;去掉空白后是空的整条拒(TITLE_EMPTY);和现在一样不记。扩展(比如自动起标题)改名走扩展 api,记 by ext:<id>',
      input: z.object({ sessionId: z.string().min(1), title: z.string() }),
      output: z.object({ title: z.string() }),
    },
    archive: {
      description: '归档或取消归档:记 session/archived,答切完的值;和现在一样不记。归档只是收起来:账本、索引、发话都照旧,session.list 缺省不列它(给 archived: true 才列);会话归档不连带它的线程',
      input: z.object({ sessionId: z.string().min(1), archived: z.boolean() }),
      output: z.object({ archived: z.boolean() }),
    },
    pin: {
      description: '置顶或取消置顶:记 session/pinned,答切完的值;和现在一样不记。置顶记在会话自己的账本里,各端看到的一样;session.list 按最近更新排时置顶的排在前面(两段里各自仍按最近更新排),给 parent 列线程时照旧只按序号排',
      input: z.object({ sessionId: z.string().min(1), pinned: z.boolean() }),
      output: z.object({ pinned: z.boolean() }),
    },
    exit: {
      description: '用户把一个线程标成办完(ok true)或办不下去(ok false),和线程自己调 exit 一样:记 session/exited(by user),进程表里它那一行成 ended,summary 写进 end.summary。不是线程(没有父会话)的拒 NOT_A_THREAD。再对它说一句话,或者 reopen,它就不再算退出',
      input: z.object({ sessionId: z.string().min(1), ok: z.boolean(), summary: z.string().optional() }),
      output: z.object({ exited: z.literal(true) }),
    },
    reopen: {
      description: '撤掉一个线程的退出(用户点了「重开」):记 session/reopened,进程表里它回到按事实推的状态。没退出的不记,答 reopened false',
      input: sessionIdInput,
      output: z.object({ reopened: z.boolean() }),
    },
    delete: {
      description: '删会话(软删除):记 session/deleted。账本与文件都留在磁盘上,查询(get、ledger 这些)照旧读得到;session.list 不再列它,命令对它一律答 SESSION_NOT_FOUND,它的 id 也不能再拿来建会话。有轮在跑时先以 user 中止(每条在跑的分支记 run/end aborted),排着队的轮不再起,收场之后才记删除;删完这个会话的后台命令整组杀掉、工具的临时目录删掉。会话还有没删的线程时整条拒(SESSION_HAS_CHILDREN,先删线程)。答 aborted:删之前有没有正在跑的轮被中止',
      input: sessionIdInput,
      output: z.object({ deleted: z.literal(true), aborted: z.boolean() }),
    },
    configure: {
      description: '改会话的设置:set 是要填的格子,clear 是要清掉的格子(回到 agent 带的或缺省的值)。一次可以改几格,要么全成、要么全不改:有一格不合法就整条拒,账本一条不记。核心的格子:model { providerId, modelId },只收 models.list 里列着的(MODEL_NOT_FOUND);thinking 思考等级 用厂商自己的档名(off、on、minimal、low、medium、high、xhigh、max 里的几个),只收模型声明过的(THINKING_LEVEL_NOT_DECLARED),只影响这个会话,改模型的缺省用 models.setThinking;yolo 是不是直接动手,true 之后的工具调用一律不问人直接做(本该问的那些记 permission/waived,by yolo),false 照规矩问:表内的读写不问,表外的问一次 —— 表 = 读除敏感区(~/.ssh 这类、本后端的 store)以外的全部,写工作目录(它 .git 下的钩子与配置除外),bash 先问、用户放过的那类不问;workdir 工作目录的绝对路径,不能清掉(SETTING_REQUIRED),有轮在跑时不能换(SESSION_RUNNING),还有没删的线程的会话不能换(SESSION_HAS_CHILDREN);chat 会话选了工作目录就变成 coding 会话,历史照旧,从下一轮起用 coding 的指令与工具;tools 工具的挑选,工具 id 与集合名的数组(TOOL_NOT_FOUND)。扩展会另加格子(agent、指令、skill 这类),有哪些看 task.describe 的 settingRows。线程的 yolo 与 workdir 跟父会话走,不能单独改(YOLO_FOLLOWS_PROJECT、WORKDIR_FOLLOWS_PROJECT)。生效:yolo 当场,正在等的卡照旧等人答;其余从下一轮起,正在跑的这一轮从头到尾用它开始时的。换模型、工具或指令之后,服务商的缓存对不上,下一次请求要按全价重算整段历史。记一条 session/configured,只记真变了的格子,什么都没变就不记;答改完之后每一格的值与来源',
      input: z.strictObject({ sessionId: z.string().min(1), set: z.record(z.string().min(1), z.unknown()).optional(), clear: z.array(z.string().min(1)).optional() }),
      output: z.object({ settingRows: z.array(settingRowSchema) }),
    },
  },
  queries: {
    list: {
      description: '会话列表,删了的不列;按最近更新排、置顶的排在前面,游标分页。缺省只列没归档的,给 archived: true 只列归档了的(给 false 同缺省);给 parent 只列这个会话的子会话(线程),按序号 ordinal 排、不分置顶;给 channel 只列这个渠道的会话,再给 peerId 只列和这位对方的;给 spaceId 只列这个空间的(不在清单里的空间答空),不给列所有空间的。每张卡片带 spaceId。给 query 就按标题挑(列表挑选,规则见 docs/design/rewrite-2026-10/picking.md:比对前两边都做 NFKC 归一与小写,query 按空白切成几段、每段都要按顺序出现在标题里(子序列,中间可以隔字);登记了读法包的字还认它的读法,比如中文认拼音的全拼、首字母与字拼混打):只列标题挑得中的(没有标题的不列),先按命中档 match.tier(char 全是原字 > reading 用到整个读法(全拼)> initial 用到读法的开头(首字母或没打完的一截))、再按匹配分排,同档同分的按不给 query 时的顺序(置顶的在前、最近更新的在前;给 parent 时按序号);每张卡片多一格 match { tier, ranges },ranges 是标题里命中的字的位置(UTF-16 下标,含头不含尾,给界面高亮)。query 只有空白算没给',
      input: z.object({ cursor: z.string().optional(), limit: z.number().int().positive().optional(), archived: z.boolean().optional(), parent: z.string().min(1).optional(), spaceId: z.string().min(1).optional(), channel: z.object({ id: z.string().min(1), peerId: z.string().min(1).optional() }).optional(), query: z.string().optional() }),
      output: z.custom<Page<SessionCard>>(),
    },
    get: {
      description: '整份折出来的会话(全部分支的消息、通知、元数据、权限、扩展节点);大会话一份几十 MB,界面冷载与往上翻用 page',
      input: sessionIdInput,
      output: z.custom<FoldedSession>(),
    },
    page: {
      description: '一页消息(冷载与往上翻用,不读盘,从后端内存里那份折账切):在一条分支(branchId 不给 = 当前对话)的时间线上(契约 branchTimeline,与模型历史、界面摆放同一个函数)按轮切 —— 一轮 = 起头的用户消息加那一轮的各步,插在步之间的话归这一轮(契约 turnsOf)。不给 before 是最新那一页:从最新的轮往前,一轮一轮凑,凑够 limit 条消息就停,轮不拆开(所以一页可能比 limit 多出半轮,至少一轮);给 before(一条消息 id,通常是上一页答的 before)是它所在那一轮之前的那一页,before 不在这条分支的时间线上(不在、删了、在别的分支)答 MESSAGE_NOT_FOUND。limit 封顶 200。答 SessionPage:fold 是一份部分折账 —— meta、branches、currentBranchId、lastSeq 与整份一样(往下按 seq 接 session.ledger / GET /api/stream 的增量,契约 fold 对手里没有的消息是恒等的);messages 是这一页的消息(按 seq 排,与整份折账里那一条逐字相等;最新那一页另带为它预铸的那一轮还没起的排队消息);notices(这条分支链上的)、compactions(全部分支的,界面按落点在不在手里的消息里自己筛)与 ext 里各扩展的原始记录按 seq 归页:一条归到整份时间线上第一个摆放位置(条目的 at)大于它 seq 的那一格所在的页,也就是界面在整份上把它画在哪一格之前;比最后一格还晚的归最新那一页 —— 所以一页页拼起来不重不漏,画出来与整份一样;permissions 是这一页里那几轮的卡。另答:hasMoreBefore(更早还有轮)、before(翻下一页用的游标 = 这一页最早那一轮的第一条消息 id,没有更早的为 null)、messagesBefore(这条分支上这一页之前还有几条消息,压缩折痕数「压了几条」时加上它)、blocksBefore(这一页之前最后一轮的环境块 run/start.environment.blocks,第一轮的上下文更新折痕跟它比;之前没有轮为 null)、chain(这条分支的链:每一环的分支 id 与截到哪条 seq,null 是不截;后来经流到的通知按它判在不在这条分支上,部分折账里缺分叉点那条消息时 onBranchChain 判不准)。会话不在答 SESSION_NOT_FOUND,分支不在答 BRANCH_NOT_FOUND',
      input: z.object({ sessionId: z.string().min(1), branchId: z.string().min(1).optional(), before: z.string().min(1).optional(), limit: z.number().int().positive() }),
      output: z.custom<SessionPage>(),
    },
    ledger: {
      description: `账本记录,从某个 seq 之后。开着的会话在内存里留最近 ${SESSION_LEDGER_TAIL} 条已落账的记录,after 落在这一段里(after ≥ 这一段第一条的 seq − 1)就从内存答、不读盘,更早的才整本读盘再筛`,
      input: z.object({ sessionId: z.string().min(1), after: z.number().int().nonnegative().optional() }),
      output: z.custom<{ records: readonly SealedSessionRecord[] }>(),
    },
    memorySources: {
      description: '下一次请求会带上的说明原文与来源:system 是拼好的 system 各段(按发出去的次序,含核心按工具面加的工具用法段 tools),turn 是每轮块的 key(原文在 task.describe 的 memory.turn);by 是放进去的一方 —— ext:<扩展 id>(跑 memory 变换时记下,同一个 id 两只扩展都追加时记后一只),核心自己加的是 core。turnSetup 一轮里临时换掉的 system 不算',
      input: sessionIdInput,
      output: z.custom<MemorySources>(),
    },
    requestPreview: {
      description: '下一次请求开头那一截的成品,和发出去的逐字相同:system 是拼好的整段;tools 是工具面上每只工具发给模型的名字、说明与参数 schema,按发出去的次序;environment 是挂在下一条用户消息前面的环境块(<system-reminder>):轮级块里和这条分支(branchId 不给 = 当前对话)上一次发给模型的相比变了的格,消失的格写 (removed),第一轮与压缩之后第一轮全发;没有块是 null;providerId / modelId / thinking 是谁来答;text 是把这几样按发送次序连成的一份,给人看、复制、导出用。对话历史不在这里。只在发送那一刻才定的也不在这里:turnSetup 临时换的 system、临时加的块(promptEphemeral)、按发言人换的模型,request.before 改的请求参数',
      input: z.object({ sessionId: z.string().min(1), branchId: z.string().min(1).optional() }),
      output: z.custom<RequestPreview>(),
    },
    tools: {
      description: '工具目录(界面列「这一轮带了什么」用):登记表里的每只工具,按名字排。description 是给模型看的说明;origin 是登记它的一方(core 或 ext:<扩展 id>);onSurface 是它此刻在这个会话的工具面上',
      input: sessionIdInput,
      output: z.object({ items: z.array(toolCatalogItemSchema) }),
    },
    pendingPermissions: {
      description: '待答的权限卡;alwaysLabel 不为 null 的卡多一个选项「以后不再问」(按钮上写 alwaysLabel,答 always)',
      input: sessionIdInput,
      output: z.array(permissionCardSchema),
    },
    statuses: {
      description: '一批会话此刻的状态(会话列表每一行那一格用):running 是「有一条分支正在跑这一轮」,pendingPermissions 是「几张授权卡在等你」,lastRunOutcome 是当前对话上一轮的结局(completed / failed / aborted;从没跑过为 null)。status 方法与它逐字同源(session-commands 的 status()),批量只为省请求:一条会话一发的版本见扩展 api 的 sessions.status。查不到的 id 不在结果里(不报错 —— 列表里刚删掉的那条不该让整页失败)。上限 200 条',
      input: z.object({ sessionIds: z.array(z.string().min(1)).max(200) }),
      output: z.custom<Record<string, SessionStatus>>(),
    },
    inFlight: {
      description: '一条分支(branchId 不给 = 当前对话)在飞那一轮还没结束的块(断线重连补半截回复):每块的 text 是已经经 part.chunk 发出去的文字(还攒在 16ms 批里没发的不算),seq 是最后发出的那一批的 seq;之后到的 part.chunk 帧 seq 不大于它的丢掉、正好大一的接上,拼起来就是全文。还没发出过一批的块不列;块结束后不再列(全文在账本里:文字与思考在 part/end,工具参数在 toolCall/call)',
      input: z.object({ sessionId: z.string().min(1), branchId: z.string().min(1).optional() }),
      output: inFlightSchema,
    },
    toolOutput: {
      description: '一次工具调用的完整输出;送给模型的那份封顶 32KB,完整的存在会话目录的 outputs/ 里,会话关掉、后端重启都还在;会话删除、7 天没读过、或全部会话加起来超过 1GB 轮到它时清掉,清掉了答 cleared',
      input: z.object({ sessionId: z.string().min(1), callId: z.string().min(1) }),
      output: z.custom<ToolOutput>(),
    },
    blob: {
      description: '会话里一份进了 blobs/ 的内容,按 sha256 取:超过 64KB 的正文、思考、用户消息、压缩摘要、工具结果在账本里只留 { hash, bytes, mime } 引用,全文在这里。只给这个会话账本里引用过的哈希,没引用过的、别的会话的一律答 BLOB_NOT_FOUND;hash 是 64 位小写十六进制。引用的 mime 是 text/ 开头的答 text(按 UTF-8 解),别的(图片这类二进制,或引用没写 mime)答 base64;两种都带 hash、bytes(文件的字节数)与 mime(引用没写是 null)',
      input: z.object({ sessionId: z.string().min(1), hash: z.string().regex(BLOB_HASH_PATTERN) }),
      output: z.custom<SessionBlob>(),
    },
    budget: {
      description: '最近一次模型请求的上下文预算:system 按段、环境消息、工具按条(带来源)、历史按角色、图片与 PDF 附件按个各占多少字符与估算 token,加服务商报回的真实用量',
      input: sessionIdInput,
      output: z.custom<SessionBudget | null>(),
    },
  },
  signals: {
    'part.chunk': { description: '流式块:同一个块收到的文字约 16ms 合成一批发一帧,seq 按块从 1 数;块结束、出错或中止时先把攒着的发出去,所以一个块的最后一帧先于它的 part/end 记录;掉线期间的用 inFlight 补(它带已发出的文字与最后一批的 seq)', payload: partChunkSignalSchema, recover: 'inFlight' },
    'tool.output': { description: '工具跑着时的实时原始输出(bash 是终端里的原样输出,带颜色与光标控制),约 16ms 一批、seq 从 1 数;不落账,掉线期间的不补,工具结束后的结果在账本的 toolCall/result 里', payload: toolOutputSignalSchema, recover: null },
    'session.notice': { description: '会话里记了一条通知(notice/posted):别的会话替它干完的活的最终回复、要授权、状态或文件;通知不让这个会话跑一轮,下次跑时模型看得到它', payload: z.object({ sessionId: z.string(), id: z.string(), kind: z.enum(['reply', 'permission', 'status', 'file']) }), recover: 'get' },
  },
  errors: {
    SESSION_NOT_FOUND: '没有这个会话;命令对已删除的会话也答这个(查询照旧读得到)',
    SESSION_HAS_CHILDREN: '会话还有没删的线程:删会话、换会话的工作目录都要先删线程',
    SESSION_RUNNING: '有轮在跑,要等它收场或先中止:压缩时是这个会话的任何一轮;换工作目录时是这个会话的任何一轮;重试与开分支时是那条消息所在分支(从开头开的看根分支)上的那一轮,或当前对话上的那一轮;恢复旧版本时是当前对话上的那一轮,details 带 branchId 与 runId',
    COMPACT_STALE: '压缩压到一半,会话有了新动静,算出来的落点已经不合法;什么都没记,再压一次',
    NOTHING_TO_COMPACT: '没有可压的(自带的压缩:最近 4 轮原样保留,这条分支上只有 4 轮或更少,压过的从上次落点之后数)',
    COMPACT_FAILED: '没压成:写摘要的请求没成、压完仍然太长,或会话的模型不在模型目录里;什么都没记',
    HISTORY_KEPT_BY_EXTENSION: '这个对话的历史由负责压缩的那只扩展自己管理,它没有压;details 带 by(扩展 id)与 name',
    COMPACT_UNAVAILABLE: '现在没有扩展负责压缩',
    CHANNEL_NO_BRANCH: '带渠道的会话(卡片 channel 不为 null,接微信这类 IM 的)不能重试、不能开分支:渠道里只有一条对话,另开分支的回答不知道该不该发回去',
    TITLE_EMPTY: '标题去掉首尾空白后是空的',
    NOT_A_THREAD: '这个会话不是线程(没有父会话),没有退出这回事',
    MODEL_NOT_FOUND: '模型列表(models.list)里没有这个服务商的这个模型',
    WORKDIR_FOLLOWS_PROJECT: '线程的工作目录永远跟父会话的,不能单独换',
    SESSION_EXISTS: '这个 id 的会话已经有了(删了的也算);不给 id 就由后端生成',
    SESSION_ID_INVALID: '会话 id 只能是 1–128 个字母、数字、_ 或 -;不给 id 就由后端生成',
    MESSAGE_NOT_FOUND: '这个会话里没有这条消息,或它已删除',
    NOT_A_USER_MESSAGE: '这条消息是模型的回答;重试只收用户消息',
    BRANCH_NOT_FOUND: '这个会话里没有这条分支',
    BRANCH_NOT_CURRENT: '这条分支不是当前对话,不能往上面接着说;先用 session.restore 恢复它。details 带 branchId 与 currentBranchId',
    RUN_REJECTED: '这一轮被扩展拒发',
    NO_PENDING_PERMISSION: '没有这张待答的卡',
    ALWAYS_NOT_OFFERED: '这张卡没有「以后不再问」这一项(alwaysLabel 为 null),只能答 allow 或 deny',
    SETTING_UNKNOWN: '没有这一格设置;有哪些看 task.describe 的 settingRows',
    SETTING_INVALID: '这一格设置的值不合法',
    SETTING_REQUIRED: '这一格设置不能清掉',
    THINKING_LEVEL_NOT_DECLARED: '这个模型没有声明这一档思考',
    YOLO_FOLLOWS_PROJECT: '线程没有自己的 YOLO 开关,永远跟父会话的;要切就切父会话',
    CODING_WITHOUT_WORKDIR: 'coding 会话必须带工作目录(线程除外:它跟父会话,父会话没有工作目录它也没有)',
    CHAT_WITH_WORKDIR: '建 chat 会话时不带工作目录;要工作目录就建 coding 会话,或建好之后用 session.configure 选',
    PROJECT_WITH_PARENT: 'project 会话不能有父会话',
    PARENT_NOT_ALLOWED: '只有 coding 会话能带 parentSessionId(线程是 coding 会话)',
    PARENT_NOT_FOUND: '父会话不存在或已删除',
    PARENT_CANNOT_HAVE_THREADS: '父会话必须是 project 或 coding 会话,而且自己不是线程:chat 会话不能开线程,线程不能再开线程',
    THREAD_WORKDIR_MISMATCH: '线程的工作目录必须与父会话的相同;不写就继承父会话的',
    THREAD_SPACE_MISMATCH: '线程的空间必须与父会话的相同;spaceId 不写就是父会话的',
    SPACE_NOT_FOUND: '空间清单里没有这个空间',
    SPACE_DELETING: '这个空间正在删(或上次没删完),不能往里建会话',
    WORKDIR_NOT_ABSOLUTE: '工作目录必须是绝对路径(相对路径与 ~ 由客户端自己解析)',
    WORKDIR_NOT_FOUND: '工作目录不存在或不是目录',
    ATTACHMENT_PATH_NOT_ABSOLUTE: '附件路径必须是绝对路径(相对路径与 ~ 由客户端自己解析)',
    ATTACHMENT_NOT_FOUND: '附件不存在或读不了',
    ATTACHMENT_IS_DIRECTORY: '附件是目录',
    ATTACHMENT_TOO_LARGE: '附件超过 32MB',
    ATTACHMENT_TYPE_UNSUPPORTED: '附件不是普通文件(设备、管道、套接字这类不收)',
    ATTACHMENT_TEXT_TOO_LARGE: '文本附件超过 256KB:放进工作目录让模型用 read 读,或拆小',
    ATTACHMENT_UNSUPPORTED_BY_MODEL: '会话当前的模型看不了这种附件(图片或 PDF):换一个看得了的模型再发',
    BLOB_NOT_FOUND: '这个会话的账本里没有引用过这个哈希(没引用过的、别的会话的都答这个),或引用了但文件已不在',
  },
})

export type SessionContract = typeof sessionContract
