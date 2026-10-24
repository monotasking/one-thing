#!/usr/bin/env node
/**
 * `gate:next-chat-layout` —— **新后端档的交互预算门**(S4-b 笔 3,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md`
 * §6 笔 3 与 §8「风险」;旧档的同类门是 `gate-chat-layout.mjs`,体例照它)。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端,在**真店规模的新账本**上量壳 `CLAUDE.md` 第 5 轴的五个数:
 *   ① 点会话行之后**第一帧**有可见变化(列表高亮换行)        ≤ 16ms
 *   ② 停靠池命中,那条会话的最后一条消息进视口               ≤ 100ms
 *   ③ 冷载,首屏上屏                                          ≤ 300ms
 *   ④ 来回切(两边都在池里,两跳各自的上屏)                  ≤ 50ms
 *   ⑤ 大会话上流式一轮(假服务商 `!stream <字数> <毫秒>`)期间  零个 ≥ 50ms 的长帧
 * 外加三笔**只报不判**的读数(第 5 轴没给它们立数,笔 11 拿它们挑治法):
 *   ⑥ 后端**第一次打开**这条大会话:独立起一台新后端(系统 node 跑门自己打的 `backend-next.cjs`),从发 `session.get`
 *     到应答收齐,冷一次、热一次(热的那次会话已经开着,差值就是打开那一步的钱:`Ledger.recover` 整本读一遍校验 seq、
 *     `Session.open` 再整本读一遍并折);桌面里那一次冷载的
 *     `session.get` 再拆成「到响应头」(后端读折 + 序列化,Electron 当 node 跑)与「到 JSON 解析完」(传输 + 渲染层解析);
 *     夹具自检顺带量出的「读 / 解析 / 折 / 序列化」四段离线读数一并列出;
 *   ⑦ **停靠池开销**:新流是全局广播,停着的机器照收照折。池里停满 8 台(大、中两条 + 6 条小会话),往这 8 条里同时发
 *     `!stream`,对照往 8 条**没开过**的会话里发同样的量 —— 两段窗口里渲染进程的主线程时间(CDP `Performance.getMetrics`
 *     的 Task / Script / Layout / Style 增量)、长帧与最长帧,以及门自己在流上数到的广播字节(按记录类型分);
 *   ⑧ 冷载那一次的 DOM 规模与 GC 之后的 JS 堆。
 *
 * ── 过渡值(`TRANSITIONAL`)────────────────────────────────────────────────
 * 今天达不到第 5 轴原数的格写在下面那张表上,**两档各一列**,每行带实测读数、目标与退场判据。与旧档不同的一点是
 * 本笔派工单写死的:**过渡格只报不判**(笔 11 是「真店规模达标」那一笔,它要拿这张表的读数挑治法;在那之前给一个
 * 抬高的阈值等于又立了一个没人认的数)。`BUDGET` 一个数都不动 —— 它就是第 5 轴那张表;达标的格硬判。
 *
 * ── 夹具:`scripts/lib/seed-large-ledger-next.mjs` ─────────────────────────
 * 直接写新格式的账本、blob 与 `sessions-index.json`(大会话 400 条消息 / 900 次工具调用 / ≥50MB / 22 个大结果进 blob,
 * 中会话 120 条,小会话凑到 600 多张卡),写完用契约 `foldAll` 自检。夹具要 `tsx`(契约是 `.ts` 源码),所以它在
 * 子进程里跑(`node --import tsx`),门自己仍是纯 node。
 *
 * ── 纪律(`scripts/lib/next-desktop-harness.mjs` 文件头)────────────────────
 * 产物进门自己的构建目录(不碰 `dist/` 与 `dist-electron/`)、屏外档(不被 1Hz 节流,第 5 轴的毫秒才量得准)、
 * 临时 `--user-data-dir`、新旧 store 全是临时目录、`file` 档钥匙、假服务商;dev 档的 vite 另挑端口(缺省 5196,
 * `ONETHING_GATE_VITE_PORT` 可换,**绝不是 5175**),缓存目录在门的构建目录下;输入只走 CDP / `page.evaluate`;
 * `finally` 里收掉自己起的一切。不连、不停、不发信号给用户本机在跑的桌面与后端。
 *
 * 跑法:
 *   `npm run gate:next-chat-layout`              —— dev 渲染层
 *   `npm run gate:next-chat-layout -- --prod`    —— prod 渲染层
 *   `... -- --report`                            —— 只报读数,连达标格也不判(出基线用)
 *   `... -- --json`                              —— 末尾打一份机器读的读数
 *   `... -- --no-build` / `--build-dir=<目录>`    —— 复用上一趟的产物 / 换构建目录(缺省与 gate:next-chat 同一个)
 */
import { spawnSync } from 'node:child_process'
import { connect } from 'node:net'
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
  nextGateEnv,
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
const PROD = args.has('prod')
const LANE = PROD ? 'prod' : 'dev'
const JSON_OUT = args.has('json')
const REPORT_ONLY = args.has('report')
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))
const DEV_PORT = Number(process.env.ONETHING_GATE_VITE_PORT ?? 5196)
const FIXTURE = path.join(appRoot, 'scripts/lib/seed-large-ledger-next.mjs')

/** 夹具的硬底线(第 5 轴「真店规模夹具」那一句):不够就不是这道门要量的那个量级。 */
const FIXTURE_FLOOR = { bytes: 50 * 1024 * 1024, messages: 400, toolCalls: 900, cards: 500 }

/** ⑤ 那一轮:字数 × 每字毫秒(后端时钟一次吐一个字,源头 16ms 合批)。 */
const STREAM_CHARS = 400
const STREAM_PACE_MS = 12
const STREAM_TEXT = '0123456789'.repeat(Math.ceil(STREAM_CHARS / 10)).slice(0, STREAM_CHARS)
/** ⑦ 两段窗口里每条会话吐的量。 */
const POOL_STREAM = '!stream 240 10'
const POOL_SIZE = 8

