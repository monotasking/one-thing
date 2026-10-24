/**
 * **新后端账本的真店规模夹具**(S4-b 笔 3,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 3)。
 *
 * 旧档那一份(`seed-large-ledger.mjs`)写的是旧后端的 `events.jsonl`;这一份**直接写新后端的 store**,
 * 不经后端发消息:
 *  · `sessions/<id>/ledger.jsonl` —— 一行一条契约记录(`packages/contract/session-records.ts`),行形与
 *    `storage/storage-ledger.ts` 写出来的逐字同形(`{seq, time, type, data}`,首条 `ledger/opened`,seq 从 1 连续);
 *  · `sessions/<id>/blobs/<sha256>` —— 超过 64KB(`INLINE_LIMIT_BYTES`)的正文照后端的规矩进 blob,记录里只留
 *    `{ ref: {hash, bytes, mime} }`(`session/session-ledger.ts` 的 `offload` 同一条线);
 *  · `sessions-index.json` —— 与后端 `session/session-index.ts` 写出来的同形(版本 3、`rows[id] = {meta, lastSeq,
 *    byteLength}`,`meta` 就是契约 `foldAll` 折出来的那一份)。`byteLength` 与文件大小对得上,后端起来时
 *    `reconcile` 一条都不重扫 —— 这一句由 `packages/backend-next/session/__tests__/session-large-fixture.test.ts` 钉着。
 *
 * ── 量级(对着 09-10 用户那条真会话取,与旧档同量)────────────────────────────
 * 一条**大会话**:400 条消息(200 轮)、900 次工具调用、账本不小于 50MB、22 个大结果进 blob。字节的来源也照真店的
 * 形状摆:**消息扛高度、工具结果与请求配方扛字节**——
 *  · 每次请求一条 `request/recipe`,里面是这次发出去的消息指纹表,随轮数增长(真账本里最大的一笔「不上屏的字节」)。
 *    `recipeWindow` 封顶一条配方点名多少条(模拟压缩之后发出去的历史),缺省 600;
 *  · 工具结果的行内字节由 `targetBytes` **解出来**(先按空结果造一份量出固定字节,再把差额摊给行内结果;封顶
 *    60KB,压在 64KB 线下面),解到多少报出来;
 *  · 每次请求还有一条 `run/stage-changed` 与一条 `ext/cost/request`,每轮一条带环境块的 `run/start`,都是真后端
 *    会写的行(形照 10-24 在假服务商上跑出来的真账本抄)。
 * 外加一条**中会话**(给「切走」用)与几百条**小会话**(凑列表规模,笔 5 量 500 张卡用):小会话里有聊天、编程、
 * 项目与项目下的线程,时刻都早于大、中两条,所以列表第一页最上面是那两条。
 *
 * **复现性**:随机数是 mulberry32,种子在参数里;时刻从 `startedAt` 推,不读 `Date.now()`。同参数逐字节相同。
 *
 * ── 自检(`verifyNextStore`)──────────────────────────────────────────────
 * 从盘上读回每一本账:seq 连续、契约 `foldAll` 折得出、消息数 / 工具调用数 / lastSeq 与声称的一致、每一个 blob
 * 引用都有那个文件且大小与 sha256 对得上、索引行与重折出来的逐格相等。顺带把大会话「读 → 解析 → 折 → 序列化」
 * 四段各花多少毫秒量出来:那正是后端第一次打开这条会话要付的钱(`Session.open` 整本读并折)的离线读数。
 *
 * 用法:
 * ```js
 * import { seedNextStore, verifyNextStore } from './lib/seed-large-ledger-next.mjs'
 * const seeded = seedNextStore(store)              // 后端停着的时候写
 * const verified = verifyNextStore(store, seeded)  // 不对就抛,列出每一处
 * ```
 * 命令行(门用,只写临时目录):`node --import tsx scripts/lib/seed-large-ledger-next.mjs --store=<目录> [--profile=small]`,
 * 往 stdout 打一行 JSON `{ seeded, verified }`。要 `tsx` 是因为契约包是 `.ts` 源码。
 *
 * **只写调用方给的目录**:不认识 `~/.onething*`,也不读任何环境变量。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { foldAll } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, SESSION_LEDGER_VERSION } from '@onething/contract/session-records'
import { INLINE_LIMIT_BYTES } from '@onething/contract/shapes'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'

/** 与 `session/session-index.ts` 的 `SESSION_INDEX_VERSION` 同一个数(那边没导出;对不上时后端会整份重扫,测试抓得到)。 */
export const SESSIONS_INDEX_VERSION = 3

