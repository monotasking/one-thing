#!/usr/bin/env node
/**
 * `gate:next-chat` —— S4-b 笔 2「第一条路」的离屏真机门(正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 2)。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商),旧会话列表与聊天区吃新数据层:
 *  ① 预建的两条会话出现在会话列表里(新后端的 `session.list` → `card-summary` → 旧树);
 *  ② 点开一条,看到它的历史(`session.get` → 契约 `fold` → `folded-view`);
 *  ③ 发 `!stream <字数> <毫秒>`:流式期间正文**在长**(逐帧取样,字数单调涨、涨过好几档),收尾时与账本里
 *     `part/end` 的文字逐字相等;同时量这一段的帧(帧数、最长一帧、≥50ms 长帧个数);
 *  ④ 在总览上点「新会话」→ 新后端真的多一条、列表多一行、聊天区是空的 → 发「hi」→ 最后是 `echo(1): hi`;
 *  ⑤ 发 `!hang`(吐两个字就挂起)→ 发送键翻成停止 → 点它 → 收成中止:键翻回发送、账本记 `run/end aborted`、
 *     那两个字留在屏上;
 *  ⑥ **断网 1 秒**(S4-b 笔 4):流到一半断网 1 秒再恢复 —— CDP `Network.emulateNetworkConditions` 的 offline 拦新请求,门的
 *     转发代理(渲染层整程经它出网,`run.startCutProxy()`)同时掐断已经建立的连接。只开 offline 不够:实测挂着的那条 SSE 一个字节
 *     都不断(主进程 `session.closeAllConnections()` 也一样),探针整秒读到 `live`,门就什么都没验到。断网期间流确实断了(探针读到
 *     `reconnecting`)、恢复后自己接上;流式期间屏上每一帧的正文都是最终文字的前缀(补齐不重、不乱),收尾时与账本里 `part/end` 的
 *     文字逐字相等;
 *  ⑦ **kill -9 后端**(S4-b 笔 4):流到一半,按**门自己临时 store** 里发现文件的 pid `kill -9`(先核对:发现文件在门的临时目录里、
 *     那个 pid 是门拉起的那扇窗的子进程,`pgrep -l -P`)→ 桌面监督件重拉(新端口、新 token)→ 界面连到新端口(探针的 `baseUrl` 换了、
 *     流 `live`)→ 那一轮显示失败(错误卡上是重拉后的后端记下的那句话,账本 `run/end failed`)→ 再发一句能回。报一条时间线:
 *     杀掉 → 重拉 → 界面接上 → 失败上屏;
 *  ⑧ **工具卡与实时输出**(S4-b 笔 6a):建一条 YOLO 编程会话(工作目录是门的临时目录,`session.setYolo`),发
 *     `!tool bash {"command": …}`(假服务商的指令,命令只是 `seq` + `echo` + `sleep`,约两秒)→ 跑着时卡是「执行中」、行上的
 *     尾巴(最后一行输出)在长、拉开抽屉「实时输出」那一节在长且只留最后几行 → 收场后卡是「完成」、行上是退出码的成果词、
 *     抽屉里是结果(带 `[exit 0]`)、实时输出那一节没了;账本里 `toolCall/result` 是那段输出。
 *  ⑨ **插话**(S4-b 笔 6b):`!stream` 流到一半,在输入框里回车发一句(忙时回车照发,后端并进这一轮)→ 那句话的气泡逐帧
 *     都紧跟在这一轮回答(id = runId)后面;下一次请求开了,续写那一段(`<runId>#1`)接在气泡后面;收场后与账本一致:
 *     这一轮请求 0 的读点(`readThrough`)在那句话之前、请求 1 的读点越过了它,屏上两段正文 = 账本里请求 0 与请求 1 的文字;
 *  ⑩ **压缩折痕**(S4-b 笔 6b):一条会话聊 5 轮(经契约),打开它,再经契约 `historyCompact.compact` 手动压一次 → 屏上
 *     最后出现一道压缩折痕(标签说压了几条,展开是那份摘要),账本里有 `session/compacted`;再聊一轮、再压一次 → 两道
 *     折痕(与旧界面一样每次压缩各一道),第一道在新那一轮之前,第二道是最后一行;
 *  ⑪ **别的会话推来的通知**(S4-b 笔 6b):建一个项目会话,经契约让它跑 `!tool thread_open`(假服务商的指令)开一个线程,
 *     线程那一轮收场后核心把它的最终回复以 `notice/posted` 推回项目 → 打开项目,系统行上是线程的标题与那句回复;
 *     点它 → 聊天区换成那个线程(看得到它的那一问一答)。
 *  ⑫ **权限卡**(S4-b 笔 10):建一条普通编程会话(不开 YOLO,工作目录是门的临时目录,临时 store 里关了工具前审查),发
 *     `!tool bash {"command":"echo hi"}` → 那次调用的工具卡里出卡(group、接在响应链上、行上是「等授权」),三颗键:允许一次 /
 *     后端 `pendingPermissions` 答的 alwaysLabel / 拒绝 → 卡站在屏上时扫一遍 axe → 点「允许一次」,下一帧卡就是「已允许」→
 *     卡收起、账本 `permission/answered` allow by user、bash 的结果是 `hi` 与 `[exit 0]`;同一个工作目录的第二条会话再发一次
 *     又出卡,点「以后不问」→ 账本记 always;第三条会话整轮盯着 DOM,卡一次都没出现,账本里这一轮零张卡,bash 直接跑了
 *     (三次各开一条会话:假服务商的 `!tool` 一条会话里只调一次工具;「以后不问」记的是工作目录的命令类)。
 *  ⑬ 模型与读数是输入框道追加在文件末尾的那一段(`stepModelsAndMeter`),判词在那里。
 *  ⑭ **重试与分支**(S4-b 笔 7):一问一答的会话里点原回答那一行的「重试」→ 屏上换成新分支的回答、分叉那条用户消息下
 *     出现「‹ 2/2 ›」(只此一颗),账本里新分支从那条用户消息开出、父是根分支 → 点「‹」,下一帧就是 1/2、屏上是原回答
 *     (报点击到那一帧的毫秒数)→ 在分支 1 上接着聊一句,账本里那句的 branchId 是根分支 → 流式期间原回答那一行的「重试」
 *     灰着,点了也不发(账本里分支没多)。
 *
 * 读数(交回里要的那两个数):**首屏**(拉起窗 → 两条预建会话都画出来,与点开会话 → 历史上屏两段)与
 * **流式期间的帧**。这一笔还没有第 5 轴的预算(那是笔 3 的 `gate:next-chat-layout`),这里只报不判,
 * 长帧个数例外:判 0(新数据层在流式期间不该制造长帧,余量一个数量级)。
 *
 * 纪律(`scripts/lib/next-desktop-harness.mjs` 文件头):产物进门自己的构建目录(不覆盖 `dist/` 与
 * `dist-electron/`)、屏外档、临时 `--user-data-dir`、新旧 store 全是临时目录、`file` 档钥匙、假服务商、
 * 不起 vite dev server、输入只走 `page.evaluate` / CDP、`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-chat [-- --build-dir=<目录>] [-- --no-build]`。
 * 构建目录缺省 `node_modules/.cache/gate-next-desktop`;`--no-build` 复用上一趟打好的那份。
 */
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  appRoot,
  clickComposerSend,
  clickTestId,
  composerMode,
  createGateRun,
  delay,
  ensureOverview,
  gateArgs,
  nextCall,
  nextGateEnv,
  pidAlive,
  prepareArtifacts,
  readNextDiscovery,
  readPaneMessages,
  rowsShown,
  startFrameSampler,
  stopFrameSampler,
  typeIntoComposer,
  waitFor,
} from './lib/next-desktop-harness.mjs'
import { describeFrameEnvironment, readFrameEnvironment } from './lib/gate-frame-environment.mjs'
import { AxeBuilder } from '@axe-core/playwright'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))

const STREAM_CHARS = 160
const STREAM_PACE_MS = 12
const STREAM_TEXT = '0123456789'.repeat(Math.ceil(STREAM_CHARS / 10)).slice(0, STREAM_CHARS)
/** ⑥ 断网那一轮:240 字 × 15ms ≈ 3.6 秒,断网的 1 秒落在中间。 */
const OFFLINE_CHARS = 240
const OFFLINE_PACE_MS = 15
/** ⑦ kill -9 那一轮:400 字 × 20ms ≈ 8 秒,杀的时候一定还在流。 */
const CRASH_CHARS = 400
const CRASH_PACE_MS = 20
/** ⑧ bash 那一条:每 0.15 秒一行,共 14 行 ≈ 2 秒(只用 seq / echo / sleep,工作目录是门的临时目录)。 */
const BASH_TICKS = 14
const BASH_COMMAND = `for i in $(seq 1 ${BASH_TICKS}); do echo tick-$i; sleep 0.15; done`
/** ⑨ 插话那一轮:200 字 × 15ms ≈ 3 秒,过 30 字就插一句。 */
const STEER_CHARS = 200
const STEER_PACE_MS = 15
const STEER_WORDS = '插一句'
/** ⑩ 手动压缩要多于 4 轮(最近 4 轮原样保留)。 */
const COMPACT_TURNS = 5
/** ⑪ 线程的标题与发给它的第一句。 */
const NOTICE_THREAD_TITLE = '通知源线程'
const NOTICE_PING = 'ping-from-project'
/** ⑫ 普通会话里要授权的那条命令(无害:只 echo,工作目录是门的临时目录)。 */
const ASK_COMMAND = 'echo hi'
/** ⑭ 分支那条会话的第一句、在分支 1 上接着聊的那句,以及流式那一轮(约 3 秒)。 */
const BRANCH_FIRST = 'branch-first'
const BRANCH_FOLLOW_UP = 'on-branch-one'
const BRANCH_STREAM_CHARS = 200
const BRANCH_STREAM_PACE_MS = 15