/**
 * ── 预算 ──────────────────────────────────────────────────────────────────
 * 壳 `CLAUDE.md` 第 5 轴那张表(用户 09-10 立的),一个数都不许改。
 */
const BUDGET = {
  firstPaintMs: 16,
  poolHitMs: 100,
  coldLoadMs: 300,
  warmSwitchMs: 50,
  streamLongFrameMs: 50,
}

/**
 * ── **过渡格**(笔 3,10-24;只报不判,见文件头)──────────────────────────
 * 每行:实测读数(`reading`,两趟以上的上限与各趟原数)、目标(`BUDGET` 里那一格)、退场判据(`exit`)。
 * 那一格在这一档上真的达标之后**删掉这一行**,门就开始硬判它 —— 不是把读数改小。
 */
const TRANSITIONAL = {
  /*
   * dev 档,10-24 三趟(同一台机器,`--report`):五格都不达标。大头两处 ——
   *  · 冷载:后端打开 24.8MB 的折账(到响应头 469–511ms,其中「整本读两遍 + 解析两遍 + 折」≈ 430–480ms,契约
   *    foldAll 本身只要 5ms)+ 渲染层一次画 400 条(最长帧 `Response.json.then` 1.1–1.2s);
   *  · 切换与流式:点击那一次同步提交(dispatchDiscreteEvent 77–140ms,含强排 23–25ms)、流式每帧整棵重摆
   *    (`FrameRequestCallback@chat-machine-next.ts` 92ms)—— dev 的 React 比 prod 贵三四倍,prod 上这三格达标。
   */
  dev: {
    firstPaintMs: { reading: '168 / 185 / 172ms(三趟各自五次里最慢的一次)', exit: '笔 11 落地后删行(点击当帧只换高亮与外壳,内容切换标 transition)' },
    poolHitMs: { reading: '103 / 132 / 117ms(大#2)', exit: '笔 11 落地后删行(池命中那一下的同步提交降下来)' },
    coldLoadMs: { reading: '1808 / 1810 / 1928ms', exit: '笔 11 落地后删行(冷载走 session.page 24 条,后端 page 从内存折账切片)' },
    warmSwitchMs: { reading: '168 / 185 / 172ms(中#2 / 大#3 里慢的那一跳)', exit: '笔 11 落地后删行(同 ①)' },
    streamLongFrameMs: { reading: '125 / 134 / 158ms(LoAF ≥50ms 1 / 3 / 4 个)', exit: '笔 11 落地后删行(流式那一帧只重摆在长的那一条)' },
  },
  /*
   * prod 档,10-24 三趟(夹具补上成本用量账之后的三趟;之前两趟后端起来就在后台把每本账都打开了,冷载量成了热的,
   * 不算):②④⑤ 达标、硬判(② 35–42 / ④ 35–43 / ⑤ 17–26ms);①③ 不达标。旧档同一格 ① 今天也挂着过渡值 40ms。
   */
  prod: {
    firstPaintMs: { reading: '54 / 42 / 43ms(三趟各自五次里最慢的一次)', exit: '笔 11 落地后删行(点击当帧只换高亮与外壳,内容切换标 transition)' },
    coldLoadMs: { reading: '1233 / 1042 / 977ms(后端打开到响应头 418–578ms,渲染层画 400 条最长帧约 450–480ms)', exit: '笔 11 落地后删行(冷载走 session.page 24 条,后端 page 从内存折账切片)' },
  },
}

const results = []
const failures = []
const pending = []
const readings = { lane: LANE, budget: BUDGET }

function check(ok, label) {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}\n`)
  if (!ok) failures.push(label)
}

/** 第 5 轴一格:有过渡行就只报(并列出读数、目标、退场判据),没有就硬判。 */
function judge(key, value, label, within = (v) => v <= BUDGET[key]) {
  const transitional = TRANSITIONAL[LANE][key]
  const ok = value !== null && Number.isFinite(value) && within(value)
  if (transitional) {
    pending.push({ key, value, ...transitional })
    process.stdout.write(`  ${ok ? '○' : '…'} ${label}【${LANE} 过渡格,只报不判:今天读数 ${transitional.reading},目标 ${BUDGET[key]};退场 ${transitional.exit}】\n`)
    return
  }
  check(ok, `${label}(目标 ${key === 'streamLongFrameMs' ? '<' : '≤'} ${BUDGET[key]})`)
}

function portConnects(host, port) {
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    const settle = (value) => {
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(500)
    socket.once('connect', () => settle(true))
    socket.once('timeout', () => settle(false))
    socket.once('error', () => settle(false))
  })
}

/** 一次新后端调用,拆成「到响应头」与「到 JSON 解析完」两段。 */
async function timedCall(record, contract, name, body = {}) {
  const started = performance.now()
  const response = await fetch(`http://${record.host}:${record.port}/api/${contract}/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${record.token}` },
    body: JSON.stringify(body),
  })
  const headersMs = performance.now() - started
  const text = await response.text()
  const bodyMs = performance.now() - started
  if (!response.ok) throw new Error(`${contract}.${name} HTTP ${response.status}:${text.slice(0, 300)}`)
  const answer = JSON.parse(text)
  return { answer, headersMs: Math.round(headersMs), totalMs: Math.round(performance.now() - started), bodyMs: Math.round(bodyMs), bytes: Buffer.byteLength(text, 'utf8') }
}

/* ── 门自己在全局流上数广播量(⑦)──────────────────────────────────────────
 *
 * 新后端的 `/api/stream` 广播所有会话的记录与信号,每个订阅者收到的是同一份字节。所以「渲染层每秒要收多少、解析
 * 多少」不必在页里量:门自己订一条,按窗口记字节与帧数(记录按类型、信号按名字)。顺带用它等「这几轮都收场了」。
 */
