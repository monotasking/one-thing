#!/usr/bin/env node
/**
 * `gate:next-chat-layout` —— **新后端档的交互预算门**(S4-b 笔 3,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md`
 * §6 笔 3 与 §8「风险」;旧档的同类门是 `gate-chat-layout.mjs`,体例照它)。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端,在**真店规模的新账本**上量壳 `CLAUDE.md` 第 5 轴的五个数:
 *   ① 点会话行之后**第一帧**有可见变化(列表高亮换行)        ≤ 16ms
 *   ② 停靠池命中,那条会话的最后一条消息进视口               ≤ 100ms
 *   ③ 冷载,首屏上屏                                          ≤ 300ms
 *   ④ 来回切(两边都在池里,中 / 大交替 10 跳,判 p50)       ≤ 50ms
 *   ⑤ 大会话上流式一轮(假服务商 `!stream <字数> <毫秒>`)期间  零个 ≥ 50ms 的长帧
 *
 * ── 口径(10-24 改,起因见 `scripts/lib/gate-frame-environment.mjs` 文件头那次 A/B)──────────────
 *  · **t0 是捕获相位的 `click`**,不是 `mousedown`:会话行在 `onClick` 里换会话(`onPointerDown` 只布拖拽),而门的
 *    `cdpClickTestId` 要等 `mousePressed` 回来才发 `mouseReleased` —— 两者之间那段是门自己的 CDP 往返(30Hz 屏上
 *    实测约 19ms),壳 `CLAUDE.md`「门的读数不许把门自己的时间算进产品」那条判例。①②③④ 共用这一个 t0;那段往返
 *    照样记下(`pressToClickMs`),读数里看得见扣掉了多少。
 *  · ④ 从「两跳取最大硬判」改成**来回切 10 跳判 p50**,另报 p90 与最大:每趟只起一次窗,两跳里的最大值吃的是
 *    「这一跳刚好等满一个刷新点」的运气,抖得比产品的差别还大;
 *  · ⑤ **主判真掉帧**:rAF 帧间隔(人看到的就是这个)。LoAF 那一格**按当趟帧间隔归一**:一个长帧结束在渲染那一步,
 *    而渲染只能从下一个刷新点开始,所以 LoAF 的时长比主线程真干的活最多多出一个帧间隔(30Hz 屏上 20ms 的活也能
 *    量成 51–66ms 的 LoAF,帧间隔却从没超过 35ms)。扣掉一个帧间隔之后仍 ≥ 50ms 才算一个长帧:不会把刷新点的量化
 *    判成产品的红,漏掉的那一截(不到一个帧间隔)由帧间隔那一判兜着。两者取大判;LoAF 原数照报。等流式收尾的轮询
 *    只读最后一条回答与发送键(从前每 20ms 把整片 400 条的正文读一遍,那是门自己在主线程上的钱);
 *  · **帧环境**:每趟先闲着量 1s rAF 帧间隔,连同窗落在哪块屏、几 Hz 一起写进读数;中位数 > 20ms 判「环境不合格」,
 *    毫秒格一格都不判,退出码 3(红是 1)。窗摆在哪由 `electron/gate-offscreen.ts` 管(挑 ≥ 60Hz 的屏)。
 * 外加三笔**只报不判**的读数(第 5 轴没给它们立数,笔 11 拿它们挑治法):
 *   ⑥ 后端**第一次打开**这条大会话:独立起一台新后端(系统 node 跑门自己打的 `backend-next.cjs`),笔 11 起量的是冷载
 *     真打的那一发 `session.page`(最新那一页,limit 与桌面同一个数):冷一次、热一次(热的那次会话已经开着,差值就是
 *     打开那一步的钱 —— 后端第一次打开要整本读一遍并折),外加整份 `session.get`(热)作对照;桌面里那一次冷载的
 *     `session.page` 再拆成「到响应头」(后端打开 + 切页 + 序列化,Electron 当 node 跑)与「到 JSON 解析完」(传输 +
 *     渲染层解析),并断言冷载那一下渲染层一发 `session.get` 都没打;夹具自检顺带量出的「读 / 解析 / 折 / 序列化」四段
 *     离线读数一并列出;
 *   ⑦ **停靠池开销**:新流是全局广播,停着的机器照收照折。池里停满 8 台(大、中两条 + 6 条小会话),往这 8 条里同时发
 *     `!stream`,对照往 8 条**没开过**的会话里发同样的量 —— 两段窗口里渲染进程的主线程时间(CDP `Performance.getMetrics`
 *     的 Task / Script / Layout / Style 增量)、长帧与最长帧,以及门自己在流上数到的广播字节(按记录类型分);
 *   ⑧ 冷载那一次的 DOM 规模与 GC 之后的 JS 堆。
 * 末尾追加一段 ⑨ **新会话列表**(S4-b 笔 5):同一份夹具的 600 多张卡上切模式当帧、两种列表滚动当帧(各判一格,
 * 达不到的进 `LIST_TRANSITIONAL`)、首屏列表上屏(只报),判词在文件末尾那一段的头上。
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
 * 退出码:0 绿 / 1 红 / 3 环境不合格(毫秒格没判,原因打在末尾)。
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
  rowsShown,
  startFrameSampler,
  stopFrameSampler,
  typeIntoComposer,
  waitFor,
} from './lib/next-desktop-harness.mjs'
import { describeFrameEnvironment, ENVIRONMENT_UNQUALIFIED_EXIT, readFrameEnvironment } from './lib/gate-frame-environment.mjs'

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
/** ④ 来回切几跳(中 / 大交替,两边都在池里)。 */
const WARM_HOPS = 10
/** ⑥ 量 `session.page` 用的 limit:与桌面冷载那一发同一个数(`src/data/next/chat-machine-next.ts` 的 `NEXT_PAGE_LIMIT`)。 */
const SHELL_PAGE_LIMIT = 24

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
 *
 * **10-24 晚重出了一遍读数**(口径改了,见文件头「口径」):从前那几趟的窗被 macOS 挪到了一块 30Hz 的外接屏上,
 * t0 又含门自己约 19ms 的 CDP 往返,④ 是两跳取最大、⑤ 拿 LoAF 原数判。下面的读数都是新口径、窗在 120Hz 主屏
 * (帧间隔中位 8.3ms)上的三趟。产品一个字没动,所以这不是「治好了」,是从前量多了。
 */