/** 一条「对话型」会话(大、中两条)的参数。 */
export const CONVERSATION_DEFAULTS = {
  /** 消息条数(一问一答两条)。 */
  messages: 400,
  /** 整条会话的工具调用次数(随机摊到各轮,总数精确)。 */
  toolCalls: 900,
  /** `ledger.jsonl` 的目标字节;0 = 不解尺寸,行内结果按 `resultBytes` 办。 */
  targetBytes: 50 * 1024 * 1024,
  /** `targetBytes` 为 0 时一次行内结果的字节。 */
  resultBytes: 4 * 1024,
  /** 解出来的行内结果封顶(压在 64KB 线下面,像真店那样留在行内)。 */
  maxInlineResultBytes: 60 * 1024,
  /** 一条配方最多点名多少条消息(模拟压缩之后发出去的历史)。 */
  recipeWindow: 600,
  /** 一条回复的正文字数。 */
  replyChars: 1500,
  /** 一句问话的字数。 */
  userChars: 120,
  /** 每隔几轮带一段思考;0 = 不带。 */
  reasoningEveryTurns: 3,
  reasoningChars: 420,
  /** 越过 64KB 线、真的落 `blobs/` 的大结果个数与字节。 */
  largeResults: 22,
  largeResultBytes: 800 * 1024,
  /**
   * 收尾记一条 `session/compacted`,落点是最后一条回答(摘要约 1KB)。真店那种长会话本来就压过;更要紧的是门要在
   * 这条会话上真跑一轮(`!stream`):假服务商的模型窗口只有 8K,不压的话 `history-compact` 会把那一轮判失败
   * (「压缩后最近 4 轮加摘要仍超出模型窗口的 80%」)。压过之后下一轮的历史 = 摘要 + 新问话。
   */
  compactAtEnd: true,
  /** 会话种类;大、中两条缺省是聊天会话(没有工作目录,旧树上是一行顶层会话,不会被收进项目组里)。 */
  kind: 'chat',
  workdir: undefined,
  title: '真店规模 · 大会话',
}

/** 整个 store 的参数。 */
export const STORE_DEFAULTS = {
  large: { id: 'nx-large', title: '真店规模 · 大会话' },
  medium: { id: 'nx-medium', title: '真店规模 · 中会话', messages: 120, toolCalls: 60, targetBytes: 0, resultBytes: 6 * 1024, largeResults: 0 },
  /** 小会话条数(不含项目下的线程)。 */
  fillers: 520,
  /** 每隔几条小会话出一个项目(带 `threadsPerProject` 条线程)。 */
  projectEvery: 12,
  threadsPerProject: 2,
  seed: 20261024,
  startedAt: Date.UTC(2026, 9, 20, 9, 0, 0),
  msPerRecord: 40,
}

/** 命令行 `--profile=small`:几秒内造完的一份,形与缺省档相同(测试与冒烟用)。 */
export const SMALL_STORE = {
  large: { messages: 40, toolCalls: 60, targetBytes: 2 * 1024 * 1024, largeResults: 2, largeResultBytes: 70 * 1024 },
  medium: { messages: 12, toolCalls: 6 },
  fillers: 30,
}

/* ── 确定性随机与正文料 ─────────────────────────────────────────────────── */