class BroadcastMeter {
  #abort = new AbortController()
  #window = null
  #runEnds = new Set()
  #ready = false

  async start(record) {
    const response = await fetch(`http://${record.host}:${record.port}/api/stream`, {
      headers: { authorization: `Bearer ${record.token}` },
      signal: this.#abort.signal,
    })
    if (!response.ok || !response.body) throw new Error(`订不上 /api/stream:HTTP ${response.status}`)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    void (async () => {
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        buffer += decoder.decode(value, { stream: true })
        let cut = buffer.indexOf('\n\n')
        while (cut >= 0) {
          this.#frame(buffer.slice(0, cut))
          buffer = buffer.slice(cut + 2)
          cut = buffer.indexOf('\n\n')
        }
      }
    })().catch(() => undefined)
    await waitFor('门自己的那条流收到 ready', () => this.#ready, 15_000)
  }

  #frame(text) {
    const data = text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
    if (!data) return
    const frame = JSON.parse(data)
    if (frame.kind === 'ready') this.#ready = true
    if (frame.kind === 'record' && frame.record?.type === 'run/end') this.#runEnds.add(frame.record.data.runId)
    const w = this.#window
    if (!w) return
    const bytes = Buffer.byteLength(text, 'utf8') + 2
    w.bytes += bytes
    w.frames += 1
    const key = frame.kind === 'record' ? `record:${frame.record?.type}` : frame.kind === 'signal' ? `signal:${frame.name}` : frame.kind
    const slot = (w.byKind[key] ??= { frames: 0, bytes: 0, max: 0 })
    slot.frames += 1
    slot.bytes += bytes
    slot.max = Math.max(slot.max, bytes)
  }

  begin() {
    this.#window = { bytes: 0, frames: 0, byKind: {}, startedAt: performance.now() }
  }

  end() {
    const w = this.#window
    this.#window = null
    const top = Object.entries(w.byKind).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 6)
      .map(([kind, slot]) => ({ kind, ...slot }))
    return { bytes: w.bytes, frames: w.frames, seconds: Math.round((performance.now() - w.startedAt) / 100) / 10, top }
  }

  sawRunEnd(runId) {
    return this.#runEnds.has(runId)
  }

  stop() {
    this.#abort.abort()
  }
}

/* ── 页内探针 ─────────────────────────────────────────────────────────────
 *
 * 与旧档同一套(时刻的产地是页内 `performance.now()`,t0 取捕获相位的 `mousedown`),外加两样:
 *  · 包一层 `fetch`,只包 `/api/<契约>/<名字>`(`/api/stream` 是不会结束的流,原样放过),记「到响应头」与
 *    「`response.json()` 解析完」两个时刻和 `content-length` —— 不 `clone()`,冷载那一下几十 MB 的应答不读两遍;
 *  · 长帧(LoAF)记下最长的几段脚本归因,冷载那一下的钱花在谁身上看得见。
 */
async function installProbe(page) {
  await page.evaluate(() => {
    if (window.__nextLayoutProbe) return
    const P = (window.__nextLayoutProbe = { loaf: [], net: [], run: null })
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const scripts = (entry.scripts ?? [])
            .map((s) => ({ dur: Math.round(s.duration), forced: Math.round(s.forcedStyleAndLayoutDuration ?? 0), invoker: String(s.invoker ?? '').slice(0, 80), fn: s.sourceFunctionName ?? '', src: String(s.sourceURL ?? '').split('/').pop()?.slice(0, 60) ?? '' }))
            .sort((a, b) => b.dur - a.dur)
            .slice(0, 3)
          P.loaf.push({ dur: entry.duration, blocking: entry.blockingDuration, start: entry.startTime, scripts })
        }
      }).observe({ type: 'long-animation-frame', buffered: true })
    } catch (error) {
      P.loafErr = String(error)
    }
    const rawFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input?.url ?? String(input)
      if (!url.includes('/api/') || url.includes('/api/stream')) return rawFetch(input, init)
      let label = url
      try { label = new URL(url).pathname.replace(/^\/api\//, '') } catch { /* 认不出就记原样 */ }
      const entry = { label, start: performance.now(), headers: null, body: null, bytes: -1 }
      P.net.push(entry)
      if (P.net.length > 400) P.net.shift()
      const response = await rawFetch(input, init)
      entry.headers = performance.now()
      entry.bytes = Number(response.headers.get('content-length') ?? -1)
      const json = response.json.bind(response)
      response.json = async () => {
        try {
          return await json()
        } finally {
          entry.body = performance.now()
        }
      }
      return response
    }

    const highlight = () =>
      document.querySelector('[data-testid^="session-row-"][aria-selected="true"]')?.getAttribute('data-testid') ?? ''
    const liveStream = () =>
      document.querySelector('[data-pane-on] [data-testid="chat-stream"]') ?? document.querySelector('[data-testid="chat-stream"]')
    const visible = (messageId) => {
      const scroll = liveStream()
      const row = messageId && scroll ? scroll.querySelector(`[data-message-id="${messageId}"]`) : null
      if (!(scroll instanceof HTMLElement) || !row) return false
      const box = scroll.getBoundingClientRect()
      const rect = row.getBoundingClientRect()
      if (rect.height <= 0) return false
      return rect.bottom > box.top && rect.top < box.bottom
    }
    P.arm = (wantMessageId) => {
      const run = { wantMessageId, baseline: highlight(), t0: null, firstPaintMs: null, contentMs: null, done: false }
      P.run = run
      const onDown = () => {
        run.t0 = performance.now()
        const tick = () => {
          if (run.done) return
          const now = performance.now()
          if (run.firstPaintMs === null && highlight() !== run.baseline) run.firstPaintMs = now - run.t0
          if (run.contentMs === null && visible(run.wantMessageId)) run.contentMs = now - run.t0
          if ((run.firstPaintMs !== null && run.contentMs !== null) || now - run.t0 > 120_000) {
            run.done = true
            return
          }
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }
      window.addEventListener('mousedown', onDown, { capture: true, once: true })
    }
  })
}