const TRANSITIONAL = {
  /*
   * dev 档,10-24 新口径三趟:②(池命中)三趟 76 / 87 / 75ms 都达标 —— 从前那一行(103 / 132 / 117ms)多出来的是
   * 门的往返与 30Hz 屏的刷新点,照体例**删掉那一行,dev 的 ② 从此硬判**。另外四格仍不达标,大头两处 ——
   *  · 冷载:后端打开 24.8MB 的折账(到响应头 469–511ms,其中「整本读两遍 + 解析两遍 + 折」≈ 430–480ms,契约
   *    foldAll 本身只要 5ms)+ 渲染层一次画 400 条(最长帧 `Response.json.then` 1.2s);
   *  · 切换与流式:点击那一次同步提交(每跳最长帧 70–140ms,与上屏同一帧)、流式每帧整棵重摆
   *    (`FrameRequestCallback@chat-machine-next.ts`)—— dev 的 React 比 prod 贵三四倍,prod 上这三格达标。
   *
   * **10-25 笔 11**:冷载改走 `session.page`(24 条),渲染层不再画 400 条、后端不再序列化 25MB —— ③ 两档都掉了一半多
   * (dev 1.8s → 610–657ms、prod ~1s → 382–510ms),剩下的大头是后端**首开**整本读账本(响应头 230–280ms),治法在后端
   * (折账检查点,backlog B36),壳这一侧剩 130–170ms(prod)。dev 的 ①②④ 两趟差得多:负载高的那一趟(load 12–17)
   * ② 168ms 红、① 168、④ p50 146,第二趟 ② 97、① 121、④ p50 85 —— 池命中那一下没有取数,剖面(dev,池命中那一下的头
   * 400ms)里排在最前的应用代码是会话侧栏(`SessionSidebar` 的 `DirGroupView` / `rowViewOf` 与它的图标,列表道 10-25 在改),
   * 不是聊天区与数据层;②(dev)这一格贴着 100ms 的线,照旧硬判。
   */
  dev: {
    firstPaintMs: { reading: '168 / 121ms(笔 11 两趟,前五次里最慢;笔 3 三趟 108 / 111 / 112ms —— 涨的那一截见上面那段:剖面里排在最前的是会话侧栏的重渲)', exit: '点击当帧只换高亮与外壳、内容切换推迟一帧(workbench `PaneLeaf` 换层那一处;两种后端共用,另开一单)' },
    coldLoadMs: { reading: '610 / 657ms(笔 11 两趟:冷载走 session.page 24 条,后端打开到响应头 232 / 235ms、+369 / +359ms 解析完,之后画 24 条;笔 3 是 1832 / 1761 / 1833ms)', exit: '后端首开不再整本读(折账检查点,backlog B36)之后看渲染层那一截:24 条的 markdown 与提交在 dev 上约 240ms,不够就首屏只画一屏、其余空闲补' },
    warmSwitchMs: { reading: 'p50 146 / 85ms(笔 11 两趟,p90 163 / 88、最大 164 / 121;笔 3 p50 90 / 89 / 90ms —— 池命中那一下没有取数,第一趟涨的同 ①)', exit: '同 ①' },
    streamLongFrameMs: { reading: '117 / 109ms(笔 11 两趟,帧间隔最大;LoAF 扣一个帧间隔后最长 115 / 111ms、≥50ms 4 / 3 个;笔 3 99 / 123 / 123ms)', exit: '流式那一帧只重摆在长的那一条(dev 上 prod 已达标)' },
  },
  /*
   * prod 档,10-24 新口径三趟:②④⑤ 达标、硬判(② 26 / 23 / 21 · ④ p50 21 / 20 / 20、p90 ≤ 25 · ⑤ 帧间隔最大
   * 18 / 17 / 17ms、LoAF 一个都没有);①③ 不达标。旧档同一格 ① 今天也挂着过渡值 40ms。
   */
  prod: {
    firstPaintMs: { reading: '28 / 27 / 34ms(笔 11 三趟,前五次里最慢;笔 3 三趟 26 / 23 / 25ms)。点击那一帧里是一次同步提交:React 约 17ms(高亮、换层、新聊天区挂载与它量高度的布局 effect)加上排版', exit: '点击当帧只换高亮与外壳、内容切换推迟一帧(workbench `PaneLeaf` 换层那一处;两种后端共用,另开一单)' },
    coldLoadMs: { reading: '510 / 382 / 449ms(笔 11 三趟,冷载走 session.page 24 条 / 1.3MB:后端打开到响应头 269 / 242 / 271ms —— 首开整本读 50MB 账本,热的那一发只要 6ms;渲染层解析完到最后一条进视口约 130–170ms,其中 24 条的 markdown 约 70ms、React 提交约 60ms,再一帧排版;笔 3 是 952 / 1044 / 1004ms)', exit: '后端首开不再整本读(折账检查点,backlog B36);之后渲染层那 ~150ms 在 300ms 里放得下,删行硬判' },
  },
}