function mulberry32(seed) {
  let a = seed >>> 0
  return function next() {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const PROSE = [
  '这一段是夹具正文,长度取一条正常回答的量级:它要在屏幕上真的占掉几行,整棵树的高度才与真店同量级。',
  '排版的开销记在行盒与块盒上,而不是记在字符本身,所以这里不追求内容像不像,只追求行数与块数像。',
  '新后端的账本是唯一的真相,打开一条会话要把整本读进来、逐条折一遍,这份夹具量的正是那一笔钱。',
  '工具结果通常是一大段被输出预算截断过的文本,压在六十四千字节那条线下面,于是它留在账本行里。',
  '越过那条线的少数几个走内容寻址的 blob,账本行里只留一个引用,这条规矩由后端的账本写门说了算。',
  '每次请求都有一条配方记下发出去的是哪几条消息,它随着会话变长而变长,是账本里最大的一笔不上屏的字节。',
]
const CODE = [
  'export function foldLedger(records: readonly SealedSessionRecord[]): FoldedSession {',
  '  let state = emptyFold(records[0]?.data.id ?? "unknown")',
  '  for (const record of records) state = fold(state, record)',
  '  return state',
  '}',
  'const budget = { firstPaintMs: 16, poolHitMs: 100, coldLoadMs: 300, warmSwitchMs: 50 }',
]
const TABLE = [
  '| 动作 | 读数 | 预算 | 结论 |',
  '| --- | --- | --- | --- |',
  '| 点会话行首帧 | 12ms | 16ms | 绿 |',
  '| 池命中上屏 | 84ms | 100ms | 绿 |',
  '| 冷载首屏 | 271ms | 300ms | 绿 |',
]

/** 一大块料(约 600KB,散文 / 代码 / 表格轮着来、一句一段)。之后一切「给我 N 字节」都是在它上面切一刀。 */
function buildStock(rng) {
  const parts = []
  let bytes = 0
  let cursor = Math.floor(rng() * 7)
  while (bytes < 600 * 1024) {
    const flavour = Math.floor(bytes / (24 * 1024)) % 3
    const piece = flavour === 0
      ? `${PROSE[cursor % PROSE.length]}\n\n`
      : flavour === 1 ? `${CODE[cursor % CODE.length]}\n` : `${TABLE[cursor % TABLE.length]}\n`
    parts.push(piece)
    bytes += Buffer.byteLength(piece, 'utf8')
    cursor += 1
  }
  const text = parts.join('')
  return { text, bytesPerChar: Buffer.byteLength(text, 'utf8') / text.length }
}

/** 从料里按字符切出 ≈ `bytes` 字节(UTF-8)的一段,从 `offset` 起、不够就绕回开头。不劈多字节字符。 */
function cut(stock, offset, bytes) {
  if (bytes <= 0) return ''
  const { text } = stock
  let chars = Math.max(1, Math.round(bytes / stock.bytesPerChar))
  let out = ''
  for (let round = 0; round < 6; round += 1) {
    const start = offset % text.length
    const pieces = []
    let need = chars
    let at = start
    while (need > 0) {
      const piece = text.slice(at, at + need)
      pieces.push(piece)
      need -= piece.length
      at = 0
    }
    out = pieces.join('')
    const got = Buffer.byteLength(out, 'utf8')
    if (Math.abs(got - bytes) <= Math.max(8, bytes * 0.002)) break
    chars = Math.max(1, Math.round(chars * (bytes / got)))
  }
  return out
}

const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const hash16 = (value) => sha256(value).slice(0, 16)

/* ── 记账的手:seq 与时刻由它发,行形与 `storage-ledger.ts` 的 `writeLine` 逐字同形 ──────────── */

function createLedgerWriter(sessionId, startAt, msPerRecord) {
  const records = []
  let time = startAt
  const push = (type, data) => {
    time += msPerRecord
    const record = { seq: records.length + 1, time, type, data }
    records.push(record)
    return record
  }
  push('ledger/opened', { ledger: 'session', version: SESSION_LEDGER_VERSION, id: sessionId })
  return { records, push, now: () => time }
}

const TOOL_BUDGET_SEGMENTS = [
  { group: 'system', name: 'agent', chars: 277, tokens: 70 },
  { group: 'system', name: 'tools', chars: 553, tokens: 139 },
  { group: 'tools', name: 'bash', chars: 208, tokens: 52, origin: 'core' },
  { group: 'tools', name: 'read', chars: 343, tokens: 86, origin: 'core' },
  { group: 'tools', name: 'send_file', chars: 350, tokens: 88, origin: 'core' },
  { group: 'tools', name: 'write', chars: 212, tokens: 53, origin: 'core' },
]

function budgetOf(runId, historyChars) {
  const segments = [
    ...TOOL_BUDGET_SEGMENTS,
    { group: 'environment', name: `${runId}#environment`, chars: 235, tokens: 59 },
    { group: 'history', name: 'user', chars: Math.round(historyChars * 0.1), tokens: Math.round(historyChars * 0.025) },
    { group: 'history', name: 'assistant', chars: Math.round(historyChars * 0.3), tokens: Math.round(historyChars * 0.075) },
    { group: 'history', name: 'tool', chars: Math.round(historyChars * 0.6), tokens: Math.round(historyChars * 0.15) },
  ]
  const totalChars = segments.reduce((sum, s) => sum + s.chars, 0)
  const totalTokens = segments.reduce((sum, s) => sum + s.tokens, 0)
  return { method: 'chars/4', segments, totalChars, totalTokens, calibration: 1 }
}

function environmentOf(kind, workdir, day) {
  const blocks = []
  if (workdir) blocks.push({ key: 'workdir', text: `${workdir}(macOS,zsh)` })
  blocks.push({ key: 'permissions', text: kind === 'chat' ? '读文件不问;写文件、跑命令先问' : 'YOLO 模式:读写文件、跑命令都不问,直接做' })
  blocks.push({ key: 'date', text: day })
  return blocks
}

const dayOf = (time) => new Date(time).toISOString().slice(0, 10)

const TOOL_KINDS = ['read', 'read', 'bash', 'read', 'bash', 'write', 'read', 'bash', 'read', 'write']

function toolArgsOf(toolId, k) {
  if (toolId === 'read') return { path: `src/feature-${k % 41}/module-${k % 13}.ts` }
  if (toolId === 'bash') return { command: `rg -n "foldLedger|SessionIndex" packages --glob '!**/node_modules/**' | head -${20 + (k % 30)}` }
  return { path: `src/feature-${k % 41}/notes-${k % 7}.md`, content: `第 ${k} 次写入:改动摘要与理由。` }
}

/**
 * 一条对话型会话的全部记录。`resultBytes` 是一次行内结果的字节(大结果不算),`dry` 时行内结果是空串 ——
 * 拿来量「除了行内结果以外有多少字节」。
 */
function buildConversation(sessionId, options, context, resultBytes) {
  const { stock } = context
  const rng = mulberry32(context.seed ^ hashSeed(sessionId))
  const turns = Math.max(1, Math.floor(options.messages / 2))
  const callsPerTurn = new Array(turns).fill(0)
  for (let k = 0; k < options.toolCalls; k += 1) callsPerTurn[Math.floor(rng() * turns)] += 1
  const largeAt = new Set()
  if (options.largeResults > 0 && options.toolCalls > 0) {
    const stride = options.toolCalls / options.largeResults
    for (let j = 0; j < options.largeResults; j += 1) largeAt.add(Math.min(options.toolCalls - 1, Math.floor(j * stride + stride / 2)))
  }

  const writer = createLedgerWriter(sessionId, options.startAt, context.msPerRecord)
  const { push } = writer
  const blobs = new Map()
  push('session/created', {
    kind: options.kind,
    spaceId: DEFAULT_SPACE_ID,
    title: options.title,
    ...(options.workdir ? { workdir: options.workdir } : {}),
  })

  const providerId = 'fake'
  const modelId = 'fake-1'
  const systemHash = hash16(`system:${options.kind}`)
  const recipeHashes = []
  const recipeEntries = (count) => {
    while (recipeHashes.length < count) recipeHashes.push(hash16(`${sessionId}:msg:${recipeHashes.length}`))
    const take = Math.min(count, options.recipeWindow)
    const out = new Array(take)
    for (let i = 0; i < take; i += 1) out[i] = { seq: i, contentHash: recipeHashes[count - take + i] }
    return out
  }

  let modelMessages = 0
  let historyChars = 0
  let callIndex = 0
  let inlineResults = 0
  let inlineResultBytes = 0
  let recipeBytes = 0
  let lastMessageId = ''
  let firstMessageId = ''
  for (let turn = 0; turn < turns; turn += 1) {
    const userId = `${sessionId}-u${turn}`
    const runId = `${sessionId}-r${turn}`
    if (!firstMessageId) firstMessageId = userId
    const userText = `第 ${turn + 1} 问 —— ${cut(stock, turn * 977 + 13, options.userChars * 2)}`
    push('message/user', { id: userId, branchId: ROOT_BRANCH_ID, content: userText, attachments: [], source: 'user' })
    const environment = environmentOf(options.kind, options.workdir, dayOf(writer.now()))
    push('run/start', {
      runId, branchId: ROOT_BRANCH_ID, userMessageId: userId, origin: { sessionId, messageId: userId },
      providerId, modelId, environmentHash: hash16(JSON.stringify(environment)), environment: { blocks: environment },
    })
    modelMessages += 1
    historyChars += userText.length
    const calls = callsPerTurn[turn]
    const reasoning = options.reasoningEveryTurns > 0 && turn % options.reasoningEveryTurns === 0
    for (let request = 0; request <= calls; request += 1) {
      push('run/stage-changed', { runId, stage: 'request.before', by: 'ext:history-compact', fields: ['params'] })
      const recipe = push('request/recipe', {
        runId, requestIndex: request, providerId, modelId, systemHash, messages: recipeEntries(modelMessages),
        environmentHash: hash16(`env:${turn}`), budget: budgetOf(runId, historyChars),
      })
      recipeBytes += Buffer.byteLength(JSON.stringify(recipe), 'utf8') + 1
      let partIndex = 0
      const startedAt = writer.now()
      if (reasoning && request === 0) {
        push('part/end', {
          runId, requestIndex: request, partIndex, kind: 'reasoning', content: cut(stock, turn * 331 + 7, options.reasoningChars * 2),
          annotations: {}, startedAt, endedAt: startedAt + 300,
        })
        partIndex += 1
      }
      const usage = { inputTokens: 900 + Math.round(historyChars / 4), outputTokens: 40 + Math.floor(rng() * 400) }
      if (request < calls) {
        push('request/response', { runId, requestIndex: request, usage, finish: 'tool_calls' })
        push('ext/cost/request', { runId, requestIndex: request, purpose: 'turn', providerId, modelId, usage, usd: 0 })
        const toolId = TOOL_KINDS[callIndex % TOOL_KINDS.length]
        const callId = `${sessionId}-t${turn}-${request}`
        push('toolCall/call', { runId, requestIndex: request, id: callId, toolId, args: toolArgsOf(toolId, callIndex) })
        let text
        if (largeAt.has(callIndex)) {
          const body = cut(stock, callIndex * 7919 + 3, options.largeResultBytes)
          const bytes = Buffer.from(body, 'utf8')
          if (bytes.length <= INLINE_LIMIT_BYTES) throw new Error(`大结果必须超过 ${INLINE_LIMIT_BYTES} 字节才会进 blob(给的是 ${bytes.length})`)
          const hash = sha256(bytes)
          blobs.set(hash, bytes)
          text = { ref: { hash, bytes: bytes.length, mime: 'text/plain' } }
        } else {
          text = resultBytes > 0 ? cut(stock, callIndex * 6151 + 11, resultBytes) : ''
          if (Buffer.byteLength(text, 'utf8') > INLINE_LIMIT_BYTES) throw new Error(`行内结果越过了 ${INLINE_LIMIT_BYTES} 字节,后端会把它挪进 blob`)
          inlineResults += 1
          inlineResultBytes += Buffer.byteLength(text, 'utf8')
        }
        push('toolCall/result', { runId, id: callId, result: { text }, ok: true, decision: 'allow' })
        callIndex += 1
        modelMessages += 2
        historyChars += 200 + (typeof text === 'string' ? text.length : 2000)
        continue
      }
      const reply = `第 ${turn + 1} 答 —— ${cut(stock, turn * 1531 + 29, options.replyChars * 2)}`
      push('part/end', {
        runId, requestIndex: request, partIndex, kind: 'text', content: reply, annotations: {}, startedAt, endedAt: startedAt + 1200,
      })
      push('request/response', { runId, requestIndex: request, usage, finish: 'stop' })
      push('ext/cost/request', { runId, requestIndex: request, purpose: 'turn', providerId, modelId, usage, usd: 0 })
      push('run/end', { runId, outcome: 'completed' })
      modelMessages += 1
      historyChars += reply.length
      lastMessageId = runId
    }
  }
  if (options.compactAtEnd && lastMessageId) {
    push('session/compacted', {
      throughMessageId: lastMessageId,
      summary: `【摘要】此前 ${turns} 轮:${cut(stock, 4099, 1200)}`,
      by: 'ext:history-compact',
    })
  }
  return {
    records: writer.records,
    blobs,
    endsAt: writer.now(),
    stats: { turns, messages: turns * 2, toolCalls: callIndex, inlineResults, inlineResultBytes, recipeBytes, firstMessageId, lastMessageId },
  }
}

function hashSeed(text) {
  return Number.parseInt(hash16(text).slice(0, 8), 16)
}

const linesOf = (records) => records.map((record) => `${JSON.stringify(record)}\n`).join('')

/** 解尺寸:先按空结果量出固定字节,把差额摊给行内结果,再造;不够就补一次(至多三次)。 */
function solveConversation(sessionId, options, context) {
  if (!options.targetBytes) {
    const built = buildConversation(sessionId, options, context, options.resultBytes)
    return { ...built, text: linesOf(built.records), resultBytes: options.resultBytes }
  }
  const dry = buildConversation(sessionId, options, context, 0)
  const fixed = Buffer.byteLength(linesOf(dry.records), 'utf8')
  const inline = Math.max(1, dry.stats.inlineResults)
  let resultBytes = Math.max(256, Math.ceil(((options.targetBytes - fixed) / inline) * 1.01))
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (resultBytes > options.maxInlineResultBytes) {
      throw new Error(
        `解不出:除行内结果外已有 ${fixed} 字节,${inline} 个行内结果要各 ${resultBytes} 字节才到 ${options.targetBytes},`
        + `超过封顶 ${options.maxInlineResultBytes};调大 recipeWindow / toolCalls 或调小 targetBytes`,
      )
    }
    const built = buildConversation(sessionId, options, context, resultBytes)
    const text = linesOf(built.records)
    const bytes = Buffer.byteLength(text, 'utf8')
    if (bytes >= options.targetBytes) return { ...built, text, resultBytes }
    resultBytes += Math.ceil(((options.targetBytes - bytes) / inline) * 1.02) + 16
  }
  throw new Error(`三次都没解到 ${options.targetBytes} 字节`)
}

/** 一条小会话:一到两轮,不带工具。 */
function buildFiller(sessionId, created, startAt, context, index) {
  const writer = createLedgerWriter(sessionId, startAt, context.msPerRecord)
  const { push } = writer
  push('session/created', { spaceId: DEFAULT_SPACE_ID, ...created })
  const turns = 1 + (index % 2)
  let lastMessageId = ''
  for (let turn = 0; turn < turns; turn += 1) {
    const userId = `${sessionId}-u${turn}`
    const runId = `${sessionId}-r${turn}`
    push('message/user', { id: userId, branchId: ROOT_BRANCH_ID, content: cut(context.stock, index * 211 + turn * 37, 90), attachments: [], source: 'user' })
    const environment = environmentOf(created.kind, created.workdir, dayOf(writer.now()))
    push('run/start', {
      runId, branchId: ROOT_BRANCH_ID, userMessageId: userId, origin: { sessionId, messageId: userId },
      providerId: 'fake', modelId: 'fake-1', environmentHash: hash16(JSON.stringify(environment)), environment: { blocks: environment },
    })
    push('request/recipe', {
      runId, requestIndex: 0, providerId: 'fake', modelId: 'fake-1', systemHash: hash16(`system:${created.kind}`),
      messages: Array.from({ length: turn * 2 + 1 }, (_, i) => ({ seq: i, contentHash: hash16(`${sessionId}:msg:${i}`) })),
      environmentHash: hash16(`env:${turn}`), budget: budgetOf(runId, 400 * (turn + 1)),
    })
    const startedAt = writer.now()
    push('part/end', { runId, requestIndex: 0, partIndex: 0, kind: 'text', content: cut(context.stock, index * 401 + turn * 53, 600), annotations: {}, startedAt, endedAt: startedAt + 400 })
    push('request/response', { runId, requestIndex: 0, usage: { inputTokens: 600, outputTokens: 120 }, finish: 'stop' })
    push('run/end', { runId, outcome: 'completed' })
    lastMessageId = runId
  }
  return { records: writer.records, blobs: new Map(), text: linesOf(writer.records), stats: { turns, messages: turns * 2, toolCalls: 0, lastMessageId } }
}

/* ── 落盘 ──────────────────────────────────────────────────────────────── */

function assertNotUserStore(store) {
  const resolved = path.resolve(store)
  const home = homedir()
  for (const name of ['.onething', '.onething-next']) {
    const forbidden = path.join(home, name)
    if (resolved === forbidden || resolved.startsWith(`${forbidden}${path.sep}`)) throw new Error(`夹具只写临时目录,不写 ${forbidden}`)
  }
  if (path.basename(resolved).startsWith('.onething')) throw new Error(`夹具只写临时目录:${resolved}`)
}

/**
 * 成本扩展的跨会话用量账(`extensions/cost/cost-usage-book.ts`):`<store>/ext/cost/derived/usage.json`,版本 2,
 * `days[本机时区的日子][spaceId]["provider/model"]` 一格累计,`throughSessions[会话] = 折到的 seq`。
 *
 * 为什么夹具要写它:这份文件不在时,后端一起来就在后台把**每一本账**从 seq 0 读到尾(经 `Sessions.open`,于是
 * 600 多条会话、包括那条 50MB 的,全被打开并折好留在内存里)—— 门要量的「第一次打开这条会话」就被它悄悄提前付掉了,
 * 量出来的是热的。真店里这份文件一直在、游标与每本账的 lastSeq 相等,一条会话都不开。累计规则与
 * `cost-usage-days.ts` 的 `addRequest` 逐格同一句(夹具的 usd 恒 0,不涉及取整)。
 */
const COST_USAGE_VERSION = 2

function createCostUsage() {
  const days = {}
  const throughSessions = {}
  const pad = (n) => String(n).padStart(2, '0')
  const localDay = (ms) => {
    const d = new Date(ms)
    return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  return {
    add(sessionId, spaceId, records) {
      for (const record of records) {
        if (record.type !== 'ext/cost/request') continue
        const { providerId, modelId, usage, usd } = record.data
        const models = ((days[localDay(record.time)] ??= {})[spaceId] ??= {})
        const totals = (models[`${providerId}/${modelId}`] ??= { requests: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, reasoningTokens: 0, usd: 0, unpriced: 0 })
        totals.requests += 1
        totals.inputTokens += usage.inputTokens
        totals.outputTokens += usage.outputTokens
        totals.cachedInputTokens += usage.cachedInputTokens ?? 0
        totals.reasoningTokens += usage.reasoningTokens ?? 0
        if (usd === null) totals.unpriced += 1
        else totals.usd += usd
      }
      throughSessions[sessionId] = records.at(-1)?.seq ?? 0
    },
    write(store) {
      const dir = path.join(store, 'ext', 'cost', 'derived')
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'usage.json'), `${JSON.stringify({ version: COST_USAGE_VERSION, days, throughSessions }, null, 2)}\n`, { mode: 0o600 })
    },
  }
}