const probeMark = (page) => page.evaluate(() => window.__nextLayoutProbe.loaf.length)

function harvestLoaf(page, mark) {
  return page.evaluate((m) => {
    const loaf = window.__nextLayoutProbe.loaf.slice(m)
    const longest = loaf.reduce((best, entry) => (entry.dur > (best?.dur ?? -1) ? entry : best), null)
    return {
      frames: loaf.length,
      longestFrame: Math.round(longest?.dur ?? 0),
      longFrames: loaf.map((entry) => Math.round(entry.dur)).filter((dur) => dur >= 50),
      blockingMs: Math.round(loaf.reduce((sum, entry) => sum + (entry.blocking ?? 0), 0)),
      topScripts: longest?.scripts ?? [],
    }
  }, mark)
}

/** CDP 真点一下(`mousedown` 才有捕获相位的 t0;不动真光标)。 */
async function cdpClickTestId(cdp, page, testId) {
  const box = await page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`)
    if (!el) return null
    el.scrollIntoView({ block: 'nearest' })
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + Math.min(rect.height / 2, 12)) }
  }, testId)
  if (!box) throw new Error(`点不到 [data-testid="${testId}"]`)
  const common = { x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...common })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...common, buttons: 0 })
}

function paneHas(page, messageId) {
  return page.evaluate((id) => {
    const scroll = document.querySelector('[data-pane-on] [data-testid="chat-stream"]')
    const row = scroll?.querySelector(`[data-message-id="${id}"]`)
    return Boolean(row && row.getBoundingClientRect().height > 0)
  }, messageId)
}

/** 一次「点会话行 → 它上屏」:布岗 → CDP 点 → 等两个时刻齐了 → 等停稳 → 收长帧与这一下发过的调用。 */
async function measureSwitch(cdp, page, { label, sessionId, lastMessageId }) {
  const mark = await probeMark(page)
  const netMark = await page.evaluate(() => window.__nextLayoutProbe.net.length)
  await page.evaluate((id) => window.__nextLayoutProbe.arm(id), lastMessageId)
  await cdpClickTestId(cdp, page, `session-row-${sessionId}`)
  const run = await waitFor(`${label} 的内容上屏`, async () => {
    const value = await page.evaluate(() => {
      const r = window.__nextLayoutProbe.run
      return r ? { ...r } : null
    })
    return value && value.t0 !== null && value.contentMs !== null ? value : undefined
  }, 150_000, 100)
  await delay(2500)
  const cost = await harvestLoaf(page, mark)
  const net = await page.evaluate(({ from, t0 }) => window.__nextLayoutProbe.net.slice(from)
    .filter((entry) => entry.start >= t0 - 5)
    .map((entry) => ({
      label: entry.label,
      atMs: Math.round(entry.start - t0),
      headersMs: entry.headers === null ? null : Math.round(entry.headers - entry.start),
      bodyMs: entry.body === null ? null : Math.round(entry.body - entry.start),
      doneAtMs: entry.body === null ? null : Math.round(entry.body - t0),
      bytes: entry.bytes,
    })), { from: netMark, t0: run.t0 })
  return {
    label,
    firstPaintMs: run.firstPaintMs === null ? null : Math.round(run.firstPaintMs),
    contentMs: Math.round(run.contentMs),
    longestFrame: cost.longestFrame,
    longFrames: cost.longFrames.length,
    topScripts: cost.topScripts,
    net,
  }
}

/** CDP `Performance.getMetrics` 里主线程那四格(秒,累计)→ 毫秒。 */
async function mainThreadMetrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics')
  const get = (name) => (metrics.find((m) => m.name === name)?.value ?? 0) * 1000
  return { task: get('TaskDuration'), script: get('ScriptDuration'), layout: get('LayoutDuration'), style: get('RecalcStyleDuration') }
}

/**
 * ⑦ 的一段窗口:往 `sessionIds` 里同时发一句 `!stream`,等这几轮都收场,量这一段里渲染进程付了多少。
 * `record` 是桌面拉起的那台后端(门直接调它,不经界面)。
 */
async function measurePoolWindow(cdp, page, meter, record, label, sessionIds) {
  const mark = await probeMark(page)
  await startFrameSampler(page)
  const before = await mainThreadMetrics(cdp)
  meter.begin()
  const sends = await Promise.all(sessionIds.map((sessionId) => timedCall(record, 'session', 'send', { sessionId, text: POOL_STREAM })))
  const runIds = sends.map((s) => s.answer.runId)
  await waitFor(`${label}:${runIds.length} 轮都收场`, () => runIds.every((runId) => meter.sawRunEnd(runId)), 90_000, 50)
  await delay(600)
  const broadcast = meter.end()
  const after = await mainThreadMetrics(cdp)
  const frames = await stopFrameSampler(page)
  const loaf = await harvestLoaf(page, mark)
  const round = (n) => Math.round(n)
  return {
    label,
    runIds: Object.fromEntries(sessionIds.map((sessionId, i) => [sessionId, runIds[i]])),
    sessions: sessionIds.length,
    seconds: broadcast.seconds,
    taskMs: round(after.task - before.task),
    scriptMs: round(after.script - before.script),
    layoutMs: round(after.layout - before.layout),
    styleMs: round(after.style - before.style),
    rafFrames: frames.frames,
    maxGapMs: round(frames.maxGap),
    longFrames: loaf.longFrames.length,
    longestFrame: loaf.longestFrame,
    broadcastBytes: broadcast.bytes,
    broadcastFrames: broadcast.frames,
    broadcastTop: broadcast.top,
  }
}

/** 夹具在子进程里跑(它要 `tsx`)。答 `{ seeded, verified }`。 */
function seedFixture(store) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', FIXTURE, `--store=${store}`], {
    cwd: appRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error(`夹具没造出来(退出码 ${result.status}):\n${(result.stderr ?? '').slice(-3000)}`)
  return JSON.parse(result.stdout.trim().split('\n').pop())
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)}MB`

async function main() {
  const run = createGateRun()
  try {
    process.stdout.write(`\n[next-chat-layout] 渲染层档位:${LANE}${REPORT_ONLY ? ' · 只报不判' : ''}\n`)
    process.stdout.write('\n[1/8] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build'), renderer: PROD })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-layout-next-store-')
    const shellStore = await run.tempDir('next-layout-shell-store-')
    const userDataDir = await run.tempDir('next-layout-udd-')

    process.stdout.write('\n[2/8] 夹具:直接写新格式的账本、blob 与索引,写完契约 foldAll 自检\n')
    const fixtureAt = performance.now()
    const { seeded, verified } = seedFixture(nextStore)
    const { large, medium } = seeded
    readings.fixture = { seeded, verified, ms: Math.round(performance.now() - fixtureAt) }
    process.stdout.write(
      `  大会话 ${large.sessionId}:${mb(large.bytes)} / ${large.records} 条记录 / ${large.messages} 条消息 / ${large.toolCalls} 次工具调用`
      + `(行内结果每次 ${(large.resultBytes / 1024).toFixed(1)}KB,共 ${mb(large.inlineResultBytes)};配方 ${mb(large.recipeBytes)})/ ${large.blobs} 个 blob(${mb(large.blobBytes)})\n`
      + `  中会话 ${medium.sessionId}:${mb(medium.bytes)} / ${medium.messages} 条消息 / ${medium.toolCalls} 次工具调用\n`
      + `  小会话 ${seeded.fillers.sessions} 条(项目 ${seeded.fillers.projects}、线程 ${seeded.fillers.threads});合计 ${seeded.sessions} 条会话、${seeded.cards} 张卡;索引 ${(seeded.indexBytes / 1024).toFixed(0)}KB\n`
      + `  离线读数(大会话):读 ${verified.large.readMs}ms · 解析 ${verified.large.parseMs}ms · 契约 foldAll ${verified.large.foldMs}ms · 折账序列化 ${verified.large.stringifyMs}ms(${mb(verified.large.getJsonBytes)})\n`,
    )
    check(large.bytes >= FIXTURE_FLOOR.bytes, `大会话账本 ${mb(large.bytes)} ≥ ${mb(FIXTURE_FLOOR.bytes)}`)
    check(large.messages === FIXTURE_FLOOR.messages && large.toolCalls === FIXTURE_FLOOR.toolCalls, `大会话 ${large.messages} 条消息 / ${large.toolCalls} 次工具调用`)
    check(seeded.cards >= FIXTURE_FLOOR.cards, `列表规模 ${seeded.cards} 张卡 ≥ ${FIXTURE_FLOOR.cards}(笔 5 用)`)

    process.stdout.write('\n[3/8] ⑥ 后端第一次打开大会话(独立起一台新后端,系统 node;量完停掉)\n')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })
    const probe = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const firstPage = await timedCall(probe.record, 'session', 'list', { limit: 200 })
    let cards = firstPage.answer.items.length
    let cursor = firstPage.answer.nextCursor
    while (cursor) {
      const page = await timedCall(probe.record, 'session', 'list', { limit: 200, cursor })
      cards += page.answer.items.length
      cursor = page.answer.nextCursor
    }
    check(cards === seeded.cards, `后端 session.list 翻页数到 ${cards} 张卡,与夹具声称的 ${seeded.cards} 一致`)
    check(firstPage.answer.items.slice(0, 2).map((c) => c.id).join(',') === `${medium.sessionId},${large.sessionId}`, '列表第一页最上面是中、大两条')
    const coldGet = await timedCall(probe.record, 'session', 'get', { sessionId: large.sessionId })
    const warmGet = await timedCall(probe.record, 'session', 'get', { sessionId: large.sessionId })
    const ledgerTail = await timedCall(probe.record, 'session', 'ledger', { sessionId: large.sessionId, after: large.lastSeq - 5 })
    check(coldGet.answer.messages.length === large.messages && coldGet.answer.lastSeq === large.lastSeq, `后端 session.get 折出 ${coldGet.answer.messages.length} 条消息、lastSeq ${coldGet.answer.lastSeq}`)
    readings.backendOpen = {
      runtime: 'node',
      listFirstPage: { ms: firstPage.totalMs, bytes: firstPage.bytes },
      coldGet: { headersMs: coldGet.headersMs, totalMs: coldGet.totalMs, bytes: coldGet.bytes },
      warmGet: { headersMs: warmGet.headersMs, totalMs: warmGet.totalMs, bytes: warmGet.bytes },
      openMs: coldGet.headersMs - warmGet.headersMs,
      ledgerTail: { ms: ledgerTail.totalMs, records: ledgerTail.answer.records.length },
    }
    process.stdout.write(
      `  session.list 第一页 ${firstPage.totalMs}ms / ${(firstPage.bytes / 1024).toFixed(0)}KB\n`
      + `  session.get 冷:到响应头 ${coldGet.headersMs}ms、收齐 ${coldGet.totalMs}ms / ${mb(coldGet.bytes)};热:到响应头 ${warmGet.headersMs}ms、收齐 ${warmGet.totalMs}ms\n`
      + `  ⇒ 打开那一步(整本读两遍 + 折)≈ ${readings.backendOpen.openMs}ms;session.ledger({after: lastSeq-5}) ${ledgerTail.totalMs}ms(${ledgerTail.answer.records.length} 条,今天每次整本读)\n`,
    )
    await probe.stop()

    let devServerUrl
    if (!PROD) {
      process.stdout.write(`\n[4/8] dev 档:起 vite dev server(端口 ${DEV_PORT},不是 5175;缓存目录在构建目录下)\n`)
      ;({ url: devServerUrl } = await run.startViteDev({ port: DEV_PORT, cacheDir: path.join(buildDir, 'vite-cache') }))
      process.stdout.write(`  ${devServerUrl}\n`)
    } else {
      process.stdout.write('\n[4/8] prod 档:吃门自己构建目录里那份 dist,不起 vite\n')
    }

    process.stdout.write('\n[5/8] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)\n')
    const launchedAt = Date.now()
    const { page, cdp } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env: nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir, devServerUrl }), userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    const connected = await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 90_000)
    check(connected.backend === 'next' && connected.rpcOk === true, `连上的是新后端(${connected.baseUrl})`)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await cdp.send('Performance.enable')
    await installProbe(page)
    const meter = new BroadcastMeter()
    await meter.start(record)
    await waitFor('Dock 就位', () => page.evaluate(() => Boolean(document.querySelector('[data-testid^="dock-tile-"]'))), 30_000)
    if (!(await rowsShown(page, [large.sessionId, medium.sessionId]))) await ensureOverview(page, `session-row-${large.sessionId}`)
    await waitFor('大、中两条会话的行都画出来', () => rowsShown(page, [large.sessionId, medium.sessionId]), 30_000)
    readings.firstScreenMs = Date.now() - launchedAt
    process.stdout.write(`  拉起窗 → 两行上屏 ${readings.firstScreenMs}ms\n`)

    process.stdout.write('\n[6/8] ①②③④ 切会话往返:cold-大 → cold-中 → 大#2(池命中) → 中#2 → 大#3\n')
    const plan = [
      ['cold-大', large],
      ['cold-中', medium],
      ['大#2', large],
      ['中#2', medium],
      ['大#3', large],
    ]
    const switches = []
    for (const [label, fixture] of plan) {
      const got = await measureSwitch(cdp, page, { label, sessionId: fixture.sessionId, lastMessageId: fixture.lastMessageId })
      switches.push(got)
      process.stdout.write(`  ${label}:首帧 ${got.firstPaintMs ?? '—'}ms · 上屏 ${got.contentMs}ms · 最长帧 ${got.longestFrame}ms(≥50ms ${got.longFrames} 个)\n`)
      for (const call of got.net.filter((c) => c.label.startsWith('session/'))) {
        process.stdout.write(`      · ${call.label} 发出 +${call.atMs}ms → 响应头 ${call.headersMs ?? '—'}ms → 解析完 ${call.bodyMs ?? '—'}ms(于 +${call.doneAtMs ?? '—'}ms)/ ${call.bytes >= 0 ? mb(call.bytes) : '—'}\n`)
      }
      if (got.topScripts.length > 0 && got.longestFrame >= 50) {
        process.stdout.write(`      · 最长帧的脚本:${got.topScripts.map((s) => `${s.fn || s.invoker}@${s.src} ${s.dur}ms(强排 ${s.forced})`).join(' | ')}\n`)
      }
    }
    readings.switches = switches
    readings.dom = await page.evaluate(() => {
      const live = document.querySelector('[data-pane-on] [data-testid="chat-stream"]')
      return {
        domNodes: document.querySelectorAll('*').length,
        messages: live?.querySelectorAll('[data-message-id]').length ?? 0,
        parkedStreams: document.querySelectorAll('[data-pane-kept] [data-testid="chat-stream"]').length,
      }
    })
    try {
      await cdp.send('HeapProfiler.enable').catch(() => undefined)
      await cdp.send('HeapProfiler.collectGarbage')
      await delay(500)
      const usage = await cdp.send('Runtime.getHeapUsage')
      readings.heap = { usedMB: Math.round((usage.usedSize / 1024 / 1024) * 10) / 10, totalMB: Math.round((usage.totalSize / 1024 / 1024) * 10) / 10 }
    } catch (error) {
      readings.heap = { error: String(error?.message ?? error) }
    }
    process.stdout.write(`  现场:${readings.dom.domNodes} 个节点 / 在屏 ${readings.dom.messages} 行 / 停靠着 ${readings.dom.parkedStreams} 片聊天区;JS 堆(GC 后)${readings.heap.usedMB ?? '—'}MB\n`)

    const byLabel = (name) => switches.find((s) => s.label === name)
    const worstFirstPaint = Math.max(...switches.map((s) => s.firstPaintMs ?? Number.POSITIVE_INFINITY))
    judge('firstPaintMs', worstFirstPaint, `① 点下去第一帧列表高亮就换了:五次里最慢 ${Number.isFinite(worstFirstPaint) ? `${worstFirstPaint}ms` : '(有一次压根没换)'}`)
    judge('poolHitMs', byLabel('大#2').contentMs, `② 池命中(大#2)内容上屏 ${byLabel('大#2').contentMs}ms`)
    judge('coldLoadMs', byLabel('cold-大').contentMs, `③ 冷载(cold-大)首屏上屏 ${byLabel('cold-大').contentMs}ms`)
    const worstWarm = Math.max(byLabel('中#2').contentMs, byLabel('大#3').contentMs)
    judge('warmSwitchMs', worstWarm, `④ 来回切(中#2 / 大#3)最慢一跳 ${worstWarm}ms`)
    const coldGetInShell = byLabel('cold-大').net.find((c) => c.label === 'session/get')
    readings.backendOpen.shellColdGet = coldGetInShell ?? null

    process.stdout.write(`\n[7/8] ⑦ 停靠池开销:池里停满 ${POOL_SIZE} 台,往它们里同时发 \`${POOL_STREAM}\`,对照往 ${POOL_SIZE} 条没开过的会话里发同样的量\n`)
    const listed = (await timedCall(record, 'session', 'list', { limit: 200 })).answer.items
    const chatFillers = listed.filter((card) => card.kind === 'chat' && card.id !== large.sessionId && card.id !== medium.sessionId).map((card) => card.id)
    const domRows = await page.evaluate((ids) => ids.filter((id) => document.querySelector(`[data-testid="session-row-${id}"]`)), chatFillers)
    const opened = domRows.slice(0, POOL_SIZE - 1)
    if (opened.length < POOL_SIZE - 1) throw new Error(`总览里只找到 ${opened.length} 条可点的小会话行,凑不满停靠池`)
    for (const id of opened) {
      await clickTestId(page, `session-row-${id}`)
      await waitFor(`小会话 ${id} 上屏`, async () => (await paneHas(page, `${id}-r0`)), 30_000)
    }
    const parked = [large.sessionId, medium.sessionId, ...opened.slice(0, POOL_SIZE - 2)]
    const untouched = chatFillers.filter((id) => !opened.includes(id)).slice(0, POOL_SIZE)
    readings.pool = { parked, current: opened.at(-1), untouched, parkedStreams: await page.evaluate(() => document.querySelectorAll('[data-pane-kept] [data-testid="chat-stream"]').length) }
    process.stdout.write(`  停着:${parked.join(' ')}(在屏的是 ${opened.at(-1)};DOM 里停靠着 ${readings.pool.parkedStreams} 片聊天区)\n`)
    await delay(1500)
    const baseline = await measurePoolWindow(cdp, page, meter, record, '对照:没开过的 8 条', untouched)
    await delay(1500)
    const parkedWindow = await measurePoolWindow(cdp, page, meter, record, '停靠池里的 8 条', parked)
    readings.pool.windows = [baseline, parkedWindow]
    for (const w of readings.pool.windows) {
      process.stdout.write(
        `  ${w.label}:${w.seconds}s · 主线程 Task ${w.taskMs}ms(Script ${w.scriptMs} / Layout ${w.layoutMs} / Style ${w.styleMs})`
        + ` · 帧 ${w.rafFrames} · 最大帧间隔 ${w.maxGapMs}ms · 长帧 ${w.longFrames} 个(最长 ${w.longestFrame}ms)`
        + ` · 广播 ${(w.broadcastBytes / 1024).toFixed(0)}KB / ${w.broadcastFrames} 帧\n`
        + `      广播大头:${w.broadcastTop.map((t) => `${t.kind} ${(t.bytes / 1024).toFixed(0)}KB/${t.frames}帧(单帧最大 ${(t.max / 1024).toFixed(1)}KB)`).join(' · ')}\n`,
      )
    }

    process.stdout.write(`\n[8/8] ⑤ 回到大会话(池命中),输入框发 \`!stream ${STREAM_CHARS} ${STREAM_PACE_MS}\`,量流式期间的长帧\n`)
    const back = await measureSwitch(cdp, page, { label: '大#4', sessionId: large.sessionId, lastMessageId: parkedWindow.runIds[large.sessionId] })
    readings.backToLarge = back
    process.stdout.write(`  大#4(从小会话切回,池命中):首帧 ${back.firstPaintMs ?? '—'}ms · 上屏 ${back.contentMs}ms\n`)
    await page.evaluate(() => {
      const el = document.querySelector('[data-pane-on] [data-testid="chat-stream"]')
      if (!el) return
      el.scrollTop = el.scrollHeight
      el.dispatchEvent(new Event('scroll'))
    })
    await delay(800)
    await waitFor('发送键是「发送」', async () => (await composerMode(page)) === 'send', 20_000)
    await typeIntoComposer(page, `!stream ${STREAM_CHARS} ${STREAM_PACE_MS}`)
    const streamMark = await probeMark(page)
    await startFrameSampler(page)
    meter.begin()
    await clickComposerSend(page)
    await waitFor('发送键翻成「停止」', async () => (await composerMode(page)) === 'stop', 20_000, 10)
    await waitFor('流式收尾:正文是那一串数字、发送键翻回「发送」', async () => {
      const tree = await readPaneMessages(page)
      const reply = tree.filter((m) => m.role === 'assistant').at(-1)
      return reply?.text.includes(STREAM_TEXT) && (await composerMode(page)) === 'send'
    }, 60_000, 20)
    const streamFrames = await stopFrameSampler(page)
    const streamBroadcast = meter.end()
    const streamLoaf = await harvestLoaf(page, streamMark)
    const streamId = streamFrames.samples.at(-1)?.id
    const grew = new Set(streamFrames.samples.filter((s) => s.id === streamId).map((s) => s.length))
    readings.stream = {
      frames: streamFrames.frames,
      distinctLengths: grew.size,
      maxGapMs: Math.round(streamFrames.maxGap),
      gapLongFrames: streamFrames.longFrames,
      loafLongFrames: streamLoaf.longFrames,
      longestLoaf: streamLoaf.longestFrame,
      topScripts: streamLoaf.topScripts,
      broadcastBytes: streamBroadcast.bytes,
      broadcastTop: streamBroadcast.top,
    }
    process.stdout.write(
      `  流式期间:${streamFrames.frames} 帧 · ${grew.size} 种长度 · 最大帧间隔 ${readings.stream.maxGapMs}ms`
      + ` · LoAF ≥50ms ${streamLoaf.longFrames.length} 个${streamLoaf.longFrames.length ? `(${streamLoaf.longFrames.join(', ')}ms)` : ''}`
      + ` · 帧间隔 ≥50ms ${streamFrames.longFrames} 个 · 广播 ${(streamBroadcast.bytes / 1024).toFixed(0)}KB\n`,
    )
    if (streamLoaf.longestFrame >= 50) {
      process.stdout.write(`      · 最长帧的脚本:${streamLoaf.topScripts.map((s) => `${s.fn || s.invoker}@${s.src} ${s.dur}ms(强排 ${s.forced})`).join(' | ')}\n`)
    }
    check(grew.size >= 8, `流式期间正文在长(${grew.size} 种中间长度)`)
    const worstStreamFrame = Math.max(streamLoaf.longestFrame, Math.round(streamFrames.maxGap))
    judge(
      'streamLongFrameMs',
      worstStreamFrame,
      `⑤ 大会话上流式一轮期间最长一帧 ${worstStreamFrame}ms(LoAF ≥50ms ${streamLoaf.longFrames.length} 个、帧间隔 ≥50ms ${streamFrames.longFrames} 个)`,
      (v) => v < BUDGET.streamLongFrameMs,
    )
    meter.stop()
    check(pageErrors.length === 0, `页面没有未捕获的异常${pageErrors.length ? `:${pageErrors.slice(0, 2).join(' | ')}` : ''}`)
  } finally {
    await run.closeAll()
    const leftovers = []
    if (!PROD && (await portConnects('127.0.0.1', DEV_PORT))) leftovers.push(`vite :${DEV_PORT}`)
    process.stdout.write(`\n[收尸] 窗、vite、两台后端、临时目录都收了${leftovers.length ? `;**残留**:${leftovers.join('、')}` : ';残留自查:干净'}\n`)
  }

  process.stdout.write(`\n${renderTable(readings)}\n`)
  if (JSON_OUT) process.stdout.write(`${JSON.stringify({ readings, failures, pending }, null, 2)}\n`)
  if (pending.length > 0) {
    process.stdout.write(`\n[gate:next-chat-layout · ${LANE}] 过渡格 ${pending.length} 个(只报不判):\n`)
    for (const row of pending) process.stdout.write(`  · ${row.key}:这一趟 ${row.value}ms,目标 ${BUDGET[row.key]}ms;记账读数 ${row.reading};退场 ${row.exit}\n`)
  }
  if (REPORT_ONLY) {
    process.stdout.write(`\n[gate:next-chat-layout · ${LANE}] 只报不判 —— ${failures.length} 条不达标(出基线用)\n`)
    return
  }
  if (failures.length > 0) {
    process.stdout.write(`\n[gate:next-chat-layout · ${LANE}] 红 —— ${failures.length} 条不达标:\n`)
    for (const line of failures) process.stdout.write(`  · ${line}\n`)
    process.exit(1)
  }
  process.stdout.write(`\n[gate:next-chat-layout · ${LANE}] 绿 —— ${results.length} 条硬判全过,过渡格 ${pending.length} 个只报\n`)
}