const results = []
const failures = []
const pending = []
/** 帧环境不合格时没判的毫秒格(`readings.environment` 是读数)。 */
const unjudged = []
const readings = { lane: LANE, budget: BUDGET }

function check(ok, label) {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}\n`)
  if (!ok) failures.push(label)
}

/** 第 5 轴一格:环境不合格就不判;有过渡行就只报(并列出读数、目标、退场判据);都不是才硬判。 */
function judge(key, value, label, within = (v) => v <= BUDGET[key]) {
  const transitional = TRANSITIONAL[LANE][key]
  const ok = value !== null && Number.isFinite(value) && within(value)
  if (readings.environment && !readings.environment.qualified) {
    unjudged.push({ key, value })
    process.stdout.write(`  ○ ${label}【帧环境不合格,不判;目标 ${BUDGET[key]}】\n`)
    return
  }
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
 * 与旧档同一套(时刻的产地是页内 `performance.now()`),只是 t0 取捕获相位的 `click`(理由见文件头「口径」;
 * `mousedown` 那一刻也记,两者之差是门自己的 CDP 往返),外加两样:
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
      const run = { wantMessageId, baseline: highlight(), downAt: null, t0: null, firstPaintMs: null, contentMs: null, done: false }
      P.run = run
      window.addEventListener('mousedown', () => { run.downAt = performance.now() }, { capture: true, once: true })
      const onClick = () => {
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
      window.addEventListener('click', onClick, { capture: true, once: true })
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

/** CDP 真点一下(按下 / 抬起两发,抬起之后才有 `click`;不动真光标)。 */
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

/**
 * 一次「点会话行 → 它上屏」:布岗 → CDP 点 → 等两个时刻齐了 → 等停稳 `settleMs` → 收长帧与这一下发过的调用。
 * ④ 那 10 跳停稳等得短一些(长帧照收,只是尾巴少收一截)。
 */
async function measureSwitch(cdp, page, { label, sessionId, lastMessageId, settleMs = 2500 }) {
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
  await delay(settleMs)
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
    pressToClickMs: run.downAt === null ? null : Math.round(run.t0 - run.downAt),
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

/** p50(偶数个取中间两个的均值)/ p90(最近秩)/ 最大。 */
function spread(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const p50 = n % 2 ? sorted[(n - 1) / 2] : Math.round((sorted[n / 2 - 1] + sorted[n / 2]) / 2)
  return { p50, p90: sorted[Math.ceil(n * 0.9) - 1], max: sorted[n - 1] }
}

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
    // 笔 11 起冷载打的是 `session.page`(最新那一页,与桌面里那一发同一个 limit):第一发打开这条会话(冷),第二发热;
    // 整份 `session.get` 照量一发(热)作对照 —— 那是冷载从前付的钱。
    const coldPage = await timedCall(probe.record, 'session', 'page', { sessionId: large.sessionId, limit: SHELL_PAGE_LIMIT })
    const warmPage = await timedCall(probe.record, 'session', 'page', { sessionId: large.sessionId, limit: SHELL_PAGE_LIMIT })
    const warmGet = await timedCall(probe.record, 'session', 'get', { sessionId: large.sessionId })
    const ledgerTail = await timedCall(probe.record, 'session', 'ledger', { sessionId: large.sessionId, after: large.lastSeq - 5 })
    check(warmGet.answer.messages.length === large.messages && warmGet.answer.lastSeq === large.lastSeq, `后端 session.get 折出 ${warmGet.answer.messages.length} 条消息、lastSeq ${warmGet.answer.lastSeq}`)
    check(
      coldPage.answer.hasMoreBefore === true && coldPage.answer.fold.lastSeq === large.lastSeq && coldPage.answer.fold.messages.length >= SHELL_PAGE_LIMIT,
      `后端 session.page 答最新那一页:${coldPage.answer.fold.messages.length} 条消息、之前还有 ${coldPage.answer.messagesBefore} 条、lastSeq ${coldPage.answer.fold.lastSeq}`,
    )
    readings.backendOpen = {
      runtime: 'node',
      listFirstPage: { ms: firstPage.totalMs, bytes: firstPage.bytes },
      coldPage: { headersMs: coldPage.headersMs, totalMs: coldPage.totalMs, bytes: coldPage.bytes, messages: coldPage.answer.fold.messages.length },
      warmPage: { headersMs: warmPage.headersMs, totalMs: warmPage.totalMs, bytes: warmPage.bytes },
      warmGet: { headersMs: warmGet.headersMs, totalMs: warmGet.totalMs, bytes: warmGet.bytes },
      openMs: coldPage.headersMs - warmPage.headersMs,
      ledgerTail: { ms: ledgerTail.totalMs, records: ledgerTail.answer.records.length },
    }
    process.stdout.write(
      `  session.list 第一页 ${firstPage.totalMs}ms / ${(firstPage.bytes / 1024).toFixed(0)}KB\n`
      + `  session.page(limit ${SHELL_PAGE_LIMIT})冷:到响应头 ${coldPage.headersMs}ms、收齐 ${coldPage.totalMs}ms / ${mb(coldPage.bytes)}(${coldPage.answer.fold.messages.length} 条);热:到响应头 ${warmPage.headersMs}ms、收齐 ${warmPage.totalMs}ms\n`
      + `  ⇒ 打开那一步 ≈ ${readings.backendOpen.openMs}ms;对照整份 session.get(热)到响应头 ${warmGet.headersMs}ms、收齐 ${warmGet.totalMs}ms / ${mb(warmGet.bytes)};`
      + `session.ledger({after: lastSeq-5}) ${ledgerTail.totalMs}ms(${ledgerTail.answer.records.length} 条,从内存答)\n`,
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
    const { app, page, cdp } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env: nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir, devServerUrl }), userDataDir })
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
    // ⑨ 的首屏读数现在就取(产品的 performance mark 只留 30 秒,`services/perf-records.ts`;判词在文件末尾那一段)。
    readings.listMarks = await readListMarks(page)
    await delay(500)
    readings.environment = await readFrameEnvironment(app, page)
    process.stdout.write(`  帧环境:${describeFrameEnvironment(readings.environment)}\n`)

    process.stdout.write(`\n[6/8] ①②③④ 切会话往返:cold-大 → cold-中 → 大#2(池命中) → 中 / 大交替 ${WARM_HOPS} 跳(两边都在池里)\n`)
    const plan = [
      ['cold-大', large, 2500],
      ['cold-中', medium, 2500],
      ['大#2', large, 2500],
      ...Array.from({ length: WARM_HOPS }, (_, i) => (i % 2 === 0 ? [`中#${i / 2 + 2}`, medium, 1200] : [`大#${(i + 1) / 2 + 2}`, large, 1200])),
    ]
    const switches = []
    for (const [label, fixture, settleMs] of plan) {
      const got = await measureSwitch(cdp, page, { label, sessionId: fixture.sessionId, lastMessageId: fixture.lastMessageId, settleMs })
      switches.push(got)
      process.stdout.write(`  ${label}:首帧 ${got.firstPaintMs ?? '—'}ms · 上屏 ${got.contentMs}ms · 最长帧 ${got.longestFrame}ms(≥50ms ${got.longFrames} 个)· 按下到 click ${got.pressToClickMs ?? '—'}ms(门的往返,不计)\n`)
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
    // ① 仍取前五次(cold-大 / cold-中 / 大#2 / 中#2 / 大#3,与改口径之前同一组),读数才接得上过渡格的记账。
    const worstFirstPaint = Math.max(...switches.slice(0, 5).map((s) => s.firstPaintMs ?? Number.POSITIVE_INFINITY))
    judge('firstPaintMs', worstFirstPaint, `① 点下去第一帧列表高亮就换了:前五次里最慢 ${Number.isFinite(worstFirstPaint) ? `${worstFirstPaint}ms` : '(有一次压根没换)'}`)
    judge('poolHitMs', byLabel('大#2').contentMs, `② 池命中(大#2)内容上屏 ${byLabel('大#2').contentMs}ms`)
    judge('coldLoadMs', byLabel('cold-大').contentMs, `③ 冷载(cold-大)首屏上屏 ${byLabel('cold-大').contentMs}ms`)
    const hops = switches.slice(3).map((s) => s.contentMs)
    readings.warmSwitch = { hops, ...spread(hops) }
    judge('warmSwitchMs', readings.warmSwitch.p50, `④ 来回切 ${hops.length} 跳上屏 p50 ${readings.warmSwitch.p50}ms(p90 ${readings.warmSwitch.p90} / 最大 ${readings.warmSwitch.max}ms)`)
    const coldPageInShell = byLabel('cold-大').net.find((c) => c.label === 'session/page')
    readings.backendOpen.shellColdPage = coldPageInShell ?? null
    // 冷载不许再整份读(笔 11):桌面那一下打的 `session/get` 一发都不该有。
    check(!byLabel('cold-大').net.some((c) => c.label === 'session/get'), `冷载走 session.page(这一下的调用:${byLabel('cold-大').net.filter((c) => c.label.startsWith('session/')).map((c) => c.label).join(' / ')})`)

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
    const back = await measureSwitch(cdp, page, { label: '切回大', sessionId: large.sessionId, lastMessageId: parkedWindow.runIds[large.sessionId] })
    readings.backToLarge = back
    process.stdout.write(`  切回大(从小会话切回,池命中):首帧 ${back.firstPaintMs ?? '—'}ms · 上屏 ${back.contentMs}ms\n`)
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
    // 只读最后一条回答与发送键:轮询每 20ms 一次,读整片 400 条的正文会把门自己的钱记进 ⑤。
    await waitFor('流式收尾:正文是那一串数字、发送键翻回「发送」', () => page.evaluate((text) => {
      const replies = document.querySelectorAll('[data-pane-on] [data-message-id][data-role="assistant"]')
      const button = document.querySelector('[data-pane-on] [data-testid="composer-send"]') ?? document.querySelector('[data-testid="composer-send"]')
      return Boolean(replies[replies.length - 1]?.textContent?.includes(text)) && button?.getAttribute('data-mode') === 'send'
    }, STREAM_TEXT), 60_000, 20)
    const streamFrames = await stopFrameSampler(page)
    const streamBroadcast = meter.end()
    const streamLoaf = await harvestLoaf(page, streamMark)
    const streamId = streamFrames.samples.at(-1)?.id
    const grew = new Set(streamFrames.samples.filter((s) => s.id === streamId).map((s) => s.length))
    // LoAF 按当趟帧间隔归一:扣掉一个帧间隔(渲染等刷新点的那一截),理由见文件头「口径」。
    const frameMs = readings.environment.raf.medianMs
    const loafNet = streamLoaf.longFrames.map((dur) => Math.round(dur - frameMs)).filter((net) => net >= BUDGET.streamLongFrameMs)
    const longestLoafNet = Math.max(0, Math.round(streamLoaf.longestFrame - frameMs))
    readings.stream = {
      frames: streamFrames.frames,
      distinctLengths: grew.size,
      maxGapMs: Math.round(streamFrames.maxGap),
      gapLongFrames: streamFrames.longFrames,
      loafLongFrames: streamLoaf.longFrames,
      longestLoaf: streamLoaf.longestFrame,
      frameMs,
      loafNetLongFrames: loafNet,
      longestLoafNet,
      topScripts: streamLoaf.topScripts,
      broadcastBytes: streamBroadcast.bytes,
      broadcastTop: streamBroadcast.top,
    }
    process.stdout.write(
      `  流式期间:${streamFrames.frames} 帧 · ${grew.size} 种长度 · 最大帧间隔 ${readings.stream.maxGapMs}ms(≥50ms ${streamFrames.longFrames} 个)`
      + ` · LoAF 原数 ≥50ms ${streamLoaf.longFrames.length} 个${streamLoaf.longFrames.length ? `(${streamLoaf.longFrames.join(', ')}ms)` : ''}`
      + `,扣一个帧间隔 ${frameMs}ms 后最长 ${longestLoafNet}ms、≥50ms ${loafNet.length} 个 · 广播 ${(streamBroadcast.bytes / 1024).toFixed(0)}KB\n`,
    )
    if (streamLoaf.longestFrame >= 50) {
      process.stdout.write(`      · 最长帧的脚本:${streamLoaf.topScripts.map((s) => `${s.fn || s.invoker}@${s.src} ${s.dur}ms(强排 ${s.forced})`).join(' | ')}\n`)
    }
    check(grew.size >= 8, `流式期间正文在长(${grew.size} 种中间长度)`)
    const worstStreamFrame = Math.max(readings.stream.maxGapMs, longestLoafNet)
    judge(
      'streamLongFrameMs',
      worstStreamFrame,
      `⑤ 大会话上流式一轮期间最长一帧 ${worstStreamFrame}ms(帧间隔最大 ${readings.stream.maxGapMs}ms;LoAF 扣一个帧间隔后最长 ${longestLoafNet}ms)`,
      (v) => v < BUDGET.streamLongFrameMs,
    )
    meter.stop()
    await measureSessionList({ cdp, page, cards: readings.fixture?.seeded?.cards ?? null })
    check(pageErrors.length === 0, `页面没有未捕获的异常${pageErrors.length ? `:${pageErrors.slice(0, 2).join(' | ')}` : ''}`)
  } finally {
    await run.closeAll()
    const leftovers = []
    if (!PROD && (await portConnects('127.0.0.1', DEV_PORT))) leftovers.push(`vite :${DEV_PORT}`)
    process.stdout.write(`\n[收尸] 窗、vite、两台后端、临时目录都收了${leftovers.length ? `;**残留**:${leftovers.join('、')}` : ';残留自查:干净'}\n`)
  }

  process.stdout.write(`\n${renderTable(readings)}\n`)
  if (JSON_OUT) process.stdout.write(`${JSON.stringify({ readings, failures, pending, unjudged }, null, 2)}\n`)
  if (pending.length > 0) {
    process.stdout.write(`\n[gate:next-chat-layout · ${LANE}] 过渡格 ${pending.length} 个(只报不判):\n`)
    for (const row of pending) process.stdout.write(`  · ${row.key}:这一趟 ${row.value}ms,目标 ${row.target ?? BUDGET[row.key]}ms;记账读数 ${row.reading};退场 ${row.exit}\n`)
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
  if (unjudged.length > 0) {
    process.stdout.write(
      `\n[gate:next-chat-layout · ${LANE}] 环境不合格,不判 —— ${describeFrameEnvironment(readings.environment)}。`
      + `毫秒格 ${unjudged.length} 个没判(${unjudged.map((row) => row.key).join('、')});把窗所在的屏换成 ≥ 60Hz 的再跑。`
      + `其余 ${results.length} 条硬判全过\n`,
    )
    process.exit(ENVIRONMENT_UNQUALIFIED_EXIT)
  }
  process.stdout.write(`\n[gate:next-chat-layout · ${LANE}] 绿 —— ${results.length} 条硬判全过,过渡格 ${pending.length} 个只报\n`)
}