function writeSession(store, sessionId, built, costUsage) {
  const dir = path.join(store, 'sessions', sessionId)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'ledger.jsonl'), built.text, { mode: 0o600 })
  if (built.blobs.size > 0) {
    mkdirSync(path.join(dir, 'blobs'), { recursive: true })
    for (const [hash, bytes] of built.blobs) writeFileSync(path.join(dir, 'blobs', hash), bytes, { mode: 0o600 })
  }
  const fold = foldAll(sessionId, built.records)
  costUsage.add(sessionId, fold.meta.spaceId, built.records)
  return { meta: fold.meta, lastSeq: fold.lastSeq, byteLength: Buffer.byteLength(built.text, 'utf8') }
}

/**
 * 造一个新后端 store(后端必须停着)。答每条会话声称的数目,门与测试拿它对后端的回答。
 * `options.large` / `options.medium` 逐格覆盖 `CONVERSATION_DEFAULTS`(及 `STORE_DEFAULTS` 里那两条的缺省)。
 */
export function seedNextStore(store, options = {}) {
  assertNotUserStore(store)
  const startedWrite = Date.now()
  const opts = { ...STORE_DEFAULTS, ...options }
  const rng = mulberry32(opts.seed)
  const context = { seed: opts.seed, stock: buildStock(rng), msPerRecord: opts.msPerRecord }
  mkdirSync(path.join(store, 'sessions'), { recursive: true })

  const rows = {}
  const order = []
  const costUsage = createCostUsage()
  const fillerCreated = []
  const projects = []
  let fillerAt = opts.startedAt - (opts.fillers + 1) * 3 * 3600 * 1000
  let fillerBytes = 0
  let threads = 0
  for (let index = 0; index < opts.fillers; index += 1) {
    const id = `nx-f${String(index).padStart(4, '0')}`
    let created
    if (opts.projectEvery > 0 && index % opts.projectEvery === opts.projectEvery - 1) {
      created = { kind: 'project', title: `项目 ${index}`, workdir: `/work/project-${index}` }
      projects.push(id)
    } else if (index % 5 === 1 || index % 5 === 3) {
      created = { kind: 'coding', title: `编程会话 ${index}`, workdir: `/work/repo-${index % 37}` }
    } else {
      created = { kind: 'chat', title: `聊天 ${index} —— ${cut(context.stock, index * 89, 30).replace(/\s+/g, ' ').trim()}` }
    }
    fillerAt += 3 * 3600 * 1000
    const built = buildFiller(id, created, fillerAt, context, index)
    rows[id] = writeSession(store, id, built, costUsage)
    order.push(id)
    fillerBytes += rows[id].byteLength
    fillerCreated.push(id)
    if (created.kind === 'project') {
      for (let t = 1; t <= opts.threadsPerProject; t += 1) {
        const threadId = `${id}-th${t}`
        fillerAt += 60 * 1000
        const thread = buildFiller(threadId, { kind: 'coding', title: `线程 ${t}`, workdir: created.workdir, parentSessionId: id, ordinal: t }, fillerAt, context, index + t)
        rows[threadId] = writeSession(store, threadId, thread, costUsage)
        order.push(threadId)
        fillerBytes += rows[threadId].byteLength
        threads += 1
      }
    }
  }

  const conversation = (which, startAt) => {
    const merged = { ...CONVERSATION_DEFAULTS, ...STORE_DEFAULTS[which], ...(options[which] ?? {}), startAt }
    const built = solveConversation(merged.id, merged, context)
    rows[merged.id] = writeSession(store, merged.id, built, costUsage)
    order.push(merged.id)
    const blobBytes = [...built.blobs.values()].reduce((sum, b) => sum + b.length, 0)
    return {
      built,
      stats: {
        sessionId: merged.id, title: merged.title, bytes: rows[merged.id].byteLength, records: built.records.length,
        lastSeq: rows[merged.id].lastSeq, blobs: built.blobs.size, blobBytes, resultBytes: built.resultBytes,
        recipeWindow: merged.recipeWindow, ...built.stats,
      },
    }
  }
  const large = conversation('large', opts.startedAt)
  const medium = conversation('medium', large.built.endsAt + 60 * 1000)

  const index = { version: SESSIONS_INDEX_VERSION, rows }
  const indexText = `${JSON.stringify(index, null, 2)}\n`
  writeFileSync(path.join(store, 'sessions-index.json'), indexText, { mode: 0o600 })
  costUsage.write(store)

  const cards = Object.values(rows).filter((row) => !row.meta.deleted && !row.meta.archived).length
  return {
    store: path.resolve(store),
    large: large.stats,
    medium: medium.stats,
    fillers: { sessions: opts.fillers, projects: projects.length, threads, bytes: fillerBytes },
    sessions: order.length,
    cards,
    indexBytes: Buffer.byteLength(indexText, 'utf8'),
    writeMs: Date.now() - startedWrite,
  }
}