/** 一屏能抄进方案里的读数表。 */
function renderTable(r) {
  const s = (name) => r.switches?.find((x) => x.label === name)
  const fx = r.fixture?.seeded
  const off = r.fixture?.verified?.large
  const open = r.backendOpen
  const shellGet = open?.shellColdGet
  const pool = r.pool?.windows ?? []
  const rows = [
    ['渲染层', r.lane],
    ['夹具 大会话', fx ? `${mb(fx.large.bytes)} / ${fx.large.messages} 条 / ${fx.large.toolCalls} 次工具 / ${fx.large.blobs} blob;卡 ${fx.cards} 张` : '—'],
    ['① 首帧可见变化', r.switches ? `${r.switches.map((x) => x.firstPaintMs ?? '—').join(' / ')} ms(五次)` : '—'],
    ['② 池命中上屏', s('大#2') ? `${s('大#2').contentMs} ms(切回大#4:${r.backToLarge?.contentMs ?? '—'} ms)` : '—'],
    ['③ 冷载上屏', s('cold-大') ? `${s('cold-大').contentMs} ms(cold-中 ${s('cold-中')?.contentMs ?? '—'} ms)` : '—'],
    ['④ 来回切', s('中#2') ? `${s('中#2').contentMs} / ${s('大#3')?.contentMs} ms` : '—'],
    ['⑤ 流式长帧', r.stream ? `最长 ${Math.max(r.stream.longestLoaf, r.stream.maxGapMs)} ms;LoAF ≥50 ${r.stream.loafLongFrames.length} 个` : '—'],
    ['⑥ 后端首开(node)', open ? `冷 ${open.coldGet.headersMs}/${open.coldGet.totalMs} ms · 热 ${open.warmGet.headersMs}/${open.warmGet.totalMs} ms(响应头/收齐)· 打开 ≈ ${open.openMs} ms · 应答 ${mb(open.coldGet.bytes)}` : '—'],
    ['⑥ 冷载里的 get', shellGet ? `响应头 ${shellGet.headersMs} ms · 解析完 ${shellGet.bodyMs} ms(于 +${shellGet.doneAtMs} ms)· ${shellGet.bytes >= 0 ? mb(shellGet.bytes) : '—'}` : '—'],
    ['⑥ 离线四段', off ? `读 ${off.readMs} · 解析 ${off.parseMs} · 折 ${off.foldMs} · 序列化 ${off.stringifyMs} ms` : '—'],
    ['⑥ ledger(after)', open ? `${open.ledgerTail.ms} ms(取 ${open.ledgerTail.records} 条)` : '—'],
    ['⑦ 池 对照/停靠', pool.length === 2 ? `Task ${pool[0].taskMs} / ${pool[1].taskMs} ms · 长帧 ${pool[0].longFrames} / ${pool[1].longFrames} · 最长 ${pool[0].longestFrame} / ${pool[1].longestFrame} ms · 广播 ${(pool[0].broadcastBytes / 1024).toFixed(0)} / ${(pool[1].broadcastBytes / 1024).toFixed(0)} KB` : '—'],
    ['⑧ DOM / 堆', r.dom ? `${r.dom.domNodes} 节点 · 在屏 ${r.dom.messages} 行 · 停靠 ${r.dom.parkedStreams} 片 · 堆 ${r.heap?.usedMB ?? '—'} MB` : '—'],
    ['起窗到两行', r.firstScreenMs ? `${r.firstScreenMs} ms` : '—'],
  ]
  const width = Math.max(...rows.map(([k]) => k.length))
  return rows.map(([k, v]) => `  ${k.padEnd(width)}  ${v}`).join('\n')
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-chat-layout] FAILED:${error?.stack ?? error}\n`)
  process.exit(1)
})