/** 一屏能抄进方案里的读数表。 */
function renderTable(r) {
  const s = (name) => r.switches?.find((x) => x.label === name)
  const fx = r.fixture?.seeded
  const off = r.fixture?.verified?.large
  const open = r.backendOpen
  const shellPage = open?.shellColdPage
  const pool = r.pool?.windows ?? []
  const rows = [
    ['渲染层', r.lane],
    ['帧环境', r.environment ? describeFrameEnvironment(r.environment) : '—'],
    ['夹具 大会话', fx ? `${mb(fx.large.bytes)} / ${fx.large.messages} 条 / ${fx.large.toolCalls} 次工具 / ${fx.large.blobs} blob;卡 ${fx.cards} 张` : '—'],
    ['① 首帧可见变化', r.switches ? `${r.switches.slice(0, 5).map((x) => x.firstPaintMs ?? '—').join(' / ')} ms(前五次;t0 = click)` : '—'],
    ['② 池命中上屏', s('大#2') ? `${s('大#2').contentMs} ms(切回大:${r.backToLarge?.contentMs ?? '—'} ms)` : '—'],
    ['③ 冷载上屏', s('cold-大') ? `${s('cold-大').contentMs} ms(cold-中 ${s('cold-中')?.contentMs ?? '—'} ms)` : '—'],
    ['④ 来回切', r.warmSwitch ? `p50 ${r.warmSwitch.p50} · p90 ${r.warmSwitch.p90} · 最大 ${r.warmSwitch.max} ms(${r.warmSwitch.hops.join(' / ')})` : '—'],
    ['门的按下到 click', r.switches ? `${spread(r.switches.map((x) => x.pressToClickMs ?? 0)).p50} ms 中位(从 t0 里扣掉的门自己的 CDP 往返)` : '—'],
    ['⑤ 流式长帧', r.stream ? `帧间隔最大 ${r.stream.maxGapMs} ms;LoAF 原数最长 ${r.stream.longestLoaf} ms、≥50 ${r.stream.loafLongFrames.length} 个;扣 ${r.stream.frameMs} ms 后最长 ${r.stream.longestLoafNet} ms` : '—'],
    ['⑥ 后端首开(node)', open ? `page 冷 ${open.coldPage.headersMs}/${open.coldPage.totalMs} ms · 热 ${open.warmPage.headersMs}/${open.warmPage.totalMs} ms(响应头/收齐)· 打开 ≈ ${open.openMs} ms · 一页 ${mb(open.coldPage.bytes)} / ${open.coldPage.messages} 条;整份 get 热 ${open.warmGet.headersMs}/${open.warmGet.totalMs} ms · ${mb(open.warmGet.bytes)}` : '—'],
    ['⑥ 冷载里的 page', shellPage ? `响应头 ${shellPage.headersMs} ms · 解析完 ${shellPage.bodyMs} ms(于 +${shellPage.doneAtMs} ms)· ${shellPage.bytes >= 0 ? mb(shellPage.bytes) : '—'}` : '—'],
    ['⑥ 离线四段', off ? `读 ${off.readMs} · 解析 ${off.parseMs} · 折 ${off.foldMs} · 序列化 ${off.stringifyMs} ms` : '—'],
    ['⑥ ledger(after)', open ? `${open.ledgerTail.ms} ms(取 ${open.ledgerTail.records} 条)` : '—'],
    ['⑦ 池 对照/停靠', pool.length === 2 ? `Task ${pool[0].taskMs} / ${pool[1].taskMs} ms · 长帧 ${pool[0].longFrames} / ${pool[1].longFrames} · 最长 ${pool[0].longestFrame} / ${pool[1].longestFrame} ms · 广播 ${(pool[0].broadcastBytes / 1024).toFixed(0)} / ${(pool[1].broadcastBytes / 1024).toFixed(0)} KB` : '—'],
    ['⑧ DOM / 堆', r.dom ? `${r.dom.domNodes} 节点 · 在屏 ${r.dom.messages} 行 · 停靠 ${r.dom.parkedStreams} 片 · 堆 ${r.heap?.usedMB ?? '—'} MB` : '—'],
    ['起窗到两行', r.firstScreenMs ? `${r.firstScreenMs} ms` : '—'],
    ['⑨ 新会话列表', r.list ? `首批行 +${r.list.firstRowsMs ?? '—'} ms · 拉齐 +${r.list.allPagesMs ?? '—'} ms(自渲染层起)· 切模式最慢 ${r.list.modeSwitchWorst} ms · 滚动最长帧 聊天 ${r.list.scroll.chat.maxGapMs} / 编程 ${r.list.scroll.coding.maxGapMs} ms · DOM 行 ${r.list.rows.chat} + ${r.list.rows.coding}` : '—'],
  ]
  const width = Math.max(...rows.map(([k]) => k.length))
  return rows.map(([k, v]) => `  ${k.padEnd(width)}  ${v}`).join('\n')
}