/* ── 自检 ──────────────────────────────────────────────────────────────── */

function refsIn(record) {
  const out = []
  const visit = (value) => {
    if (!value || typeof value !== 'object') return
    if (typeof value.ref === 'object' && value.ref && typeof value.ref.hash === 'string') out.push(value.ref)
    for (const child of Object.values(value)) visit(child)
  }
  visit(record.data)
  return out
}

function isDeepEqual(a, b) {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b))
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]))
}

/**
 * 从盘上读回、逐条核对。不对就抛(列出每一处);对就答大会话四段的离线读数与每条会话的核对数。
 */
export function verifyNextStore(store, seeded) {
  const problems = []
  const indexPath = path.join(store, 'sessions-index.json')
  const index = JSON.parse(readFileSync(indexPath, 'utf8'))
  if (index.version !== SESSIONS_INDEX_VERSION) problems.push(`索引版本 ${index.version} ≠ ${SESSIONS_INDEX_VERSION}`)
  const ids = Object.keys(index.rows ?? {})
  if (ids.length !== seeded.sessions) problems.push(`索引 ${ids.length} 行 ≠ 声称的 ${seeded.sessions} 条会话`)
  let blobRefs = 0
  let large
  for (const id of ids) {
    const file = path.join(store, 'sessions', id, 'ledger.jsonl')
    const t0 = performance.now()
    const text = readFileSync(file, 'utf8')
    const t1 = performance.now()
    const records = []
    let cursor = 0
    while (cursor < text.length) {
      const newline = text.indexOf('\n', cursor)
      if (newline < 0) { problems.push(`${id}:最后一行没有换行`); break }
      records.push(JSON.parse(text.slice(cursor, newline)))
      cursor = newline + 1
    }
    const t2 = performance.now()
    records.forEach((record, i) => { if (record.seq !== i + 1) problems.push(`${id}:第 ${i + 1} 条的 seq 是 ${record.seq}`) })
    if (records[0]?.type !== 'ledger/opened') problems.push(`${id}:第一条不是 ledger/opened`)
    const fold = foldAll(id, records)
    const t3 = performance.now()
    const row = index.rows[id]
    const size = statSync(file).size
    if (row.byteLength !== size) problems.push(`${id}:索引 byteLength ${row.byteLength} ≠ 文件 ${size}`)
    if (row.lastSeq !== fold.lastSeq) problems.push(`${id}:索引 lastSeq ${row.lastSeq} ≠ 折出来的 ${fold.lastSeq}`)
    if (!isDeepEqual(row.meta, fold.meta)) problems.push(`${id}:索引 meta 与重折的不一致`)
    for (const record of records) {
      for (const ref of refsIn(record)) {
        blobRefs += 1
        const blob = path.join(store, 'sessions', id, 'blobs', ref.hash)
        if (!existsSync(blob)) { problems.push(`${id}:悬空的 blob 引用 ${ref.hash}`); continue }
        const bytes = readFileSync(blob)
        if (bytes.length !== ref.bytes) problems.push(`${id}:blob ${ref.hash} 大小 ${bytes.length} ≠ 引用里的 ${ref.bytes}`)
        if (sha256(bytes) !== ref.hash) problems.push(`${id}:blob ${ref.hash} 的 sha256 对不上`)
      }
    }
    const claimed = id === seeded.large.sessionId ? seeded.large : id === seeded.medium.sessionId ? seeded.medium : null
    if (claimed) {
      const messages = fold.messages.filter((m) => !m.deleted)
      const toolParts = messages.reduce((sum, m) => sum + (m.role === 'assistant' ? m.parts.filter((p) => p.kind === 'tool').length : 0), 0)
      const pendingTools = messages.reduce((sum, m) => sum + (m.role === 'assistant' ? m.parts.filter((p) => p.kind === 'tool' && p.status !== 'done').length : 0), 0)
      const unfinished = messages.filter((m) => m.role === 'assistant' && m.status !== 'completed').length
      if (messages.length !== claimed.messages) problems.push(`${id}:折出来 ${messages.length} 条消息 ≠ 声称的 ${claimed.messages}`)
      if (toolParts !== claimed.toolCalls) problems.push(`${id}:折出来 ${toolParts} 次工具调用 ≠ 声称的 ${claimed.toolCalls}`)
      if (pendingTools > 0) problems.push(`${id}:${pendingTools} 次工具调用没有结果`)
      if (unfinished > 0) problems.push(`${id}:${unfinished} 轮没有收场`)
      if (messages.at(-1)?.id !== claimed.lastMessageId) problems.push(`${id}:最后一条是 ${messages.at(-1)?.id} ≠ 声称的 ${claimed.lastMessageId}`)
      if (fold.lastSeq !== claimed.lastSeq) problems.push(`${id}:lastSeq ${fold.lastSeq} ≠ 声称的 ${claimed.lastSeq}`)
      if (id === seeded.large.sessionId) {
        const t4 = performance.now()
        const json = JSON.stringify(fold)
        const t5 = performance.now()
        large = {
          bytes: size, records: records.length, messages: messages.length, toolParts,
          readMs: Math.round(t1 - t0), parseMs: Math.round(t2 - t1), foldMs: Math.round(t3 - t2),
          getJsonBytes: Buffer.byteLength(json, 'utf8'), stringifyMs: Math.round(t5 - t4),
        }
      }
    }
  }
  const cards = ids.filter((id) => !index.rows[id].meta.deleted && !index.rows[id].meta.archived).length
  if (cards !== seeded.cards) problems.push(`索引里 ${cards} 张卡 ≠ 声称的 ${seeded.cards}`)
  if (blobRefs !== seeded.large.blobs + seeded.medium.blobs) problems.push(`账本里 ${blobRefs} 个 blob 引用 ≠ 声称的 ${seeded.large.blobs + seeded.medium.blobs}`)
  if (problems.length > 0) throw new Error(`新账本夹具自检不过(${problems.length} 处):\n  ${problems.slice(0, 20).join('\n  ')}`)
  return { ok: true, sessions: ids.length, cards, blobRefs, large }
}

/* ── 命令行 ────────────────────────────────────────────────────────────── */

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Map(process.argv.slice(2).map((arg) => {
    const [key, ...rest] = arg.replace(/^--/, '').split('=')
    return [key, rest.join('=')]
  }))
  const store = args.get('store')
  if (!store) {
    process.stderr.write('用法:node --import tsx seed-large-ledger-next.mjs --store=<临时目录> [--profile=small]\n')
    process.exit(2)
  }
  const seeded = seedNextStore(store, args.get('profile') === 'small' ? SMALL_STORE : {})
  const verified = verifyNextStore(store, seeded)
  process.stdout.write(`${JSON.stringify({ seeded, verified })}\n`)
}
