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

async function main() {
  const run = createGateRun()
  const readings = {}
  try {
    process.stdout.write('\n[1/9] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-chat-gate-next-store-')
    const shellStore = await run.tempDir('next-chat-gate-shell-store-')
    const userDataDir = await run.tempDir('next-chat-gate-udd-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })

    process.stdout.write('\n[2/9] 预建两条会话(独立起一台新后端,建完停掉;之后桌面自己拉起它那一台)\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const seededA = await seedSession(seeder.record, '甲 · 预建会话', 'seed-a')
    const seededB = await seedSession(seeder.record, '乙 · 预建会话', 'seed-b')
    check(Boolean(seededA && seededB), `预建了两条:${seededA} / ${seededB}`)
    await seeder.stop()

    process.stdout.write('\n[3/9] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)→ ① 两条出现在会话列表\n')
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

    process.stdout.write('\n[4/9] ② 点开「甲」看到历史 → ③ 发 !stream,流式期间正文在长\n')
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

    process.stdout.write('\n[5/9] ④ 总览上点「新会话」→ 新后端多一条、列表多一行 → 发 hi → echo(1): hi\n')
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

    process.stdout.write('\n[6/9] ⑤ 发 !hang → 点停止 → 收成中止\n')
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

    process.stdout.write('\n[7/9] ⑥ 流到一半断网 1 秒(CDP offline 拦新请求 + 门的转发代理掐断已建立的连接)再恢复 → 自己接上,文字与账本逐字相等\n')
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

    process.stdout.write('\n[8/9] ⑦ 流到一半 kill -9 后端 → 监督件重拉 → 界面连到新端口 → 那一轮显示失败 → 再发一句能回\n')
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

    process.stdout.write('\n[9/9] ⑧ YOLO 编程会话里跑 !tool bash:跑着时卡上的尾巴在长,收场后卡上是结果与退出码\n')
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
  process.stdout.write(
    `[gate:next-chat] 断网 1 秒:恢复 → 流 live ${readings.offline?.reconnectMs}ms,补齐 ledger ${readings.offline?.ledgerCalls} 发 / inFlight ${readings.offline?.inFlightCalls} 发(取样 ${readings.offline?.samples} 个不同的帧);`
      + `kill -9:端口 ${readings.crash?.oldPort} → ${readings.crash?.newPort},重拉 ${readings.crash?.respawnMs}ms / 界面接上 ${readings.crash?.reconnectMs}ms / 失败上屏 ${readings.crash?.failedShownMs}ms\n`,
  )
  process.stdout.write(
    `[gate:next-chat] 工具卡:行上的尾巴 ${readings.tool?.rowTails} 种、抽屉实时输出 ${readings.tool?.liveSamples} 种(最多 ${readings.tool?.maxLiveLines} 行)\n`,
  )
  process.stdout.write('[gate:next-chat] ok —— 列表第一页、打开、发一句、流式、新建、停止、断网补齐、崩溃重拉、工具卡与实时输出都走新后端\n')
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-chat] FAILED:${error?.stack ?? error}\n`)
  process.exit(1)
})