/* ── ⑨ 新会话列表(S4-b 笔 5 追加;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6「笔 5」)──────────────
 *
 * 同一份夹具(600 多张卡:聊天、编程、项目与线程)上,新会话列表的三个数:
 *  · **切模式当帧**:CDP 真点「聊天 | 编程」那一格,t0 = 捕获相位的 click,量到第一帧 rAF 时那一种列表已经在场
 *    (两种列表常驻,切换只翻显隐;判它 ≤ 一帧,与第 5 轴 ① 「点击当帧必须有可见响应」同一条);来回 6 次,判最慢那次;
 *  · **滚动当帧**:两种列表各用 CDP 滚轮滚 24 下(每下 360px),取样窗口只盖滚的那一段,判零个 ≥50ms 的帧间隔
 *    (与第 5 轴 ⑤ 同一条线);
 *  · **首屏列表上屏**:产品自己打的两个 performance mark —— 第一批行上屏(`session-sidebar:first-rows`,第一页 200 张)
 *    与所有页拉齐(`session-sidebar:all-pages`,其余页空闲时补),自渲染层起算,只报不判(第 5 轴没有给列表立这一格)。
 * 过渡值体例与上面那张 `TRANSITIONAL` 逐字同源:达不到的格写在 `LIST_TRANSITIONAL` 的那一档上、带退场判据,只报不判。
 */