const results = []
function check(ok, label, detail = '') {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label}${detail ? ` —— ${detail}` : ''}`)
}

/** 预建一条会话:建、发一句、等这一轮收场。 */
async function seedSession(record, title, text) {
  const { id } = await nextCall(record, 'session', 'create', { title })
  await nextCall(record, 'session', 'send', { sessionId: id, text })
  await waitFor(`预建会话「${title}」那一轮收场`, async () => {
    const fold = await nextCall(record, 'session', 'get', { sessionId: id })
    const reply = fold.messages.filter((m) => m.role === 'assistant').at(-1)
    return reply && reply.status !== 'streaming'
  })
  return id
}

async function lastAssistantOf(record, sessionId) {
  const fold = await nextCall(record, 'session', 'get', { sessionId })
  return fold.messages.filter((m) => m.role === 'assistant').at(-1)
}

const digits = (n) => '0123456789'.repeat(Math.ceil(n / 10)).slice(0, n)
const ledgerTextOf = (message) => message.parts.filter((p) => p.kind === 'text').map((p) => p.content).join('')

async function lastReply(page) {
  return (await readPaneMessages(page)).filter((m) => m.role === 'assistant').at(-1)
}

/** 这个目录在不在系统临时目录下(门的 `mkdtemp` 都在那里)。两边都取真实路径(macOS 的 /var → /private/var)。 */
function insideTmp(dir) {
  const root = realpathSync(tmpdir())
  const target = realpathSync(dir)
  return target.startsWith(`${root}${path.sep}`)
}

/** 某个进程的直接子进程(`pgrep -l -P`:只打 pid 与进程名,不打命令行与环境变量)。 */
function childrenOf(pid) {
  const out = spawnSync('pgrep', ['-l', '-P', String(pid)], { encoding: 'utf8' }).stdout ?? ''
  return out.split('\n').filter(Boolean).map((line) => {
    const [childPid, ...name] = line.trim().split(/\s+/)
    return { pid: Number(childPid), name: name.join(' ') }
  })
}

/** 最后一条助手消息的正文:去掉行里的按钮(「复制」「重试」那一排动作)再取字。 */
function lastReplyProse(page) {
  return page.evaluate(() => {
    const rows = document.querySelectorAll('[data-pane-on] [data-message-id][data-role="assistant"]')
    const row = rows[rows.length - 1]
    if (!row) return null
    const copy = row.cloneNode(true)
    for (const button of copy.querySelectorAll('button, [role="button"]')) button.remove()
    return { id: row.getAttribute('data-message-id'), text: copy.textContent ?? '' }
  })
}

/** 页面里装一只取样器:逐帧记最后一条助手消息的正文(去掉按钮、去重),直到 `stop`。 */
async function startTextSampler(page) {
  await page.evaluate(() => {
    const sampler = { texts: [], running: true }
    window.__nextChatTexts = sampler
    const prose = (row) => {
      const copy = row.cloneNode(true)
      for (const button of copy.querySelectorAll('button, [role="button"]')) button.remove()
      return copy.textContent ?? ''
    }
    const tick = () => {
      if (!sampler.running) return
      const rows = document.querySelectorAll('[data-pane-on] [data-message-id][data-role="assistant"]')
      const row = rows[rows.length - 1]
      const text = row ? { id: row.getAttribute('data-message-id'), text: prose(row) } : null
      const last = sampler.texts[sampler.texts.length - 1]
      if (text && (!last || last.id !== text.id || last.text !== text.text)) sampler.texts.push(text)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function stopTextSampler(page) {
  return page.evaluate(() => {
    const sampler = window.__nextChatTexts
    sampler.running = false
    return sampler.texts
  })
}

/**
 * 活动那一层的那张工具卡的行(这条会话只有一次调用):状态、整行的字,以及行上各格各自的字 —— 名 · 摘要 · 右端
 * (`ToolRowFace` 的三只直属 span;只读 textContent 的话摘要「tick-1」会和右端的耗时「0.4s」黏成「tick-10.4s」)。
 */
function toolRow(page) {
  return page.evaluate(() => {
    const row = document.querySelector('[data-pane-on] [data-call-id]')
    if (!row) return null
    const spans = Array.from(row.querySelectorAll(':scope > span'))
    const right = spans.at(-1)
    return {
      status: row.getAttribute('data-tool-status'),
      text: row.textContent ?? '',
      summary: spans.length === 3 ? (spans[1].textContent ?? '') : '',
      // 右端收场时是「成果词 · 耗时」两只 span。
      outcome: right?.firstElementChild?.textContent ?? '',
      duration: right?.children[1]?.textContent ?? '',
    }
  })
}

/** 逐帧记工具卡:执行中时行上那条最后一行(`tick-N`)、抽屉「实时输出」那一节的内容(去重)与它最多几行。 */
async function startToolSampler(page) {
  await page.evaluate(() => {
    const sampler = { ticks: [], live: [], maxLiveLines: 0, running: true }
    window.__nextToolSampler = sampler
    const tick = () => {
      if (!sampler.running) return
      const row = document.querySelector('[data-pane-on] [data-call-id]')
      if (row?.getAttribute('data-tool-status') === 'executing') {
        // 行上的摘要那一格(名 · 摘要 · 右端三只直属 span 的第二只):执行中时它是输出的最后一行。
        const spans = row.querySelectorAll(':scope > span')
        const match = spans.length === 3 ? /^tick-(\d+)$/.exec((spans[1].textContent ?? '').trim()) : null
        if (match && sampler.ticks.at(-1) !== Number(match[1])) sampler.ticks.push(Number(match[1]))
      }
      const live = document.querySelector('[data-pane-on] [data-tool-live-output]')?.textContent
      if (live && sampler.live.at(-1) !== live) {
        sampler.live.push(live)
        sampler.maxLiveLines = Math.max(sampler.maxLiveLines, live.replace(/\n+$/, '').split('\n').length)
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

async function stopToolSampler(page) {
  return page.evaluate(() => {
    const sampler = window.__nextToolSampler
    sampler.running = false
    return { ticks: sampler.ticks, live: sampler.live, maxLiveLines: sampler.maxLiveLines }
  })
}

/**
 * 在活动那一层的输入框里按一下回车(忙时发送键是「停止」,插话走回车那条路)。合成的 keydown 由 React 的根监听收下,
 * 与真按键走同一只 `onKeyDown`;不动真键盘、不抢前台。
 */
function pressComposerEnter(page) {
  return page.evaluate(() => {
    const box = document.querySelector('[data-pane-on] [data-testid="composer-input"]') ?? document.querySelector('[data-testid="composer-input"]')
    if (!box) return false
    box.focus()
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
    return true
  })
}

/** 逐帧记「那句插话的气泡前一行、后一行是谁」(去重),直到 `stop`;气泡还没落账(没有 data-message-id)的帧不记。 */
async function startSteerSampler(page, words) {
  await page.evaluate((text) => {
    const sampler = { orders: [], running: true }
    window.__nextSteerSampler = sampler
    const tick = () => {
      if (!sampler.running) return
      const rows = Array.from(document.querySelectorAll('[data-pane-on] [data-message-id]'))
      const at = rows.findIndex((row) => row.getAttribute('data-role') === 'user' && (row.textContent ?? '').includes(text))
      if (at >= 0) {
        const order = `${rows[at - 1]?.getAttribute('data-message-id') ?? ''} > [${rows[at].getAttribute('data-message-id')}] > ${rows[at + 1]?.getAttribute('data-message-id') ?? ''}`
        if (sampler.orders.at(-1) !== order) sampler.orders.push(order)
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, words)
}

async function stopSteerSampler(page) {
  return page.evaluate(() => {
    const sampler = window.__nextSteerSampler
    sampler.running = false
    return sampler.orders
  })
}

/** 活动那一层此刻的那张权限卡:身份、三件无障碍声明、键(决定 + 字)、挂在哪张工具卡里、那一行的状态。 */
function readPermissionCard(page) {
  return page.evaluate(() => {
    const card = document.querySelector('[data-pane-on] [data-permission-card]')
    if (!card) return null
    const key = card.getAttribute('data-permission-card') ?? ''
    const toolCard = card.closest('[data-tool-card]')
    return {
      key,
      role: card.getAttribute('role'),
      name: card.getAttribute('aria-label') ?? '',
      scope: card.getAttribute('data-focus-scope'),
      answered: card.getAttribute('data-answered') === 'true',
      keys: Array.from(card.querySelectorAll('button[data-permission-decision]')).map((button) => ({
        decision: button.getAttribute('data-permission-decision'),
        text: button.textContent ?? '',
      })),
      inToolCard: Boolean(toolCard),
      rowStatus: toolCard?.querySelector(`[data-call-id="${CSS.escape(key)}"]`)?.getAttribute('data-tool-status') ?? null,
    }
  })
}

/**
 * 点卡上的一颗键(`page.evaluate` 里合成的点击,不动真光标),等下一帧再看卡:那一帧它要么已经是「已答」那一档,要么已经收起
 * (记录先到了)。答 `{ answeredNextFrame, ms }`;那颗键不在答 null。
 */
function clickPermissionKey(page, decision) {
  return page.evaluate(async (which) => {
    const button = document.querySelector(`[data-pane-on] [data-permission-card] button[data-permission-decision="${which}"]`)
    if (!(button instanceof HTMLElement)) return null
    const clickedAt = performance.now()
    button.click()
    await new Promise((resolve) => requestAnimationFrame(() => resolve()))
    const card = document.querySelector('[data-pane-on] [data-permission-card]')
    return { answeredNextFrame: !card || card.getAttribute('data-answered') === 'true', ms: performance.now() - clickedAt }
  }, decision)
}

/** 活动那一层的「‹ n / m ›」:读数(`data-branch-switch`)与它挂在哪条用户消息下。 */
function readBranchSwitches(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-pane-on] [data-branch-switch]')).map((node) => ({
      reading: node.getAttribute('data-branch-switch'),
      under: node.closest('[data-message-id]')?.getAttribute('data-message-id') ?? null,
    })),
  )
}

/** 等一条会话那一轮收场(经契约读折账)。 */
async function settledTurns(record, sessionId, turns) {
  return waitFor(`会话 ${sessionId} 的第 ${turns} 轮收场`, async () => {
    const fold = await nextCall(record, 'session', 'get', { sessionId })
    const replies = fold.messages.filter((m) => m.role === 'assistant')
    return replies.length >= turns && replies.every((m) => m.status !== 'streaming') ? fold : undefined
  }, 30_000, 50)
}

async function main() {
  const run = createGateRun()
  const readings = {}
  try {
    process.stdout.write('\n[1/14] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-chat-gate-next-store-')
    const shellStore = await run.tempDir('next-chat-gate-shell-store-')
    const userDataDir = await run.tempDir('next-chat-gate-udd-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })

    process.stdout.write('\n[2/14] 预建两条会话(独立起一台新后端,建完停掉;之后桌面自己拉起它那一台)\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const seededA = await seedSession(seeder.record, '甲 · 预建会话', 'seed-a')
    const seededB = await seedSession(seeder.record, '乙 · 预建会话', 'seed-b')
    check(Boolean(seededA && seededB), `预建了两条:${seededA} / ${seededB}`)
    await seeder.stop()

    process.stdout.write('\n[3/14] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)→ ① 两条出现在会话列表\n')
    const cutProxy = await run.startCutProxy()
    const launchedAt = Date.now()
    const { app, page, cdp } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir, proxyPort: cutProxy.port })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    const probe = await waitFor('渲染层连上新后端(backend.status 一次往返)', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    check(probe.backend === 'next' && probe.rpcOk === true, `连上的是新后端(baseUrl=${probe.baseUrl})`, probe.error ?? '')
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    check(record.pid !== seeder.child.pid, `桌面自己拉起了新后端(pid ${record.pid})`)

    await waitFor('Dock 就位', () => page.evaluate(() => Boolean(document.querySelector('[data-testid^="dock-tile-"]'))))
    if (!(await rowsShown(page, [seededA, seededB]))) await ensureOverview(page, `session-row-${seededA}`)
    await waitFor('两条预建会话都画出来', () => rowsShown(page, [seededA, seededB]))
    readings.firstScreenMs = Date.now() - launchedAt
    check(true, `两条预建会话都在列表里(拉起窗 → 两行上屏 ${readings.firstScreenMs}ms)`)
    // 只报:这道门只有 ③ 那一条「零个 ≥50ms 长帧」吃刷新率,环境读数摆出来,看得出它红的时候窗在哪块屏。
    readings.environment = await readFrameEnvironment(app, page)
    process.stdout.write(`  帧环境:${describeFrameEnvironment(readings.environment)}\n`)

    process.stdout.write('\n[4/14] ② 点开「甲」看到历史 → ③ 发 !stream,流式期间正文在长\n')
    const clickedAt = Date.now()
    await clickTestId(page, `session-row-${seededA}`)
    const history = await waitFor('甲的历史上屏', async () => {
      const tree = await readPaneMessages(page)
      const user = tree.find((m) => m.role === 'user' && m.text.includes('seed-a'))
      const reply = tree.find((m) => m.role === 'assistant' && m.text.includes('echo(1): seed-a'))
      return user && reply ? tree : undefined
    })
    readings.openHistoryMs = Date.now() - clickedAt
    check(history.length === 2, `历史两条(用户 seed-a + 回答 echo(1): seed-a),点开 → 上屏 ${readings.openHistoryMs}ms`)
    check((await composerMode(page)) === 'send', '闲时发送键是「发送」')

    await typeIntoComposer(page, `!stream ${STREAM_CHARS} ${STREAM_PACE_MS}`)
    await startFrameSampler(page)
    await clickComposerSend(page)
    await waitFor('发送键翻成「停止」(这一轮在跑)', async () => (await composerMode(page)) === 'stop', 10_000, 10)
    await waitFor('流式收尾:正文是那一串数字、发送键翻回「发送」', async () => {
      const tree = await readPaneMessages(page)
      const reply = tree.filter((m) => m.role === 'assistant').at(-1)
      return reply?.text.includes(STREAM_TEXT) && (await composerMode(page)) === 'send'
    }, 30_000, 20)
    const frames = await stopFrameSampler(page)
    // 只看这一轮那条回答(取样窗口开头那几帧,最后一条助手消息还是上一轮的那条)。
    const streamId = frames.samples.at(-1)?.id
    const lengths = frames.samples.filter((sample) => sample.id === streamId).map((sample) => sample.length)
    const grew = new Set(lengths.filter((n) => n > 0 && n < STREAM_CHARS))
    readings.stream = { frames: frames.frames, distinctLengths: grew.size, maxGapMs: Math.round(frames.maxGap), longFrames: frames.longFrames }
    const shrinks = lengths.filter((n, i) => i > 0 && n < lengths[i - 1]).length
    check(grew.size >= 8, `流式期间正文在长:这一轮的回答在取样里出现 ${grew.size} 种中间长度(共 ${frames.frames} 帧)`)
    check(shrinks === 0, '这一轮的回答逐帧单调不回缩', `回缩 ${shrinks} 次`)
    check(frames.longFrames === 0, `流式期间零个 ≥50ms 长帧(最长一帧 ${Math.round(frames.maxGap)}ms)`)
    const streamed = await lastAssistantOf(record, seededA)
    const ledgerText = streamed.parts.filter((p) => p.kind === 'text').map((p) => p.content).join('')
    check(ledgerText === STREAM_TEXT && streamed.status === 'completed', '账本里 part/end 的文字与屏上逐字相等,这一轮 completed')

    process.stdout.write('\n[5/14] ④ 总览上点「新会话」→ 新后端多一条、列表多一行 → 发 hi → echo(1): hi\n')
    const before = (await nextCall(record, 'session', 'list', {})).items.map((c) => c.id)
    await ensureOverview(page, 'expose-new-session')
    await clickTestId(page, 'expose-new-session')
    const createdId = await waitFor('新后端的会话列表里多出一条', async () => {
      const fresh = (await nextCall(record, 'session', 'list', {})).items.filter((c) => !before.includes(c.id))
      return fresh.length === 1 ? fresh[0].id : undefined
    })
    check(Boolean(createdId), `真的建出来一条:${createdId}(建之前 ${before.length} 条)`)
    await waitFor('列表里多了那一行', () => rowsShown(page, [createdId]))
    await waitFor('聊天区换成了新会话(空的)', async () => (await readPaneMessages(page)).length === 0)
    check(true, '列表多一行、聊天区进了新会话(0 条)')
    await typeIntoComposer(page, 'hi')
    await clickComposerSend(page)
    const echoed = await waitFor('回答上屏:echo(1): hi', async () => {
      const tree = await readPaneMessages(page)
      const reply = tree.filter((m) => m.role === 'assistant').at(-1)
      return reply?.text.includes('echo(1): hi') && (await composerMode(page)) === 'send' ? tree : undefined
    })
    check(echoed.filter((m) => m.role === 'user').length === 1, '新会话里一问一答,乐观条被认领(没有第二条自己的话)')
    check((await lastAssistantOf(record, createdId))?.status === 'completed', '账本里那一轮 completed')

    process.stdout.write('\n[6/14] ⑤ 发 !hang → 点停止 → 收成中止\n')
    await typeIntoComposer(page, '!hang')
    await clickComposerSend(page)
    await waitFor('挂起前吐的那两个字上屏、发送键是「停止」', async () => {
      const tree = await readPaneMessages(page)
      const reply = tree.filter((m) => m.role === 'assistant').at(-1)
      return reply?.text.includes('我想') && (await composerMode(page)) === 'stop'
    })
    await clickComposerSend(page)
    await waitFor('收尾:发送键翻回「发送」', async () => (await composerMode(page)) === 'send')
    const aborted = await lastAssistantOf(record, createdId)
    check(aborted?.status === 'aborted', `账本里那一轮 aborted(读到 ${aborted?.status})`)
    const tail = (await readPaneMessages(page)).filter((m) => m.role === 'assistant').at(-1)
    check(Boolean(tail?.text.includes('我想')), '中止之后那两个字留在屏上')

    process.stdout.write('\n[7/14] ⑥ 流到一半断网 1 秒(CDP offline 拦新请求 + 门的转发代理掐断已建立的连接)再恢复 → 自己接上,文字与账本逐字相等\n')
    const offlineText = digits(OFFLINE_CHARS)
    const online = { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }
    await cdp.send('Network.enable')
    const beforeOffline = (await lastReply(page))?.id
    await typeIntoComposer(page, `!stream ${OFFLINE_CHARS} ${OFFLINE_PACE_MS}`)
    await startTextSampler(page)
    await clickComposerSend(page)
    await waitFor('流起来了(这一轮的正文过 30 字)', async () => {
      const reply = await lastReply(page)
      return (await composerMode(page)) === 'stop' && reply?.id !== beforeOffline && /\d{30,}/.test(reply?.text ?? '')
    }, 10_000, 10)
    const offlineRun = (await lastReply(page)).id
    const seenStatus = new Set()
    const catchUpCalls = []
    const onRequest = (event) => {
      const match = /\/api\/session\/(ledger|inFlight|get)$/.exec(event.request?.url ?? '')
      if (match) catchUpCalls.push(match[1])
    }
    cdp.on('Network.requestWillBeSent', onRequest)
    await cdp.send('Network.emulateNetworkConditions', { ...online, offline: true })
    cutProxy.cut(1000)
    const offlineAt = Date.now()
    while (Date.now() - offlineAt < 1000) {
      seenStatus.add(await page.evaluate(() => window.__d0?.status))
      await delay(25)
    }
    await cdp.send('Network.emulateNetworkConditions', online)
    const onlineAt = Date.now()
    check(seenStatus.has('reconnecting'), `断网那 1 秒里流确实断了(探针读到 ${[...seenStatus].join(' / ')})`)
    await waitFor('恢复后流自己接上(live)', async () => (await page.evaluate(() => window.__d0?.status)) === 'live', 15_000, 10)
    readings.offline = { reconnectMs: Date.now() - onlineAt }
    await waitFor('这一轮收尾:发送键翻回「发送」', async () => (await composerMode(page)) === 'send', 30_000, 20)
    cdp.off('Network.requestWillBeSent', onRequest)
    const offlineTexts = (await stopTextSampler(page)).filter((sample) => sample.id === offlineRun).map((sample) => sample.text)
    const ledgerCalls = catchUpCalls.filter((name) => name === 'ledger').length
    const inFlightCalls = catchUpCalls.filter((name) => name === 'inFlight').length
    readings.offline.ledgerCalls = ledgerCalls
    readings.offline.inFlightCalls = inFlightCalls
    const getCalls = catchUpCalls.filter((name) => name === 'get').length
    check(
      ledgerCalls >= 1 && inFlightCalls >= 1 && getCalls === 0,
      `接上之后走的是按 seq 补齐:ledger({after}) ${ledgerCalls} 发、inFlight ${inFlightCalls} 发、整份 get ${getCalls} 发`,
    )
    const offlineReply = await lastAssistantOf(record, createdId)
    const offlineLedger = ledgerTextOf(offlineReply)
    check(offlineReply.status === 'completed' && offlineLedger === offlineText, `账本里这一轮 completed,part/end 是那 ${OFFLINE_CHARS} 个字`)
    const offlineShown = (await lastReplyProse(page))?.text ?? ''
    check(
      offlineShown === offlineLedger,
      '屏上最终文字与账本 part/end 逐字相等',
      `屏上 ${offlineShown.length} 字 / 账本 ${offlineLedger.length} 字${offlineShown === offlineLedger ? '' : `;屏上:${JSON.stringify(offlineShown)}`}`,
    )
    const notPrefix = offlineTexts.filter((text) => !offlineLedger.startsWith(text))
    readings.offline.samples = offlineTexts.length
    check(notPrefix.length === 0, `流式期间屏上每一帧都是最终文字的前缀(${offlineTexts.length} 个不同的帧,补齐不重不乱)`, notPrefix.slice(0, 2).join(' | '))

    process.stdout.write('\n[8/14] ⑦ 流到一半 kill -9 后端 → 监督件重拉 → 界面连到新端口 → 那一轮显示失败 → 再发一句能回\n')
    const beforeCrash = (await lastReply(page))?.id
    await typeIntoComposer(page, `!stream ${CRASH_CHARS} ${CRASH_PACE_MS}`)
    await clickComposerSend(page)
    await waitFor('流起来了(这一轮的正文过 30 字)', async () => {
      const reply = await lastReply(page)
      return (await composerMode(page)) === 'stop' && reply?.id !== beforeCrash && /\d{30,}/.test(reply?.text ?? '')
    }, 10_000, 10)
    const crashRun = (await lastReply(page)).id
    const victim = readNextDiscovery(nextStore)
    const discoveryFile = path.join(nextStore, 'run', 'http.json')
    check(insideTmp(nextStore) && path.basename(nextStore).startsWith('next-chat-gate-next-store-'), `发现文件在门自己的临时 store 里(${discoveryFile})`)
    const appChildren = childrenOf(app.process().pid)
    check(
      Boolean(victim?.pid) && appChildren.some((child) => child.pid === victim.pid),
      `pid ${victim?.pid} 是门拉起的那扇窗(pid ${app.process().pid})的子进程`,
      appChildren.map((child) => `${child.pid} ${child.name}`).join(' / '),
    )
    const killedAt = Date.now()
    process.kill(victim.pid, 'SIGKILL')
    const respawned = await waitFor('监督件重拉:临时 store 的发现文件换成一个活着的新 pid', () => {
      const found = readNextDiscovery(nextStore)
      return found && found.pid !== victim.pid && pidAlive(found.pid) ? found : undefined
    }, 30_000, 10)
    const respawnMs = Date.now() - killedAt
    check(respawned.port !== victim.port && respawned.token !== victim.token, `重拉的后端换了端口与 token(端口 ${victim.port} → ${respawned.port})`)
    await waitFor('界面连到新端口(探针 baseUrl 换成新端口、流 live)', async () => {
      const probe = await page.evaluate(() => window.__d0 ?? null)
      return probe?.baseUrl?.endsWith(`:${respawned.port}`) && probe.status === 'live'
    }, 30_000, 10)
    const reconnectMs = Date.now() - killedAt
    await waitFor('那一轮显示失败(错误卡上是重拉后的后端记下的那句话)、发送键翻回「发送」', async () => {
      const alert = await page.evaluate((id) => document.querySelector(`[data-pane-on] [data-message-id="${id}"] [role="alert"]`)?.textContent ?? '', crashRun)
      return alert.includes('后端重启时这一轮没有收场') && (await composerMode(page)) === 'send'
    }, 30_000, 10)
    const failedShownMs = Date.now() - killedAt
    readings.crash = { respawnMs, reconnectMs, failedShownMs, oldPort: victim.port, newPort: respawned.port }
    check((await lastAssistantOf(respawned, createdId))?.status === 'failed', '账本里那一轮 failed(重拉后的后端记的 run/end)')
    check(
      true,
      `时间线:kill -9 → 重拉出新发现文件 ${respawnMs}ms → 界面接上新端口 ${reconnectMs}ms → 失败上屏 ${failedShownMs}ms`,
    )
    await typeIntoComposer(page, 'after-crash')
    await clickComposerSend(page)
    await waitFor('再发一句能回(echo … after-crash)', async () => {
      const reply = await lastReply(page)
      return /echo\(\d+\): after-crash/.test(reply?.text ?? '') && (await composerMode(page)) === 'send'
    }, 30_000, 20)
    check((await lastAssistantOf(respawned, createdId))?.status === 'completed', '重拉之后发的那一句 completed')

    process.stdout.write('\n[9/14] ⑧ YOLO 编程会话里跑 !tool bash:跑着时卡上的尾巴在长,收场后卡上是结果与退出码\n')
    const workdir = await run.tempDir('next-chat-gate-workdir-')
    const { id: yoloId } = await nextCall(respawned, 'session', 'create', { title: '丙 · YOLO 编程', workdir })
    const yolo = await nextCall(respawned, 'session', 'setYolo', { sessionId: yoloId, yolo: true })
    // 工具前审查(扩展 tool-review)缺省审 bash,审查员是假服务商 —— 它只会回声,结论读不出来就否决(第一趟真跑出来的:
    // 卡画成「被拒」)。门的临时 store 里关掉它,与 gate:backend-next-process ② / next:smoke 同一手。
    await nextCall(respawned, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    check(yolo.yolo === true, `建了一条 YOLO 编程会话 ${yoloId}(工作目录是门的临时目录;临时 store 里关了工具前审查)`)
    await ensureOverview(page, `session-row-${yoloId}`)
    await clickTestId(page, `session-row-${yoloId}`)
    await waitFor('聊天区换成了那条编程会话(空的)', async () => (await readPaneMessages(page)).length === 0)
    await typeIntoComposer(page, `!tool bash ${JSON.stringify({ command: BASH_COMMAND })}`)
    await startToolSampler(page)
    await clickComposerSend(page)
    await waitFor('工具卡出现、状态「执行中」', async () => (await toolRow(page))?.status === 'executing', 15_000, 10)
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-call-id]')?.click())
    await waitFor('这一轮收尾:卡是「完成」、发送键翻回「发送」', async () => (await toolRow(page))?.status === 'completed' && (await composerMode(page)) === 'send', 30_000, 20)
    const tool = await stopToolSampler(page)
    const ticks = [...new Set(tool.ticks)]
    const backwards = tool.ticks.filter((n, i) => i > 0 && n < tool.ticks[i - 1]).length
    readings.tool = { rowTails: ticks.length, liveSamples: tool.live.length, maxLiveLines: tool.maxLiveLines }
    check(ticks.length >= 3 && backwards === 0, `跑着时行上的尾巴在长:取样里出现 ${ticks.length} 种最后一行(${ticks.slice(0, 6).map((n) => `tick-${n}`).join(' → ')}…),不回退`)
    check(tool.live.length >= 3 && tool.maxLiveLines <= 3, `抽屉「实时输出」在长:${tool.live.length} 种不同的内容,最多 ${tool.maxLiveLines} 行(只留尾巴)`)
    const done = await toolRow(page)
    check(/^(退出 0|exit 0)$/.test(done?.outcome ?? '') && /\d/.test(done?.duration ?? ''), `收场后行右端是退出码的成果词与用时(${JSON.stringify(done?.outcome)} · ${JSON.stringify(done?.duration)})`)
    const readDrawer = () => page.evaluate(() => ({
      result: document.querySelector('[data-pane-on] [data-tool-card]')?.textContent ?? '',
      live: Boolean(document.querySelector('[data-pane-on] [data-tool-live-output]')),
    }))
    // 收场那一下抽屉若被收起了(卡换了形),再拉开一次 —— 判的是「拉开之后看到的是结果」。
    if (!(await readDrawer()).result.includes('[exit 0]')) await page.evaluate(() => document.querySelector('[data-pane-on] [data-call-id]')?.click())
    const drawer = await waitFor('抽屉里出现结果', async () => {
      const read = await readDrawer()
      return read.result.includes('[exit 0]') ? read : undefined
    }, 10_000, 20)
    check(drawer.result.includes(`tick-${BASH_TICKS}`) && drawer.result.includes('[exit 0]') && !drawer.live, '抽屉里是结果(最后一行 tick 与 [exit 0]),实时输出那一节没了')
    const ran = await lastAssistantOf(respawned, yoloId)
    const settled = ran?.parts.find((p) => p.kind === 'tool')
    check(
      settled?.status === 'done' && settled.ok === true && /tick-\d+\n\[exit 0\]$/.test(settled.result?.text ?? ''),
      `账本里 toolCall/result 是那段输出(${JSON.stringify((settled?.result?.text ?? '').slice(-24))})`,
    )

    process.stdout.write('\n[10/14] ⑨ !stream 流到一半回车插一句:气泡在它被并进去的那次请求之前,收场后与账本一致\n')
    const { id: steerId } = await nextCall(respawned, 'session', 'create', { title: '丁 · 插话' })
    await ensureOverview(page, `session-row-${steerId}`)
    await clickTestId(page, `session-row-${steerId}`)
    await waitFor('聊天区换成了插话那条会话(空的)', async () => (await readPaneMessages(page)).length === 0)
    await typeIntoComposer(page, `!stream ${STEER_CHARS} ${STEER_PACE_MS}`)
    await clickComposerSend(page)
    await waitFor('流起来了(这一轮的正文过 30 字)', async () => {
      const reply = await lastReply(page)
      return (await composerMode(page)) === 'stop' && /\d{30,}/.test(reply?.text ?? '')
    }, 10_000, 10)
    const steerRun = (await lastReply(page)).id
    await startSteerSampler(page, STEER_WORDS)
    await typeIntoComposer(page, STEER_WORDS)
    check(await pressComposerEnter(page), '忙时在输入框里回车(发送键此刻是「停止」)')
    await waitFor('续写那一段上屏:<runId>#1 里是对那句插话的回答', async () => {
      const rows = await readPaneMessages(page)
      return rows.some((row) => row.id === `${steerRun}#1` && new RegExp(`echo\\(\\d+\\): ${STEER_WORDS}`).test(row.text))
    }, 30_000, 20)
    await waitFor('这一轮收尾:发送键翻回「发送」', async () => (await composerMode(page)) === 'send', 30_000, 20)
    const steerOrders = await stopSteerSampler(page)
    const steerRows = await readPaneMessages(page)
    const wordsAt = steerRows.findIndex((row) => row.role === 'user' && row.text.includes(STEER_WORDS))
    check(
      wordsAt > 0 && steerRows[wordsAt - 1].id === steerRun && steerRows[wordsAt + 1]?.id === `${steerRun}#1`,
      `收场后屏上的次序:这一轮回答(${steerRun})→ 插话的气泡 → 续写那一段(${steerRun}#1)`,
      steerRows.map((row) => `${row.role}:${row.id}`).join(' | '),
    )
    const misplaced = steerOrders.filter((order) => !order.startsWith(`${steerRun} > [`) || !(/ > $/.test(order) || order.endsWith(` > ${steerRun}#1`)))
    readings.steer = { orders: steerOrders.length }
    check(steerOrders.length > 0 && misplaced.length === 0, `气泡逐帧都在原位置:紧跟这一轮回答,后面要么什么都没有、要么是续写那一段(${steerOrders.length} 种次序)`, misplaced.slice(0, 3).join(' / '))
    const steerFold = await nextCall(respawned, 'session', 'get', { sessionId: steerId })
    const steeredMessage = steerFold.messages.find((m) => m.role === 'user' && m.content === STEER_WORDS)
    const steerReply = steerFold.messages.find((m) => m.id === steerRun)
    const textOfRequests = (pick) => steerReply.parts.filter((p) => p.kind === 'text' && pick(p.requestIndex)).map((p) => p.content).join('')
    const steerReads = steerReply?.readThrough ?? []
    check(
      steeredMessage !== undefined && steerReads.length === 2 && steerReads[0] < steeredMessage.seq && steerReads[1] >= steeredMessage.seq && steerReply?.status === 'completed',
      `账本:这一轮两次请求的读点 ${JSON.stringify(steerReads)},那句插话 seq ${steeredMessage?.seq}(请求 0 读在它之前、请求 1 读过了它),这一轮 ${steerReply?.status}`,
    )
    const proseOf = (id) => page.evaluate((messageId) => {
      const row = document.querySelector(`[data-pane-on] [data-message-id="${messageId}"]`)
      if (!row) return null
      const copy = row.cloneNode(true)
      for (const button of copy.querySelectorAll('button, [role="button"]')) button.remove()
      return copy.textContent ?? ''
    }, id)
    const firstShown = await proseOf(steerRun)
    const restShown = await proseOf(`${steerRun}#1`)
    check(
      firstShown === textOfRequests((i) => i < 1) && restShown === textOfRequests((i) => i >= 1),
      '屏上两段正文与账本逐字相等:第一段 = 请求 0 的文字,续写那一段 = 请求 1 的文字',
      `屏上 ${JSON.stringify(firstShown?.slice(-12))} / ${JSON.stringify(restShown)};账本 ${JSON.stringify(textOfRequests((i) => i < 1).slice(-12))} / ${JSON.stringify(textOfRequests((i) => i >= 1))}`,
    )

    process.stdout.write('\n[11/14] ⑩ 聊 5 轮后经契约手动压缩一次 → 屏上出现压缩折痕;再聊一轮再压一次 → 两道,各在各的位置\n')
    const { id: compactId } = await nextCall(respawned, 'session', 'create', { title: '戊 · 压缩' })
    for (let turn = 1; turn <= COMPACT_TURNS; turn += 1) {
      await nextCall(respawned, 'session', 'send', { sessionId: compactId, text: `第 ${turn} 轮` })
      await settledTurns(respawned, compactId, turn)
    }
    await ensureOverview(page, `session-row-${compactId}`)
    await clickTestId(page, `session-row-${compactId}`)
    await waitFor(`聊天区换成了压缩那条会话(${COMPACT_TURNS} 轮)`, async () => (await readPaneMessages(page)).filter((row) => row.role === 'assistant').length === COMPACT_TURNS)
    check(!(await page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="compact-seam"]')))), '压之前没有折痕')
    const compacted = await nextCall(respawned, 'historyCompact', 'compact', { sessionId: compactId })
    const seam = await waitFor('压缩折痕上屏', () => page.evaluate(() => {
      const label = document.querySelector('[data-pane-on] [data-testid="compact-seam-label"]')
      if (!label) return undefined
      const rows = Array.from(document.querySelectorAll('[data-pane-on] [data-message-id]'))
      return { label: label.textContent ?? '', lastRow: rows.at(-1)?.getAttribute('data-message-id') ?? '', state: document.querySelector('[data-pane-on] [data-testid="compact-seam"]')?.getAttribute('data-state') }
    }), 15_000, 20)
    const compactFold = await nextCall(respawned, 'session', 'get', { sessionId: compactId })
    const compaction = compactFold.compactions.at(-1)
    check(
      compaction?.throughMessageId === compacted.throughMessageId && seam.lastRow === `compact:${compaction.seq}` && seam.state === 'settled' && /\d/.test(seam.label),
      `折痕是最后一行(compact:${compaction?.seq},落定态),标签「${seam.label}」;账本 session/compacted 落点 ${compaction?.throughMessageId}`,
    )
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="compact-seam-label"]')?.click())
    const summaryShown = await waitFor('点标签展开摘要', () => page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="compact-seam-summary"]')?.textContent || undefined), 10_000, 20)
    const summaryHead = (compacted.summary.split('\n').find((line) => line.trim().length > 0) ?? '').replace(/^[#\s*-]+/, '').slice(0, 12)
    check(summaryHead.length > 0 && summaryShown.includes(summaryHead), `展开是那份摘要(屏上含「${summaryHead}」)`)
    // 再聊一轮、再压一次(上次落点之后要多于 4 轮才有可压的):与旧界面一样每次压缩各一道,各在各自压的那一刻的位置。
    const nextTurn = COMPACT_TURNS + 1
    await nextCall(respawned, 'session', 'send', { sessionId: compactId, text: `第 ${nextTurn} 轮` })
    await settledTurns(respawned, compactId, nextTurn)
    await waitFor(`聊天区里第 ${nextTurn} 轮的回答上屏`, async () => (await readPaneMessages(page)).filter((row) => row.role === 'assistant').length === nextTurn)
    const compactedAgain = await nextCall(respawned, 'historyCompact', 'compact', { sessionId: compactId })
    const seamsShown = await waitFor('第二道压缩折痕上屏', () => page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('[data-pane-on] [data-message-id]')).map((row) => ({
        id: row.getAttribute('data-message-id') ?? '',
        role: row.getAttribute('data-role'),
        text: row.textContent ?? '',
        label: row.querySelector('[data-testid="compact-seam-label"]')?.textContent ?? '',
      }))
      const seams = rows.filter((row) => row.id.startsWith('compact:'))
      return seams.length === 2 ? { rows, seams } : undefined
    }), 15_000, 20)
    const twiceFold = await nextCall(respawned, 'session', 'get', { sessionId: compactId })
    const [firstCompaction, secondCompaction] = twiceFold.compactions
    const seamIds = seamsShown.seams.map((row) => row.id)
    const firstAt = seamsShown.rows.findIndex((row) => row.id === `compact:${firstCompaction?.seq}`)
    check(
      twiceFold.compactions.length === 2 && secondCompaction.throughMessageId === compactedAgain.throughMessageId
        && seamIds.join(',') === `compact:${firstCompaction.seq},compact:${secondCompaction.seq}`
        && seamsShown.rows[firstAt + 1]?.role === 'user' && seamsShown.rows[firstAt + 1].text.includes(`第 ${nextTurn} 轮`)
        && seamsShown.rows.at(-1)?.id === `compact:${secondCompaction.seq}`
        && seamsShown.seams[0].label !== seamsShown.seams[1].label,
      `两次压缩两道折痕,各在各的位置:第一道(${seamsShown.seams[0].label})在第 ${nextTurn} 轮之前,第二道(${seamsShown.seams[1].label})是最后一行;账本两条 session/compacted`,
      seamsShown.rows.map((row) => `${row.role}:${row.id}`).join(' | '),
    )

    process.stdout.write('\n[12/14] ⑪ 项目里开一个线程,线程跑完的回复推回项目 → 系统行上屏,点它跳到线程\n')
    const projectDir = await run.tempDir('next-chat-gate-project-')
    const { id: projectId } = await nextCall(respawned, 'session', 'create', { kind: 'project', title: '己 · 项目', workdir: projectDir })
    await nextCall(respawned, 'session', 'send', { sessionId: projectId, text: `!tool thread_open ${JSON.stringify({ title: NOTICE_THREAD_TITLE, instructions: NOTICE_PING })}` })
    const noticed = await waitFor('线程那一轮收场后,项目的账本里有一条 reply 通知', async () => {
      const fold = await nextCall(respawned, 'session', 'get', { sessionId: projectId })
      const notice = fold.notices.find((n) => n.kind === 'reply')
      const settledProject = fold.messages.filter((m) => m.role === 'assistant').every((m) => m.status !== 'streaming')
      return notice && settledProject ? notice : undefined
    }, 30_000, 50)
    const threadId = noticed.from.sessionId
    check(threadId !== projectId && noticed.from.title === NOTICE_THREAD_TITLE && new RegExp(`echo\\(\\d+\\): ${NOTICE_PING}`).test(noticed.text), `通知来自线程 ${threadId}(${noticed.from.title}):${JSON.stringify(noticed.text)}`)
    await ensureOverview(page, `session-row-${projectId}`)
    await clickTestId(page, `session-row-${projectId}`)
    const noticeRow = await waitFor('项目里那一行系统行上屏', () => page.evaluate((id) => {
      const row = document.querySelector(`[data-pane-on] [data-ledger-notice][data-agent-notice="${id}"]`)
      if (!row) return undefined
      return { text: row.textContent ?? '', hasMessageId: row.hasAttribute('data-message-id'), clickable: Boolean(row.querySelector('button[data-notice-open]')) }
    }, noticed.id), 15_000, 20)
    check(
      noticeRow.text.includes(NOTICE_THREAD_TITLE) && noticeRow.text.includes(noticed.text) && !noticeRow.hasMessageId && noticeRow.clickable,
      `系统行上是线程的标题与那句回复、不是一条消息、可点(${JSON.stringify(noticeRow.text)})`,
    )
    await page.evaluate((id) => document.querySelector(`[data-pane-on] [data-agent-notice="${id}"] button[data-notice-open]`)?.click(), noticed.id)
    await waitFor('点它之后聊天区换成那个线程(它的一问一答)', async () => {
      const rows = await readPaneMessages(page)
      return rows.some((row) => row.role === 'user' && row.text.includes(NOTICE_PING)) && rows.some((row) => row.role === 'assistant' && row.text.includes(noticed.text))
    }, 15_000, 20)
    check(true, `点了之后聊天区换成线程 ${threadId}:看得到「${NOTICE_PING}」与那句回答`)

    process.stdout.write('\n[13/14] ⑫ 普通编程会话(不开 YOLO)跑 !tool bash:出卡 → axe → 允许一次 → 有结果;再来点「以后不问」;第三次不再出卡\n')
    /*
     * 三次各开一条会话、同一个工作目录:假服务商的 `!tool` 一条会话里只调一次工具(历史里有过工具调用就只回显),
     * 而「以后不问」记的是这个工作目录(本项目)的命令类 —— 第三条会话照样吃到第二条记下的那一类。
     */
    const askDir = await run.tempDir('next-chat-gate-ask-')
    // 工具前审查会拦 bash(审查员是假服务商,结论读不出来就否决),与 ⑧ 同一手在门的临时 store 里关掉;这一步自己再关一次,
    // 不靠 ⑧ 跑过。
    await nextCall(respawned, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    const askCommand = `!tool bash ${JSON.stringify({ command: ASK_COMMAND })}`
    const openAskSession = async (title) => {
      const { id } = await nextCall(respawned, 'session', 'create', { title, workdir: askDir })
      await ensureOverview(page, `session-row-${id}`)
      await clickTestId(page, `session-row-${id}`)
      await waitFor(`聊天区换成了「${title}」(空的)`, async () => (await readPaneMessages(page)).length === 0)
      return id
    }
    /** 一条会话里那一轮收场后的账:那一轮、它的卡、它那次 bash。 */
    const askLedgerOf = async (sessionId) => {
      const fold = await settledTurns(respawned, sessionId, 1)
      const turn = fold.messages.filter((m) => m.role === 'assistant')[0]
      return { asks: fold.permissions.filter((p) => p.runId === turn.id), tool: turn.parts.find((p) => p.kind === 'tool') }
    }
    const ranEcho = (tool) => tool?.ok === true && /hi\n\[exit 0\]$/.test(tool.result?.text ?? '')

    // 第一次:出卡 → 卡在工具卡里、三颗键、字与后端一致 → axe → 允许一次 → 卡收起、有结果。
    const onceId = await openAskSession('庚 · 要授权(一)')
    await typeIntoComposer(page, askCommand)
    const askSentAt = Date.now()
    await clickComposerSend(page)
    const firstCard = await waitFor('权限卡上屏', async () => {
      const read = await readPermissionCard(page)
      return read && read.keys.length > 0 ? read : undefined
    }, 15_000, 10)
    readings.askCardMs = Date.now() - askSentAt
    const pendingNow = await nextCall(respawned, 'session', 'pendingPermissions', { sessionId: onceId })
    const alwaysLabel = pendingNow[0]?.alwaysLabel
    check(
      firstCard.role === 'group' && firstCard.scope === 'permission' && firstCard.name.includes(ASK_COMMAND),
      `卡是一个接在响应链上的 group,可访问名说得出在等什么(「${firstCard.name}」;发送 → 上屏 ${readings.askCardMs}ms)`,
    )
    check(
      firstCard.inToolCard && firstCard.rowStatus === 'pending' && firstCard.key === pendingNow[0]?.toolCallId,
      `卡挂在那次 bash 调用的工具卡里(${firstCard.key}),行上是「等授权」`,
      JSON.stringify(firstCard),
    )
    const [onceKey, alwaysKey, rejectKey] = firstCard.keys
    check(
      typeof alwaysLabel === 'string' && firstCard.keys.length === 3
        && onceKey.decision === 'once' && /^(允许一次|Allow once)$/.test(onceKey.text)
        && alwaysKey.decision === 'always' && alwaysKey.text === alwaysLabel
        && rejectKey.decision === 'reject' && /^(拒绝|Deny)$/.test(rejectKey.text),
      `三颗键:允许一次 / ${alwaysLabel} / 拒绝(第二颗的字就是后端 pendingPermissions 答的 alwaysLabel;没有「本会话」「本工作目录」)`,
      JSON.stringify(firstCard.keys),
    )
    /*
     * 卡站在屏上时扫一遍 axe(与 `gate:permission` ④ / `gate:browser` ⑪ 同一套标签、同一个 legacy 模式)。
     * `setLegacyMode(true)` 是必须的:默认模式下 AxeBuilder 会 `newPage()` 去处理跨 frame,而 Electron 的 CDP 不支持
     * `Target.createTarget`,当场协议报错。
     */
    const axe = await new AxeBuilder({ page })
      .setLegacyMode(true)
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'])
      .include('[data-pane-on] [data-permission-card]')
      .analyze()
    for (const violation of axe.violations) {
      process.stdout.write(`      [${violation.impact}] ${violation.id} —— ${violation.help}\n`)
      for (const node of violation.nodes.slice(0, 4)) process.stdout.write(`        ${node.target.join(' ')}\n`)
    }
    check(axe.violations.length === 0, `权限卡 axe 零违例(过了 ${axe.passes.length} 条规则)`)

    const onceClick = await clickPermissionKey(page, 'once')
    readings.askAnswerFrameMs = onceClick?.ms
    check(onceClick?.answeredNextFrame === true, `点「允许一次」那一帧卡就变「已允许」(下一帧 ${Math.round(onceClick?.ms ?? -1)}ms)`)
    await waitFor('卡收起、这一轮收尾', async () => !(await readPermissionCard(page)) && (await composerMode(page)) === 'send', 30_000, 20)
    const once = await askLedgerOf(onceId)
    check(
      once.asks.length === 1 && once.asks[0].decision === 'allow' && once.asks[0].by === 'user' && once.asks[0].always !== true && ranEcho(once.tool),
      `账本:那张卡 allow by user(没记 always),bash 跑了(${JSON.stringify((once.tool?.result?.text ?? '').slice(-16))})`,
    )
    const rowStatusOf = (callId) => page.evaluate((id) => document.querySelector(`[data-pane-on] [data-call-id="${id}"]`)?.getAttribute('data-tool-status') ?? null, callId)
    await waitFor('屏上那张工具卡收成「完成」', async () => (await rowStatusOf(once.tool.id)) === 'completed', 10_000, 20)
    check(true, `屏上那张工具卡(${once.tool.id})是「完成」`)

    // 第二次(同一个工作目录的另一条会话):同一类命令照样出卡(上一次只放行了一次)→ 点「以后不问」。
    const alwaysId = await openAskSession('庚 · 要授权(二)')
    await typeIntoComposer(page, askCommand)
    await clickComposerSend(page)
    const secondCard = await waitFor('第二次又出卡', async () => {
      const read = await readPermissionCard(page)
      return read && read.keys.length > 0 ? read : undefined
    }, 15_000, 10)
    check(secondCard.keys.some((key) => key.decision === 'always' && key.text === alwaysLabel), `第二次又出卡,还带着「${alwaysLabel}」`)
    const alwaysClick = await clickPermissionKey(page, 'always')
    check(alwaysClick?.answeredNextFrame === true, `点「以后不问」那一帧卡就变「已允许」(下一帧 ${Math.round(alwaysClick?.ms ?? -1)}ms)`)
    await waitFor('卡收起、这一轮收尾', async () => !(await readPermissionCard(page)) && (await composerMode(page)) === 'send', 30_000, 20)
    const always = await askLedgerOf(alwaysId)
    check(
      always.asks.length === 1 && always.asks[0].decision === 'allow' && always.asks[0].always === true && ranEcho(always.tool),
      '账本:第二张卡 allow + always,bash 跑了',
    )

    // 第三次(同一个工作目录的第三条会话):同一类命令不再出卡(整轮盯着 DOM,卡一次都没出现过),账本里这一轮一张卡都没有。
    const quietId = await openAskSession('庚 · 要授权(三)')
    await page.evaluate(() => {
      const sampler = { seen: 0, observer: undefined }
      const look = () => {
        if (document.querySelector('[data-pane-on] [data-permission-card]')) sampler.seen += 1
      }
      sampler.observer = new MutationObserver(look)
      sampler.observer.observe(document.body, { childList: true, subtree: true, attributes: true })
      window.__nextAskSampler = sampler
    })
    await typeIntoComposer(page, askCommand)
    await clickComposerSend(page)
    const quiet = await askLedgerOf(quietId)
    await waitFor('第三次收尾:发送键翻回「发送」', async () => (await composerMode(page)) === 'send', 30_000, 20)
    await waitFor('屏上那张工具卡收成「完成」', async () => (await rowStatusOf(quiet.tool?.id)) === 'completed', 10_000, 20)
    const cardsSeen = await page.evaluate(() => {
      const sampler = window.__nextAskSampler
      sampler.observer.disconnect()
      return sampler.seen
    })
    check(
      cardsSeen === 0 && quiet.asks.length === 0 && ranEcho(quiet.tool),
      '第三次不再出卡(整轮 DOM 里一次都没见过卡,账本里这一轮零张),bash 直接跑了',
      `见过 ${cardsSeen} 次`,
    )

    await stepModelsAndMeter({ page, record: respawned, readings })

    process.stdout.write('\n[14/14] ⑭ 重试开分支:点重试 → 出现 ‹2/2› → 切回 1 看到原回答 → 在 1 上接着聊;流式期间重试那颗点不动\n')
    const branchSessionId = await seedSession(respawned, '辛 · 分支', BRANCH_FIRST)
    const originalRun = await lastAssistantOf(respawned, branchSessionId)
    await ensureOverview(page, `session-row-${branchSessionId}`)
    await clickTestId(page, `session-row-${branchSessionId}`)
    await waitFor('聊天区换成了分支那条会话(一问一答)', async () => (await readPaneMessages(page)).some((row) => row.id === originalRun.id))
    check((await readBranchSwitches(page)).length === 0, '没分过叉时一颗「‹ n / m ›」都没有')

    const retryClick = await page.evaluate((runId) => {
      const button = document.querySelector(`[data-pane-on] [data-message-id="${runId}"] [data-testid="chat-action-retry"]`)
      if (!(button instanceof HTMLButtonElement) || button.disabled) return null
      button.click()
      return performance.now()
    }, originalRun.id)
    check(retryClick !== null, `点得到原回答(${originalRun.id})那一行的「重试」`)
    const retried = await waitFor('出现 ‹2/2›、屏上换成新分支的回答', async () => {
      const switches = await readBranchSwitches(page)
      const rows = await readPaneMessages(page)
      const reply = rows.filter((row) => row.role === 'assistant').at(-1)
      return switches.length === 1 && switches[0].reading === '2/2' && reply && reply.id !== originalRun.id && /echo\(1\)/.test(reply.text) ? { switches, reply } : undefined
    }, 20_000, 10)
    const branchedFold = await settledTurns(respawned, branchSessionId, 2)
    const newRun = branchedFold.messages.find((m) => m.id === retried.reply.id)
    const newBranch = branchedFold.branches[newRun?.branchId ?? '']
    check(
      newRun?.branchId !== 'main' && newBranch?.parentBranchId === 'main' && newBranch?.fromMessageId === originalRun.userMessageId && newRun.userMessageId === originalRun.userMessageId,
      `账本:重试从那条用户消息开了新分支 ${newRun?.branchId}(父 main),新那一轮 ${newRun?.id} 答的还是那条消息;屏上「‹ 2/2 ›」挂在那条用户消息下(${retried.switches[0].under})`,
    )
    check(retried.switches[0].under === originalRun.userMessageId, '「‹ 2/2 ›」只挂在分叉那条用户消息下')

    // 切回 1:点「上一个」那一帧就换(第 5 轴「点击当帧有可见变化」),看到原回答。
    const backFrame = await page.evaluate(async () => {
      const prev = document.querySelector('[data-pane-on] [data-branch-switch] button[data-branch-step="prev"]')
      if (!(prev instanceof HTMLButtonElement) || prev.disabled) return null
      const clickedAt = performance.now()
      prev.click()
      await new Promise((resolve) => requestAnimationFrame(() => resolve()))
      const reading = document.querySelector('[data-pane-on] [data-branch-switch]')?.getAttribute('data-branch-switch')
      const ids = Array.from(document.querySelectorAll('[data-pane-on] [data-message-id]')).map((row) => row.getAttribute('data-message-id'))
      return { reading, ids, ms: performance.now() - clickedAt }
    })
    readings.branchSwitchMs = backFrame?.ms
    check(
      backFrame?.reading === '1/2' && backFrame.ids.includes(originalRun.id) && !backFrame.ids.includes(newRun.id),
      `点「‹」的下一帧就是分支 1/2、屏上是原回答(${originalRun.id});点击 → 那一帧 ${Math.round(backFrame?.ms ?? -1)}ms`,
      JSON.stringify(backFrame),
    )

    // 在 1 上接着聊一句:账本里那句的 branchId 是根分支。
    await typeIntoComposer(page, BRANCH_FOLLOW_UP)
    await clickComposerSend(page)
    await waitFor('在分支 1 上接着聊的回答上屏', async () => {
      const reply = (await readPaneMessages(page)).filter((row) => row.role === 'assistant').at(-1)
      return new RegExp(`echo\\(\\d+\\): ${BRANCH_FOLLOW_UP}`).test(reply?.text ?? '') && (await composerMode(page)) === 'send'
    }, 20_000, 20)
    const followFold = await settledTurns(respawned, branchSessionId, 3)
    const followUp = followFold.messages.find((m) => m.role === 'user' && m.content === BRANCH_FOLLOW_UP)
    check(followUp?.branchId === 'main', `账本里接着聊的那句 branchId 是根分支(${followUp?.branchId})`)

    // 流式期间:重试那颗点不动(灰着,点了也不发),账本里分支没多。
    const branchesBefore = Object.keys(followFold.branches).length
    await typeIntoComposer(page, `!stream ${BRANCH_STREAM_CHARS} ${BRANCH_STREAM_PACE_MS}`)
    await clickComposerSend(page)
    await waitFor('流起来了(发送键是「停止」)', async () => (await composerMode(page)) === 'stop', 10_000, 10)
    const busyRetry = await page.evaluate((runId) => {
      const button = document.querySelector(`[data-pane-on] [data-message-id="${runId}"] [data-testid="chat-action-retry"]`)
      if (!(button instanceof HTMLButtonElement)) return null
      const disabled = button.disabled
      button.click()
      return { disabled }
    }, originalRun.id)
    await waitFor('这一轮收尾:发送键翻回「发送」', async () => (await composerMode(page)) === 'send', 30_000, 20)
    const afterStream = await settledTurns(respawned, branchSessionId, 4)
    check(
      busyRetry?.disabled === true && Object.keys(afterStream.branches).length === branchesBefore,
      '流式期间原回答那一行的「重试」灰着,点了也没发(账本里分支没多)',
      JSON.stringify(busyRetry),
    )

    await stepHiddenBGroup({ page, record: respawned })

    check(pageErrors.length === 0, '页面没有未捕获的异常', pageErrors.slice(0, 3).join(' | '))
  } finally {
    await run.closeAll()
  }

  process.stdout.write(`\n[gate:next-chat] ${results.length}/${results.length} 条通过\n`)
  process.stdout.write(
    `[gate:next-chat] 读数:首屏 ${readings.firstScreenMs}ms(拉起窗 → 两行上屏)/ 点开 → 历史上屏 ${readings.openHistoryMs}ms;`
      + `流式 ${STREAM_CHARS} 字 × ${STREAM_PACE_MS}ms:${readings.stream?.frames} 帧、${readings.stream?.distinctLengths} 种中间长度、`
      + `最长一帧 ${readings.stream?.maxGapMs}ms、≥50ms 长帧 ${readings.stream?.longFrames} 个\n`,
  )
  if (readings.environment) process.stdout.write(`[gate:next-chat] 帧环境:${describeFrameEnvironment(readings.environment)}\n`)
  process.stdout.write(
    `[gate:next-chat] 断网 1 秒:恢复 → 流 live ${readings.offline?.reconnectMs}ms,补齐 ledger ${readings.offline?.ledgerCalls} 发 / inFlight ${readings.offline?.inFlightCalls} 发(取样 ${readings.offline?.samples} 个不同的帧);`
      + `kill -9:端口 ${readings.crash?.oldPort} → ${readings.crash?.newPort},重拉 ${readings.crash?.respawnMs}ms / 界面接上 ${readings.crash?.reconnectMs}ms / 失败上屏 ${readings.crash?.failedShownMs}ms\n`,
  )
  process.stdout.write(
    `[gate:next-chat] 工具卡:行上的尾巴 ${readings.tool?.rowTails} 种、抽屉实时输出 ${readings.tool?.liveSamples} 种(最多 ${readings.tool?.maxLiveLines} 行)\n`,
  )
  process.stdout.write(`[gate:next-chat] 插话:气泡逐帧的次序 ${readings.steer?.orders} 种,全在原位置\n`)
  process.stdout.write(
    `[gate:next-chat] 权限卡:发送 → 卡上屏 ${readings.askCardMs}ms(含假服务商那一轮与一次 pendingPermissions);点「允许一次」→ 下一帧已是「已允许」(${Math.round(readings.askAnswerFrameMs ?? -1)}ms)\n`,
  )
  process.stdout.write(`[gate:next-chat] 分支:点「‹」→ 下一帧已换成分支 1(${Math.round(readings.branchSwitchMs ?? -1)}ms)\n`)
  process.stdout.write('[gate:next-chat] ok —— 列表第一页、打开、发一句、流式、新建、停止、断网补齐、崩溃重拉、工具卡与实时输出、插话、压缩折痕、别的会话推来的通知、权限卡、重试与分支都走新后端\n')
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-chat] FAILED:${error?.stack ?? error}\n`)
  process.exit(1)
})

/*
 * ⑬ **模型与读数**(S4-b 笔 8,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 8;输入框道追加的一段,
 * main 里只多一行调它 —— 上面那些段是聊天道的,这一段不碰它们)。新开一条聊天会话,在它上面:
 *  · 药丸写的是后端的缺省那一对(`fake-1`;会话卡片上没记模型,药丸读的是 `session.environment`);
 *  · 开模型抽屉:假服务商那一组里列着 `fake-1` 与 `fake-counted`(`models.list`)→ 点 `fake-counted` → 抽屉收起、
 *    账本记 `session/model-changed`、环境里是它、药丸写它(这一型缺省不思考,药丸写「关」);
 *  · 再开抽屉,右栏阶梯点「高」→ 那个空间的 `models.list` 里这一型 `thinking.configured === 'high'`、环境的 `thinking`
 *    是 high、药丸写「高」;
 *  · 发一句 → 回答上屏 → 账本里这一轮的 `run/start` 与每一次 `request/recipe` 都是 fake/fake-counted;
 *  · 读数:环知道窗口(可访问名不是「未知」),读数卡上「上下文」是「用量 / 窗口 · n%」、窗口 = 模型卡的
 *    `contextWindow`,「花费」与 `cost.session` 同一个数(格式照 `composer/transitions.formatUsd`);额度那一行不在。
 * 抽屉的行与阶梯都经 `page.evaluate` 派事件(行认 mousedown,阶梯是原生 radio),不动真光标。屏上的字按界面语言
 * 两种都认(门不钉语言:`SHOWN` 那张表是 `src/i18n/{zh,en}.ts` 里对应那几格的原文)。
 */
async function stepModelsAndMeter({ page, record, readings }) {
  // 这一段追加在 `main()` 那一句调用之后,模块级的 const 在它被调到时才初始化是碰巧 —— 表放在函数里。
  const SHOWN = {
    thinkOff: ['关', 'Off'],
    thinkHigh: ['高', 'High'],
    ringKnown: ['上下文用量', 'Context usage'],
    meterContext: ['上下文', 'Context'],
    meterCost: ['花费', 'Spend'],
  }
  process.stdout.write('\n[+] ⑬ 模型与读数:药丸读环境 → 抽屉换 fake-counted → 阶梯选「高」→ 发一句 → 账本里的模型对、读数卡有数\n')
  const { id: sessionId } = await nextCall(record, 'session', 'create', { title: '庚 · 模型与读数' })
  await ensureOverview(page, `session-row-${sessionId}`)
  await clickTestId(page, `session-row-${sessionId}`)
  await waitFor('聊天区换成了新会话(空的)', async () => (await readPaneMessages(page)).length === 0)

  /** 活动那一层的药丸:可访问名、名字那一格、档位那一格(这一型不思考就没有)。 */
  const pill = () => page.evaluate(() => {
    const el = document.querySelector('[data-pane-on] [data-testid="composer-model-pill"]')
    if (!el) return null
    return {
      label: el.getAttribute('aria-label') ?? '',
      name: el.querySelector('[class*="modelPillLabel"]')?.textContent ?? '',
      level: el.querySelector('[class*="modelPillLevel"]')?.textContent ?? '',
      busy: el.getAttribute('aria-busy') === 'true',
    }
  })
  const openDrawer = async () => {
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="composer-model-pill"]')?.click())
    return waitFor('模型抽屉开了、列着假服务商那一组', () => page.evaluate(() => {
      const drawer = document.querySelector('[data-pane-on] [data-testid="composer-drawer"]')
      const rows = Array.from(drawer?.querySelectorAll('[class*="pickRow"]') ?? []).map((row) => row.querySelector('[class*="pickMono"]')?.textContent ?? '')
      return rows.includes('fake-1') && rows.includes('fake-counted') ? rows : undefined
    }), 15_000, 20)
  }
  const environment = () => nextCall(record, 'session', 'environment', { sessionId })

  const before = await waitFor('药丸写的是后端的缺省那一对(读环境)', async () => {
    const shown = await pill()
    return shown?.name === 'fake-1' ? shown : undefined
  }, 15_000, 20)
  const defaultEnv = await environment()
  check(defaultEnv.modelId === 'fake-1' && before.level === '', `药丸「${before.label}」= 环境里的缺省 ${defaultEnv.providerId}/${defaultEnv.modelId}(这一型不思考,不写档)`)

  const listed = await openDrawer()
  check(listed.includes('fake-1') && listed.includes('fake-counted'), `抽屉列着 models.list 里的模型(共 ${listed.length} 行,含 fake-1 / fake-counted)`)
  const picked = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-pane-on] [data-testid="composer-drawer"] [class*="pickRow"]'))
    const row = rows.find((el) => el.querySelector('[class*="pickMono"]')?.textContent === 'fake-counted')
    if (!row) return false
    row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
    return true
  })
  check(picked, '点了抽屉里 fake-counted 那一行')
  const switched = await waitFor('换模型落账:环境里是 fake-counted,药丸跟着换、抽屉收起', async () => {
    const env = await environment()
    const shown = await pill()
    const drawerOpen = await page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="model-detail-card"]')))
    return env.modelId === 'fake-counted' && shown?.name === 'fake-counted' && !shown.busy && !drawerOpen ? { env, shown } : undefined
  }, 15_000, 20)
  const ledgerAfterSwitch = (await nextCall(record, 'session', 'ledger', { sessionId })).records
  const modelChanged = ledgerAfterSwitch.filter((r) => r.type === 'session/model-changed').at(-1)
  check(
    modelChanged?.data.providerId === 'fake' && modelChanged.data.modelId === 'fake-counted' && SHOWN.thinkOff.includes(switched.shown.level),
    `账本记了 session/model-changed(fake/fake-counted),药丸「${switched.shown.label}」(缺省不思考 = 关)`,
  )

  await openDrawer()
  const rung = await waitFor('右栏那张卡画出思考阶梯(关 / 低 / 中 / 高)', () => page.evaluate(() => {
    const card = document.querySelector('[data-pane-on] [data-testid="model-detail-card"]')
    const values = Array.from(card?.querySelectorAll('input[type="radio"]') ?? []).map((input) => input.value)
    return values.length > 0 ? values : undefined
  }), 15_000, 20)
  check(rung.join(',') === 'off,low,medium,high', `阶梯四档 = 模型卡声明的档(${rung.join(' / ')})`)
  await page.evaluate(() => {
    const input = document.querySelector('[data-pane-on] [data-testid="model-detail-card"] input[type="radio"][value="high"]')
    input?.click()
  })
  const thought = await waitFor('档位落账:那个空间的目录里这一型配的是 high、环境的 thinking 是 high、药丸写「高」', async () => {
    const list = await nextCall(record, 'models', 'list', { spaceId: defaultEnv.spaceId })
    const card = list.models.find((m) => m.providerId === 'fake' && m.id === 'fake-counted')
    const env = await environment()
    const shown = await pill()
    const checked = await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="model-detail-card"] input[type="radio"]:checked')?.value ?? '')
    return card?.thinking.configured === 'high' && env.thinking === 'high' && SHOWN.thinkHigh.includes(shown?.level) && checked === 'high' ? { card, shown } : undefined
  }, 15_000, 20)
  check(true, `models.setThinking 写进空间 ${defaultEnv.spaceId} 的表(configured=${thought.card.thinking.configured}),阶梯按下的是 high,药丸「${thought.shown.label}」`)
  // 收起抽屉(再点一次药丸),再发话。
  await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="composer-model-pill"]')?.click())
  await waitFor('抽屉收起', () => page.evaluate(() => !document.querySelector('[data-pane-on] [data-testid="model-detail-card"]')), 10_000, 20)

  await typeIntoComposer(page, 'models-and-meter')
  await clickComposerSend(page)
  await waitFor('回答上屏、发送键翻回「发送」', async () => {
    const rows = await readPaneMessages(page)
    const reply = rows.filter((m) => m.role === 'assistant').at(-1)
    return /echo\(\d+\): models-and-meter/.test(reply?.text ?? '') && (await composerMode(page)) === 'send'
  }, 30_000, 20)
  const records = (await nextCall(record, 'session', 'ledger', { sessionId })).records
  const runStart = records.filter((r) => r.type === 'run/start').at(-1)
  const recipes = records.filter((r) => r.type === 'request/recipe' && r.data.runId === runStart?.data.runId)
  check(
    runStart?.data.providerId === 'fake' && runStart.data.modelId === 'fake-counted' && recipes.length > 0
      && recipes.every((r) => r.data.providerId === 'fake' && r.data.modelId === 'fake-counted'),
    `账本里这一轮用的是 fake/fake-counted(run/start + ${recipes.length} 次 request/recipe)`,
  )

  const costSummary = await waitFor('cost.session 记上了这一轮的花费', async () => {
    const summary = await nextCall(record, 'cost', 'session', { sessionId })
    return summary.requests > 0 && summary.unpriced === 0 && summary.usd > 0 ? summary : undefined
  }, 15_000, 50)
  const budget = await nextCall(record, 'session', 'budget', { sessionId })
  const expectedCost = `$${formatUsdLikeShell(costSummary.usd)}`
  const meter = await waitFor('读数卡上「上下文」与「花费」两行都有数,环知道窗口', () => page.evaluate((shown) => {
    const panel = document.querySelector('[data-pane-on] [data-testid="composer-panel"]')
    const card = panel?.parentElement?.querySelector('[class*="meterCard"]') ?? document.querySelector('[data-pane-on] [class*="meterCard"]')
    const ring = document.querySelector('[data-pane-on] [role="img"][class*="ctxRing"]')
    if (!card || !ring) return undefined
    const rows = Array.from(card.querySelectorAll('[class*="meterRow"]')).map((row) => ({
      key: row.querySelector('[class*="meterKey"]')?.textContent ?? '',
      value: row.querySelector('[class*="meterVal"]')?.textContent ?? '',
    }))
    const context = rows.find((row) => shown.meterContext.includes(row.key))
    const spent = rows.find((row) => shown.meterCost.includes(row.key))
    return context && spent && context.value.includes('/') ? { rows, ring: ring.getAttribute('aria-label') ?? '' } : undefined
  }, SHOWN), 15_000, 50)
  const contextRow = meter.rows.find((row) => SHOWN.meterContext.includes(row.key))
  const costRow = meter.rows.find((row) => SHOWN.meterCost.includes(row.key))
  check(
    SHOWN.ringKnown.includes(meter.ring) && /\/ 8k · \d+%$/.test(contextRow.value),
    `环知道窗口(「${meter.ring}」);上下文那一行「${contextRow.value}」(窗口 = fake-counted 的 contextWindow 8k;budget ${budget?.budget.totalTokens} / 服务商报 ${budget?.usage?.inputTokens})`,
  )
  check(costRow.value === expectedCost, `花费那一行「${costRow.value}」= cost.session 的 ${costSummary.usd}(${costSummary.requests} 次请求)`)
  check(
    meter.rows.every((row) => SHOWN.meterContext.includes(row.key) || SHOWN.meterCost.includes(row.key)),
    '卡上只有「上下文」「花费」两行:额度那一行不画(新后端的额度以后按服务商加),tokens / 缓存命中这几行新契约里没有按会话的产地',
    meter.rows.map((row) => `${row.key}:${row.value}`).join(' | '),
  )
  readings.modelsMeter = { context: contextRow.value, cost: costRow.value }
}

/** 与壳的 `composer/transitions.formatUsd` 同一条读法(读数卡上的「花费」照它写):≥1 两位;否则四位起步、末尾零去掉、至少两位。 */
function formatUsdLikeShell(value) {
  if (!Number.isFinite(value) || value === 0) return '0.00'
  if (value >= 1) return value.toFixed(2)
  const raw = value.toFixed(4).replace(/0+$/, '')
  const decimals = raw.split('.')[1] ?? ''
  return decimals.length < 2 ? value.toFixed(2) : raw
}

/*
 * ⑮ **B 组藏起来**(S4-b 笔 12,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6 笔 12、§1 B 组清单;输入框道追加的
 * 一段,main 里只多一行调它)。新后端下能力表 = `backend.status` 答的契约清单(`src/platform/backend-capabilities.ts`),
 * 每张「按能力枚举」的表逐行自述 `requires`:
 *  · Dock 上 B 组的瓦一块都不在(检索、音乐、待办、内存),会话 / 目录 / 改动 / 终端 / 浏览器 / 通知 / 工作区 / 设置 /
 *    所有应用照旧在;
 *  · 「所有应用」里同样不列它们;
 *  · 设置页导航里没有宠物 / Agent / 检索 / 笔记四页。
 * 探针答的契约清单里确实没有它们要的那几份(门先核这一句,免得「清单里本来就有」时这一段空过)。
 */
async function stepHiddenBGroup({ page, record }) {
  process.stdout.write('\n[+] ⑮ B 组藏起来:Dock、「所有应用」、设置页导航里都没有\n')
  const { contracts } = await nextCall(record, 'backend', 'status', {})
  const B_CONTRACTS = ['search', 'music', 'todo', 'memory', 'pet', 'acp', 'notes']
  check(B_CONTRACTS.every((id) => !contracts.includes(id)), `backend.status 答的契约清单里没有 B 组那几份(${contracts.join(' / ')})`)
  const B_TILES = ['search', 'music', 'todo', 'memory']
  const KEPT_TILES = ['sessions', 'files', 'diff', 'terminal', 'browser', 'notifications', 'workspace', 'settings', 'apps']
  const B_PAGES = ['pet', 'agents', 'search', 'notes']
  const shown = (ids) => page.evaluate((list) => list.filter((id) => document.querySelector(`[data-testid="${id}"]`)), ids)

  const tiles = await shown([...B_TILES, ...KEPT_TILES].map((id) => `dock-tile-${id}`))
  check(B_TILES.every((id) => !tiles.includes(`dock-tile-${id}`)), `Dock 上 B 组的瓦一块都不在(${B_TILES.join(' / ')})`, tiles.join(' '))
  check(KEPT_TILES.every((id) => tiles.includes(`dock-tile-${id}`)), `别的瓦照旧在(${KEPT_TILES.join(' / ')})`, tiles.join(' '))

  await clickTestId(page, 'dock-tile-apps')
  await waitFor('「所有应用」开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="apps-panel"]'))), 10_000, 20)
  const rows = await shown([...B_TILES, 'sessions'].map((id) => `apps-row-${id}`))
  check(rows.length === 1 && rows[0] === 'apps-row-sessions', '「所有应用」里不列 B 组的瓦(会话那一行照旧在)', rows.join(' '))

  await clickTestId(page, 'dock-tile-settings')
  await waitFor('设置开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="settings-panel"]'))), 10_000, 20)
  const nav = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid^="settings-nav-"]')).map((el) => el.getAttribute('data-testid').slice('settings-nav-'.length)))
  check(B_PAGES.every((id) => !nav.includes(id)) && nav.includes('general') && nav.includes('models'), `设置页导航里没有 ${B_PAGES.join(' / ')} 四页(列着:${nav.join(' / ')})`)

  const probe = await page.evaluate(() => window.__d0 ?? null)
  check(probe?.backend === 'next', '连着的是新后端(这一段量的是新后端下的表)')
}