const LIST_BUDGET = { modeSwitchMs: 16, scrollLongFrameMs: 50 }
const LIST_TRANSITIONAL = {
  /*
   * dev 档,10-25 三趟(负载 13–50、窗在 120Hz 主屏、帧间隔中位 8.3ms):切模式最慢 33 / 35 / 26ms(第三趟是节那一层只拿
   * 落在自己节里的 id 之后:13 / 21 / 24 / 22 / 26 / 21ms);prod 同一份代码最慢 11–14ms(五趟里一趟负载尖峰下 24ms,
   * 重跑 14ms);滚动两档都达标(最长帧 dev 17 / prod 18ms)。dev 的 React 比 prod 贵三四倍,切模式那一下的同步提交在 dev
   * 上越过了一帧。
   */
  dev: {
    modeSwitchMs: {
      reading: '三趟最慢 33 / 35 / 26ms(prod 最慢 11–14ms)',
      exit: '切模式那一下只翻两张列表的显隐与模式两格(列表那两棵子树整棵跳过重渲)之后,dev 量到 ≤ 16ms 删行',
    },
  },
  prod: {},
}
const LIST_MODE_SWITCHES = 6
const LIST_WHEEL_TICKS = 24
const LIST_WHEEL_DELTA = 360

function judgeList(key, value, label, within) {
  const transitional = LIST_TRANSITIONAL[LANE][key]
  const ok = value !== null && Number.isFinite(value) && within(value)
  if (readings.environment && !readings.environment.qualified) {
    unjudged.push({ key, value })
    process.stdout.write(`  ○ ${label}【帧环境不合格,不判;目标 ${LIST_BUDGET[key]}】\n`)
    return
  }
  if (transitional) {
    pending.push({ key, value, target: LIST_BUDGET[key], ...transitional })
    process.stdout.write(`  ${ok ? '○' : '…'} ${label}【${LANE} 过渡格,只报不判:今天读数 ${transitional.reading},目标 ${LIST_BUDGET[key]};退场 ${transitional.exit}】\n`)
    return
  }
  check(ok, `${label}(目标 ${key === 'scrollLongFrameMs' ? '<' : '≤'} ${LIST_BUDGET[key]})`)
}

/** CDP 真点一个选择器(按下 / 抬起两发;不动真光标)。 */
async function cdpClickSelector(cdp, page, selector) {
  const box = await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    const r = el?.getBoundingClientRect()
    return r && r.width > 0 ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null
  }, selector)
  if (!box) throw new Error(`点不到 ${selector}`)
  const common = { x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...common })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...common, buttons: 0 })
}

/** 切到 `mode`:t0 = 捕获相位的 click,答「到第一帧 rAF 时那一种列表在场」的毫秒数(到不了答 null)。 */
async function measureModeSwitch(cdp, page, mode) {
  await page.evaluate((m) => {
    const probe = (window.__listModeProbe = { t0: null, ms: null })
    const shown = () => document.querySelector(`[data-testid="session-sidebar-list-${m}"]`)?.hasAttribute('data-shown')
    const onClick = () => {
      window.removeEventListener('click', onClick, true)
      probe.t0 = performance.now()
      const tick = () => {
        if (shown()) {
          probe.ms = performance.now() - probe.t0
          return
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }
    window.addEventListener('click', onClick, true)
  }, mode)
  await cdpClickSelector(cdp, page, `[data-testid="session-mode-tabs"] [role="radio"][data-value="${mode}"]`)
  const ms = await waitFor(`切到 ${mode} 那一帧`, () => page.evaluate(() => window.__listModeProbe?.ms ?? null), 10_000, 20)
  return Math.round(ms * 10) / 10
}

/** 在一种列表上用 CDP 滚轮滚一段,取样窗口只盖滚的那一段:帧数、最大帧间隔、≥50ms 帧间隔个数、滚了多远。 */
async function measureListScroll(cdp, page, mode) {
  const box = await page.evaluate((m) => {
    const list = document.querySelector(`[data-testid="session-sidebar-list-${m}"]`)
    if (!list) return null
    list.scrollTop = 0
    const r = list.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  }, mode)
  if (!box) throw new Error(`没有 ${mode} 那张列表`)
  await delay(300)
  await page.evaluate(() => {
    const sampler = (window.__listScrollSampler = { gaps: [], running: true, last: performance.now() })
    const tick = (now) => {
      if (!sampler.running) return
      sampler.gaps.push(now - sampler.last)
      sampler.last = now
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  for (let i = 0; i < LIST_WHEEL_TICKS; i += 1) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: LIST_WHEEL_DELTA })
    await delay(16)
  }
  await delay(250)
  return page.evaluate((m) => {
    const sampler = window.__listScrollSampler
    sampler.running = false
    const gaps = sampler.gaps.slice(1)
    const list = document.querySelector(`[data-testid="session-sidebar-list-${m}"]`)
    return {
      frames: gaps.length,
      maxGapMs: Math.round(Math.max(0, ...gaps)),
      longFrames: gaps.filter((gap) => gap >= 50).length,
      scrolledPx: Math.round(list?.scrollTop ?? 0),
    }
  }, mode)
}

/**
 * 首屏两个 mark(自渲染层起)。拉起窗、两行上屏之后马上取:产品的 performance mark 只在页里留 30 秒
 * (`services/perf-records.ts` 的 `PERFORMANCE_RECORD_WINDOW_MS`),等到末尾那一段就被扫掉了。拉齐那一下在第一页之后
 * 空闲时补,多等它一会儿。
 */
async function readListMarks(page) {
  // 先读 User Timing;dev 档 React 的测量条目会把缓冲挤满、早一点的 mark 被扫掉,再退到产品自己的 perf 环
  // (`window.__perf.dump()`,`perfMark` 两头都记;那一份是墙钟,减去 `timeOrigin` 换成同一把尺)。
  const read = () => page.evaluate(() => {
    const ring = window.__perf?.dump?.() ?? []
    const at = (name) => {
      const entry = performance.getEntriesByName(name)[0]
      if (entry) return Math.round(entry.startTime)
      const logged = ring.find((row) => row.name === name)
      return logged ? Math.round(logged.ts - performance.timeOrigin) : null
    }
    return { firstRowsMs: at('session-sidebar:first-rows'), allPagesMs: at('session-sidebar:all-pages') }
  })
  try {
    return await waitFor('新会话列表拉齐(mark 在场)', async () => {
      const marks = await read()
      return marks.allPagesMs !== null ? marks : undefined
    }, 15_000, 50)
  } catch {
    return read()
  }
}

async function measureSessionList({ cdp, page, cards }) {
  process.stdout.write(`\n[附] ⑨ 新会话列表(${cards ?? '—'} 张卡):首屏上屏、切模式当帧、两种列表滚动当帧\n`)
  const marks = {
    ...(readings.listMarks ?? { firstRowsMs: null, allPagesMs: null }),
    rows: await page.evaluate(() => {
      const rows = (mode) => document.querySelectorAll(`[data-testid="session-sidebar-list-${mode}"] [data-session-id]`).length
      return { chat: rows('chat'), coding: rows('coding') }
    }),
  }
  process.stdout.write(`  首屏:第一批行 +${marks.firstRowsMs ?? '—'}ms、拉齐 +${marks.allPagesMs ?? '—'}ms(自渲染层起;只报不判)\n`)
  process.stdout.write(`  DOM 里两种列表的会话行:聊天 ${marks.rows.chat} · 编程 ${marks.rows.coding}(线程不进侧栏,两张都常驻)\n`)
  const switches = []
  for (let i = 0; i < LIST_MODE_SWITCHES; i += 1) {
    const mode = i % 2 === 0 ? 'coding' : 'chat'
    switches.push({ mode, ms: await measureModeSwitch(cdp, page, mode) })
    await delay(400)
  }
  process.stdout.write(`  切模式:${switches.map((s) => `${s.mode} ${s.ms}ms`).join(' · ')}\n`)
  const worst = Math.max(...switches.map((s) => s.ms))
  judgeList('modeSwitchMs', worst, `⑨ 切模式当帧:${LIST_MODE_SWITCHES} 次里最慢 ${worst}ms`, (v) => v <= LIST_BUDGET.modeSwitchMs)
  const scroll = {}
  for (const mode of ['chat', 'coding']) {
    if ((await page.evaluate(() => document.querySelector('[data-testid="session-sidebar"]')?.getAttribute('data-mode'))) !== mode) {
      await cdpClickSelector(cdp, page, `[data-testid="session-mode-tabs"] [role="radio"][data-value="${mode}"]`)
      await delay(400)
    }
    scroll[mode] = await measureListScroll(cdp, page, mode)
    process.stdout.write(`  滚动 ${mode}:${scroll[mode].frames} 帧 · 最大帧间隔 ${scroll[mode].maxGapMs}ms(≥50ms ${scroll[mode].longFrames} 个)· 滚到 ${scroll[mode].scrolledPx}px\n`)
    check(scroll[mode].scrolledPx > 0, `${mode} 列表真的滚动了(${scroll[mode].scrolledPx}px)`)
  }
  const worstScroll = Math.max(scroll.chat.maxGapMs, scroll.coding.maxGapMs)
  judgeList('scrollLongFrameMs', worstScroll, `⑨ 两种列表滚动期间最长帧间隔 ${worstScroll}ms`, (v) => v < LIST_BUDGET.scrollLongFrameMs)
  readings.list = { ...marks, switches, modeSwitchWorst: worst, scroll }
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-chat-layout] FAILED:${error?.stack ?? error}\n`)
  process.exit(1)
})
