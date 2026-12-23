#!/usr/bin/env node
/**
 * `gate:next-permission-switch` —— 输入框那颗权限药丸(10-26,用户「权限开关呢?」)的离屏真机门。药丸的三张状态表在
 * `src/composer/components/PermissionPill.tsx` 文件头,数据层在 `src/data/permission-mode.ts`(接缝)与
 * `src/data/next/permission-mode-next.ts`(契约 `session.configure`、环境 `yolo`、设置 `permissions.defaultYolo`)。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商)。预建一个项目与它的一个线程、一条普通编程会话,
 * 关掉工具前审查(审查员是假服务商,读不出结论就否决),然后:
 *  ① **草稿态**(拉起来就是那块还没建出会话的输入框):药丸写设置的缺省「先问我」;经契约把设置改成「直接动手」再改回,
 *    药丸跟着变;点一下 → 下一帧就是「直接动手」,后端一条会话都没多;发第一句 → 建出来的那条(聊天)会话账本里
 *    `session/configured` 排在 `session/created` 之后、`message/user` 与 `run/start` 之前,环境 yolo 为真;从点发送到这一轮
 *    收场,药丸一帧都没画过「先问我」(聊天会话在这台临时 store 里没有工具,「切了之后工具不问」归 ②);
 *  ② **普通编程会话**:药丸在模型药丸右边、同高同中线;悬停只写它叫什么(「权限」,10-26 文案规矩);点一下 → 下一帧「直接动手」、
 *    图标上提示色、底色不变;账本记了 `session/configured`;发 `!tool bash` → 零张卡、bash 直接跑了、
 *    `permission/waived by yolo`;**键盘**:焦点从输入框一路 Tab 走到药丸(焦点环亮着)、↵ 切回「先问我」→ 账本又一条
 *    `session/configured`;再发 `!tool bash` → 出卡 → 允许一次 → 跑了;
 *  ③ **别处切了**(另一扇窗、CLI 走的是同一个契约):经契约 `session.configure` 开 / 关,药丸跟着变(报毫秒);
 *  ④ **线程**:打开项目 → 看板上点那个线程 → 线程会话输入框里那颗药丸写项目此刻那一档、`aria-disabled`、悬停「跟着项目:
 *    在项目的主聊天里切」,点了什么都不发(两本账都没多记录);契约直接切线程答 `YOLO_FOLLOWS_PROJECT`;在项目主聊天的药丸上
 *    切成「直接动手」→ 线程那颗跟着变、后端线程环境 yolo 为真;切回来跟着回来;
 *  ⑤ 药丸站在屏上时扫一遍 axe(主聊天那颗与线程那颗);页面没有未捕获的异常。
 *
 * 纪律(`scripts/lib/next-desktop-harness.mjs` 文件头):产物进门自己的构建目录(不覆盖 `dist/` 与 `dist-electron/`)、
 * 屏外档、临时 `--user-data-dir`、新旧 store 全是临时目录、`file` 档钥匙、假服务商、不连真外网;输入走 `page.evaluate` /
 * CDP(键盘与悬停经 CDP 只进这扇窗,不动真光标);`finally` 里收掉自己起的一切。Dock 换成「自动隐藏」并停到左边(写进
 * 临时 user-data-dir 里的偏好):缺省它压在输入框工具行上,悬停会落在 Dock 上而不是药丸上;界面语言同样钉成中文(判字的断言
 * 两种语言都认,钉住只为截图读得懂)。
 *
 * 跑法:`npm run gate:next-permission-switch [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickComposerSend,
  clickTestId,
  composerMode,
  createGateRun,
  ensureOverview,
  gateArgs,
  nextCall,
  nextGateEnv,
  prepareArtifacts,
  readNextDiscovery,
  readPaneMessages,
  typeIntoComposer,
  waitFor,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null

/* ── 判据这一头(从字典里读,不抄)──────────────────────────────────────────── */

const DICTS = ['zh', 'en'].map((lang) => readFileSync(path.join(appRoot, `src/i18n/${lang}.ts`), 'utf-8'))
function msg(key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const values = DICTS.map((src) => new RegExp(`'${escaped}':\\s*(['"])((?:(?!\\1)[^\\\\]|\\\\.)*)\\1`).exec(src)?.[2]).filter(Boolean)
  if (values.length !== 2) throw new Error(`字典里读不到 ${key}`)
  return values.map((value) => value.replace(/\\'/g, "'"))
}
const isMsg = (text, key) => msg(key).includes((text ?? '').trim())

const STAGE_KEY = 'onething.stage'

const results = []
function check(ok, label, detail = '') {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label}${detail ? ` —— ${detail}` : ''}`)
}

/* ── 页面里的读数 ─────────────────────────────────────────────────────────── */

/**
 * 当前会话输入框里那颗药丸与模型药丸:身份、字、几格声明、几何、图标色、底色。
 * 看不见的(停靠池里的叶在 `inert` 层里)不算。另交提示色解析出来的 rgb,图标色拿它比。
 */
const readPills = (page) =>
  page.evaluate(() => {
    const round = (n) => Math.round(n * 10) / 10
    const rect = (el) => {
      const r = el.getBoundingClientRect()
      return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height) }
    }
    const visible = (el) => el && !el.closest('[inert]') && el.getBoundingClientRect().width > 0
    const describe = (pill) => {
      if (!pill) return null
      const icon = pill.querySelector('svg')
      return {
        mode: pill.getAttribute('data-permission-mode'),
        text: (pill.textContent ?? '').trim(),
        label: pill.getAttribute('aria-label'),
        disabled: pill.getAttribute('aria-disabled'),
        follows: pill.getAttribute('data-follows-project'),
        busy: pill.getAttribute('aria-busy'),
        rect: rect(pill),
        background: getComputedStyle(pill).backgroundColor,
        iconColor: icon ? getComputedStyle(icon).color : null,
        focused: document.activeElement === pill,
        focusVisible: document.activeElement === pill && pill.matches(':focus-visible'),
        outline: getComputedStyle(pill).outlineStyle,
      }
    }
    const pills = [...document.querySelectorAll('[data-shelf] [data-pane-on] [data-testid="permission-pill"]'), ...document.querySelectorAll('[data-pane-on] [data-testid="permission-pill"]')].filter(visible)
    const model = [...document.querySelectorAll('[data-pane-on] [data-testid="composer-model-pill"]')].find(visible)
    const probe = document.createElement('span')
    probe.style.color = 'var(--warn)'
    document.body.appendChild(probe)
    const warn = getComputedStyle(probe).color
    probe.style.color = 'var(--text-3)'
    const muted = getComputedStyle(probe).color
    probe.remove()
    return {
      main: describe(pills[0]),
      model: model ? rect(model) : null,
      warn,
      muted,
    }
  })

/** 点当前会话的药丸(JS click,不动真光标),等下一帧再读它。 */
const clickPill = (page) =>
  page.evaluate(async () => {
    const pill = [...document.querySelectorAll('[data-shelf] [data-pane-on] [data-testid="permission-pill"]'), ...document.querySelectorAll('[data-pane-on] [data-testid="permission-pill"]')].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)
    if (!(pill instanceof HTMLElement)) return null
    const before = pill.getAttribute('data-permission-mode')
    const clickedAt = performance.now()
    pill.click()
    await new Promise((resolve) => requestAnimationFrame(() => resolve()))
    return { before, after: pill.getAttribute('data-permission-mode'), ms: performance.now() - clickedAt, same: pill.isConnected }
  })

/** 悬停一颗药丸(CDP 鼠标,只进这扇窗),等提示出现,读它的字;再把鼠标挪开。 */
async function hoverTip(page) {
  // 等它停稳(量到一半的矩形会让指针落空)。
  let last = null
  const box = await waitFor('药丸停稳', async () => {
    const rect = (await readPills(page)).main?.rect ?? null
    const same = rect && last && rect.left === last.left && rect.top === last.top
    last = rect
    return same ? rect : undefined
  }, 5000, 80)
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  const hit = await page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px, py)
    return el?.closest('[data-testid="permission-pill"]') ? null : `${el?.tagName}.${el?.className}`
  }, [x, y])
  if (hit) throw new Error(`指针落在 ${hit} 上,不是那颗药丸`)
  await page.mouse.move(x, y)
  // 读**这颗药丸自己**的那条提示(出现期间它的 aria-describedby 指着它)。
  const text = await waitFor('提示出现', () => page.evaluate(() => {
    const pill = [...document.querySelectorAll('[data-shelf] [data-pane-on] [data-testid="permission-pill"]'), ...document.querySelectorAll('[data-pane-on] [data-testid="permission-pill"]')]
      .find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)
    const id = pill?.getAttribute('aria-describedby')
    return id ? document.getElementById(id)?.textContent ?? null : null
  }), 3000, 30)
  return text
}
async function unhover(page) {
  await page.mouse.move(2, 2)
  await waitFor('药丸的提示收起', () => page.evaluate(() => [...document.querySelectorAll('[data-testid="permission-pill"]')].every((el) => !el.hasAttribute('aria-describedby'))), 3000, 30)
}

/**
 * 从现在起逐帧记:主聊天那颗药丸画的是哪一档(没有 = absent)、屏上有没有权限卡。装在点发送之前,收在这一轮收场之后。
 */
async function startSampler(page) {
  await page.evaluate(() => {
    const sampler = { modes: [], cards: 0, running: true }
    window.__permSampler = sampler
    const tick = () => {
      if (!sampler.running) return
      const pill = [...document.querySelectorAll('[data-shelf] [data-pane-on] [data-testid="permission-pill"]'), ...document.querySelectorAll('[data-pane-on] [data-testid="permission-pill"]')].find((el) => !el.closest('[inert]'))
      sampler.modes.push(pill?.getAttribute('data-permission-mode') ?? 'absent')
      if (document.querySelector('[data-pane-on] [data-permission-card]')) sampler.cards += 1
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    sampler.observer = new MutationObserver(() => {
      if (document.querySelector('[data-pane-on] [data-permission-card]')) sampler.cards += 1
    })
    sampler.observer.observe(document.body, { childList: true, subtree: true, attributes: true })
  })
}
async function stopSampler(page) {
  return page.evaluate(() => {
    const sampler = window.__permSampler
    sampler.running = false
    sampler.observer.disconnect()
    const counts = {}
    for (const mode of sampler.modes) counts[mode] = (counts[mode] ?? 0) + 1
    return { frames: sampler.modes.length, counts, cards: sampler.cards }
  })
}

/** 活动那一层此刻那张权限卡(没有 = null)。 */
const readCard = (page) =>
  page.evaluate(() => {
    const card = document.querySelector('[data-pane-on] [data-permission-card]')
    if (!card) return null
    return { keys: [...card.querySelectorAll('button[data-permission-decision]')].map((button) => button.getAttribute('data-permission-decision')) }
  })

async function ledgerOf(record, sessionId) {
  return (await nextCall(record, 'session', 'ledger', { sessionId })).records
}
const yoloChanges = (records) => records.filter((r) => r.type === 'session/configured' && r.data.set?.yolo !== undefined).map((r) => r.data.set.yolo)

/** 这条会话第 `turns` 轮收场后的折账。 */
async function settledTurns(record, sessionId, turns) {
  return waitFor(`会话 ${sessionId} 的第 ${turns} 轮收场`, async () => {
    const fold = await nextCall(record, 'session', 'get', { sessionId })
    const replies = fold.messages.filter((m) => m.role === 'assistant')
    return replies.length >= turns && replies.every((m) => m.status !== 'streaming') ? fold : undefined
  }, 30_000, 50)
}

/** 第 `turn` 轮(从 1 数)那一轮的卡与工具调用。 */
function turnOf(fold, turn) {
  const reply = fold.messages.filter((m) => m.role === 'assistant')[turn - 1]
  return { reply, asks: fold.permissions.filter((p) => p.runId === reply.id), tool: reply.parts.find((p) => p.kind === 'tool') }
}

async function shot(page, name, around) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  const clip = around
    ? await page.evaluate((sel) => {
        const el = [...document.querySelectorAll(sel)].find((one) => !one.closest('[inert]') && one.getBoundingClientRect().width > 0)
        if (!el) return null
        const r = el.getBoundingClientRect()
        const top = Math.max(0, r.top - 90)
        return { x: Math.max(0, r.left - 16), y: top, width: Math.min(window.innerWidth - Math.max(0, r.left - 16), r.width + 32), height: r.bottom + 16 - top }
      }, around)
    : null
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`), ...(clip ? { clip } : {}) })
}

/** 两条命令(无害:只 echo / 写门的临时目录里的一只文件)。 */
const DIRECT_WORDS = 'yolo-direct'
const ASK_WORDS = 'yolo-ask'
/**
 * 同一条会话里第二次调工具:假服务商「历史里调过工具就只回显」,但一条消息里每行都是一条指令时按行调这一轮工具面上有的
 * 那几只(`fake-provider-provider.ts` 的 `lineResponse`,按这一轮数)。第二行是一只不存在的工具,所以这一轮只调一次 bash。
 */
const bashTwice = (words) => `!tool bash ${JSON.stringify({ command: `echo ${words}` })}\n!tool gate_absent_tool {}`

async function main() {
  const run = createGateRun()
  const readings = {}
  try {
    process.stdout.write('\n[1/7] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-perm-gate-next-store-')
    const shellStore = await run.tempDir('next-perm-gate-shell-store-')
    const userDataDir = await run.tempDir('next-perm-gate-udd-')
    const projectDir = await run.tempDir('next-perm-gate-project-')
    const codingDir = await run.tempDir('next-perm-gate-coding-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })

    process.stdout.write('\n[2/7] 预建(独立起一台新后端):一个项目、它的一个线程、一条普通编程会话;关工具前审查\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const make = async (body) => (await nextCall(seeder.record, 'session', 'create', body)).id
    const project = await make({ kind: 'project', title: '项目 · 权限', workdir: projectDir })
    const thread = await make({ parentSessionId: project, title: '线程 · 权限' })
    const coding = await make({ title: '编程 · 权限', workdir: codingDir })
    await nextCall(seeder.record, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    const defaults = await nextCall(seeder.record, 'settings', 'get', { id: 'permissions' })
    await seeder.stop()
    check(defaults.value.defaultYolo !== true, `设置里新会话的缺省是「先问我」(defaultYolo=${JSON.stringify(defaults.value.defaultYolo)})`)

    process.stdout.write('\n[3/7] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1);Dock 改成自动隐藏、停左边;界面用中文\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    const connected = async () => waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    await connected()
    await page.evaluate(([key, patch]) => {
      const raw = window.localStorage.getItem(key)
      const prev = raw ? JSON.parse(raw) : { state: {} }
      window.localStorage.setItem(key, JSON.stringify({ ...prev, state: { ...prev.state, ...patch } }))
    }, [STAGE_KEY, { dockDisplay: 'autohide', dockEdge: 'left', locale: 'zh' }])
    await page.reload()
    await page.waitForLoadState('domcontentloaded')
    await connected()
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())
      const [, height] = win.getSize()
      win.setSize(1440, height)
    })
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))

    process.stdout.write('\n[4/7] ① 草稿态:写设置的缺省、跟着设置变;切了不发请求;发第一句 → 建出来就是切过的那一档\n')
    const draft0 = await waitFor('草稿态那块输入框里的药丸', async () => (await readPills(page)).main ?? undefined, 20_000, 30)
    check(draft0.mode === 'ask' && isMsg(draft0.text, 'composer.permissionAsk'), `草稿态写「${draft0.text}」(设置的缺省)`)
    check(draft0.disabled === null && draft0.follows === null, '草稿态能切(不是跟着项目的那一种)')
    await shot(page, '01-draft-ask', '[data-pane-on] [data-testid="composer-panel"]')
    let flipped = Date.now()
    await nextCall(record, 'settings', 'patch', { id: 'permissions', patch: { defaultYolo: true } })
    await waitFor('设置改成直接动手 → 草稿药丸跟着变', async () => (await readPills(page)).main?.mode === 'direct', 10_000, 20)
    readings.draftDefaultMs = Date.now() - flipped
    flipped = Date.now()
    await nextCall(record, 'settings', 'patch', { id: 'permissions', patch: { defaultYolo: false } })
    await waitFor('设置改回先问我 → 草稿药丸跟着回来', async () => (await readPills(page)).main?.mode === 'ask', 10_000, 20)
    check(true, `草稿药丸读的是设置的缺省:改成直接动手 ${readings.draftDefaultMs}ms 跟上,改回 ${Date.now() - flipped}ms 跟上`)

    const before = (await nextCall(record, 'session', 'list', {})).items.map((c) => c.id)
    const draftClick = await clickPill(page)
    check(draftClick?.before === 'ask' && draftClick.after === 'direct' && draftClick.same, `点一下 → 下一帧就是「直接动手」(${Math.round(draftClick?.ms ?? -1)}ms,同一个节点)`)
    await new Promise((resolve) => setTimeout(resolve, 300))
    const afterToggle = (await nextCall(record, 'session', 'list', {})).items.map((c) => c.id)
    check(afterToggle.length === before.length, '草稿态切换只记在本机:后端一条会话都没多')
    const draftDirect = (await readPills(page)).main
    check(draftDirect.mode === 'direct' && isMsg(draftDirect.text, 'composer.permissionDirect'), `草稿态写「${draftDirect.text}」`)

    /*
     * 草稿态建出来的是**聊天会话**(没有工作目录;编程会话由「在目录下新建」当场建出来,那一种的「发第一句之前切」就是 ②),
     * 而聊天会话在这台临时 store 里一只工具都没有(环境的 `tools` 是空的,读数里报),所以这一段证的是「建出来就是切过的那一档、
     * 第一轮起在切换之后」;「切了之后工具不问」由 ② 的编程会话证。
     */
    await startSampler(page)
    await typeIntoComposer(page, 'hi')
    await clickComposerSend(page)
    const created = await waitFor('后端多出那条会话', async () => {
      const fresh = (await nextCall(record, 'session', 'list', {})).items.filter((c) => !before.includes(c.id))
      return fresh.length === 1 ? fresh[0].id : undefined
    }, 20_000, 50)
    const draftFold = await settledTurns(record, created, 1)
    await waitFor('发送键翻回「发送」', async () => (await composerMode(page)) === 'send', 20_000, 20)
    const draftFrames = await stopSampler(page)
    const draftRecords = await ledgerOf(record, created)
    const seqOf = (type) => draftRecords.find((r) => r.type === type)?.seq ?? -1
    const yoloSeq = draftRecords.find((r) => r.type === 'session/configured' && r.data.set?.yolo === true)?.seq ?? -1
    check(
      seqOf('session/created') < yoloSeq && yoloSeq < seqOf('message/user') && yoloSeq < seqOf('run/start'),
      `建出来就是切过的那一档:账本里 session/created(${seqOf('session/created')})< session/configured yolo:true(${yoloSeq})< message/user(${seqOf('message/user')})、run/start(${seqOf('run/start')})`,
    )
    const { settings: draftSettings } = await nextCall(record, 'task', 'describe', { id: created })
    readings.draftSessionTools = draftSettings.tools.length
    check(draftSettings.yolo === true && draftSettings.workdir === null, `新会话(聊天,没有工作目录)的设置 yolo 为真(工具面 ${draftSettings.tools.length} 只)`)
    const draftReply = draftFold.messages.filter((m) => m.role === 'assistant')[0]
    check(draftReply?.status === 'completed' && draftFrames.cards === 0, '第一句照常答完,整轮零张卡')
    check(
      !draftFrames.counts.ask && draftFrames.frames > 0,
      `从点发送到这一轮收场,药丸一帧都没画过「先问我」(${draftFrames.frames} 帧:${JSON.stringify(draftFrames.counts)})`,
    )
    const boundPill = (await readPills(page)).main
    check(boundPill?.mode === 'direct', '药丸换到真会话之后照旧是「直接动手」')
    await shot(page, '02-draft-sent-direct', '[data-pane-on] [data-testid="composer-panel"]')

    process.stdout.write('\n[5/7] ② 普通编程会话:位置、悬停、点切、键盘切、bash 问不问\n')
    await ensureOverview(page, `session-row-${coding}`)
    await clickTestId(page, `session-row-${coding}`)
    await waitFor('聊天区换成编程会话(空的)', async () => (await readPaneMessages(page)).length === 0 && (await readPills(page)).main?.mode === 'ask', 20_000, 30)
    const ask0 = await readPills(page)
    check(
      isMsg(ask0.main.text, 'composer.permissionAsk') && ask0.main.label.includes(ask0.main.text) && msg('composer.permissionName').some((name) => ask0.main.label.includes(name)),
      `写「${ask0.main.text}」,可访问名「${ask0.main.label}」(叫什么 + 此刻哪一档)`,
    )
    check(
      ask0.model && ask0.main.rect.left >= ask0.model.right && Math.abs(ask0.main.rect.height - ask0.model.height) <= 0.5
        && Math.abs((ask0.main.rect.top + ask0.main.rect.bottom) / 2 - (ask0.model.top + ask0.model.bottom) / 2) <= 1,
      '在模型药丸右边、同高、同一条中线(同族的一颗)',
      `模型 ${JSON.stringify(ask0.model)} · 权限 ${JSON.stringify(ask0.main.rect)}`,
    )
    check(ask0.main.iconColor === ask0.muted, `「先问我」时图标与字同灰(${ask0.main.iconColor})`)
    const askTip = await hoverTip(page)
    check(isMsg(askTip, 'composer.permissionName'), `悬停只写它叫什么:「${askTip}」`)
    await shot(page, '03-coding-ask-tooltip', '[data-pane-on] [data-testid="composer-panel"]')
    await unhover(page)

    const codingClick = await clickPill(page)
    check(codingClick?.after === 'direct', `点一下 → 下一帧就是「直接动手」(${Math.round(codingClick?.ms ?? -1)}ms)`)
    await waitFor('账本记了 session/configured', async () => yoloChanges(await ledgerOf(record, coding)).join() === 'true', 10_000, 30)
    check(true, '账本记了一条 session/configured {yolo: true}')
    const direct0 = await waitFor('药丸的悬停底退完', async () => {
      const pills = await readPills(page)
      return pills.main?.background === ask0.main.background ? pills : undefined
    }, 2000, 30)
    check(direct0.main.iconColor === direct0.warn && direct0.main.iconColor !== direct0.muted, `「直接动手」时只有图标上提示色(${direct0.main.iconColor})`)
    check(direct0.main.background === ask0.main.background, `底色不变(${direct0.main.background})`)
    const directTip = await hoverTip(page)
    check(isMsg(directTip, 'composer.permissionName'), `「直接动手」时悬停照旧只写「${directTip}」`)
    await shot(page, '04-coding-direct-tooltip', '[data-pane-on] [data-testid="composer-panel"]')
    await unhover(page)

    await startSampler(page)
    await typeIntoComposer(page, bashTwice(DIRECT_WORDS))
    await clickComposerSend(page)
    const directFold = await settledTurns(record, coding, 1)
    await waitFor('发送键翻回「发送」', async () => (await composerMode(page)) === 'send', 20_000, 20)
    const directFrames = await stopSampler(page)
    const directTurn = turnOf(directFold, 1)
    check(
      directFrames.cards === 0 && directTurn.asks.length === 1 && directTurn.asks[0].by === 'yolo',
      `直接动手:这一轮零张卡,账本那一次 permission/waived by yolo(${JSON.stringify(directTurn.asks.map((a) => `${a.decision}/${a.by}`))})`,
    )
    check(directTurn.tool?.ok === true && new RegExp(`${DIRECT_WORDS}\\n\\[exit 0\\]$`).test(directTurn.tool.result?.text ?? ''), `bash 直接跑了(${JSON.stringify((directTurn.tool?.result?.text ?? '').slice(-24))})`)

    // 键盘:焦点从输入框出发,一路 Tab 走到药丸(走焦点树,不点名),↵ 切回先问我。
    await page.evaluate(() => {
      const box = document.querySelector('[data-pane-on] [data-testid="composer-input"]')
      box?.focus()
    })
    let tabs = 0
    for (; tabs < 10; tabs += 1) {
      if ((await readPills(page)).main?.focused) break
      await page.keyboard.press('Tab')
    }
    const focused = await readPills(page)
    check(focused.main.focused && focused.main.focusVisible, `键盘:从输入框按 ${tabs} 下 Tab 走到药丸,焦点环亮着(:focus-visible)`)
    await shot(page, '05-coding-keyboard-focus', '[data-pane-on] [data-testid="composer-panel"]')
    await page.keyboard.press('Enter')
    await waitFor('↵ 切回先问我', async () => (await readPills(page)).main?.mode === 'ask', 5000, 20)
    await waitFor('账本又一条 session/configured', async () => yoloChanges(await ledgerOf(record, coding)).join() === 'true,false', 10_000, 30)
    check((await readPills(page)).main.focused, '↵ 切回「先问我」,账本又记一条 {yolo: false};焦点还在药丸上')
    await unhover(page).catch(() => undefined)

    await typeIntoComposer(page, bashTwice(ASK_WORDS))
    await clickComposerSend(page)
    const card = await waitFor('切回先问我之后又出卡', async () => {
      const read = await readCard(page)
      return read && read.keys.length > 0 ? read : undefined
    }, 20_000, 20)
    check(card.keys.includes('once'), `出卡了(${card.keys.join(' / ')})`)
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-permission-card] button[data-permission-decision="once"]')?.click())
    const askFold = await settledTurns(record, coding, 2)
    const askTurn = turnOf(askFold, 2)
    check(
      askTurn.asks.length === 1 && askTurn.asks[0].by === 'user' && askTurn.asks[0].decision === 'allow' && askTurn.tool?.ok === true
        && new RegExp(`${ASK_WORDS}\\n\\[exit 0\\]$`).test(askTurn.tool.result?.text ?? ''),
      '账本:这一次是 permission/asked → 人答 allow,bash 才跑',
    )

    process.stdout.write('\n[6/7] ③ 别处切了(另一扇窗 / CLI 走的是同一个契约):药丸跟着变\n')
    let sentAt = Date.now()
    await nextCall(record, 'session', 'configure', { sessionId: coding, set: { yolo: true } })
    await waitFor('药丸跟着变成直接动手', async () => (await readPills(page)).main?.mode === 'direct', 10_000, 10)
    readings.remoteOnMs = Date.now() - sentAt
    sentAt = Date.now()
    await nextCall(record, 'session', 'configure', { sessionId: coding, set: { yolo: false } })
    await waitFor('药丸跟着变回先问我', async () => (await readPills(page)).main?.mode === 'ask', 10_000, 10)
    readings.remoteOffMs = Date.now() - sentAt
    check(true, `别处开 → ${readings.remoteOnMs}ms 跟上;别处关 → ${readings.remoteOffMs}ms 跟上`)

    process.stdout.write('\n[7/7] ④ 线程跟着项目 ⑤ axe\n')
    await ensureOverview(page, `session-row-${project}`)
    await clickTestId(page, `session-row-${project}`)
    await waitFor('项目主聊天的药丸', async () => (await readPills(page)).main?.mode === 'ask', 20_000, 30)
    await clickTestId(page, 'dock-tile-board')
    const showBoard = async () => {
      if (await page.evaluate(() => [...document.querySelectorAll('[data-testid="project-board"]')].some((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0))) return
      await clickTestId(page, 'dock-tile-board')
    }
    const goThread = async () => {
      await showBoard()
      await waitFor('看板上点那个线程', () => page.evaluate((id) => {
        const row = [...document.querySelectorAll(`[data-testid="project-board-row-${id}"]`)].find((el) => !el.closest('[inert]'))
        row?.click()
        return Boolean(row)
      }, thread), 20_000, 30)
      return waitFor('线程输入框里那颗药丸', async () => {
        const pill = (await readPills(page)).main
        return pill?.follows === 'true' ? pill : undefined
      }, 20_000, 30)
    }
    const goProject = async () => {
      await showBoard()
      await clickTestId(page, 'project-board-owner')
      return waitFor('回到项目主聊天', async () => {
        const pill = (await readPills(page)).main
        return pill && pill.follows !== 'true' ? pill : undefined
      }, 20_000, 30)
    }
    const onThread = await goThread()
    check(
      onThread.mode === 'ask' && onThread.disabled === 'true' && isMsg(onThread.text, 'composer.permissionAsk'),
      `线程那颗写项目此刻那一档「${onThread.text}」、aria-disabled、跟着项目`,
    )
    const followTip = await hoverTip(page)
    check(isMsg(followTip, 'composer.permissionFollowsProject'), `悬停:「${followTip}」`)
    await shot(page, '06-thread-follows-tooltip')
    await unhover(page)
    const threadLedger0 = (await ledgerOf(record, thread)).length
    const projectLedger0 = (await ledgerOf(record, project)).length
    const threadClick = await clickPill(page)
    await new Promise((resolve) => setTimeout(resolve, 400))
    check(
      threadClick?.after === 'ask' && (await ledgerOf(record, thread)).length === threadLedger0 && (await ledgerOf(record, project)).length === projectLedger0,
      '点线程那颗:什么都不变,两本账都没多一条记录',
    )
    const refused = await nextCall(record, 'session', 'configure', { sessionId: thread, set: { yolo: true } }).then(() => null, (error) => String(error.message))
    check(Boolean(refused?.includes('YOLO_FOLLOWS_PROJECT')), '契约直接切线程:答 YOLO_FOLLOWS_PROJECT')
    const axePills = async (label) => {
      const axe = await new AxeBuilder({ page })
        .setLegacyMode(true)
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'])
        .include('[data-pane-on] [data-testid="permission-pill"]')
        .analyze()
      check(axe.violations.length === 0, `${label} axe 零违例(过了 ${axe.passes.length} 条规则)`, axe.violations.map((v) => `${v.id}:${v.nodes.map((n) => n.target).join(' ')}`).join(', '))
    }
    await axePills('线程那颗(跟着项目)')

    await goProject()
    const projectClick = await clickPill(page)
    check(projectClick?.after === 'direct', '在项目主聊天的药丸上切成「直接动手」')
    await axePills('主聊天那颗(能切)')
    await waitFor('后端项目账本记了 {yolo: true}、线程的设置跟着项目', async () => {
      const { settings } = await nextCall(record, 'task', 'describe', { id: thread })
      return settings.yolo === true && yoloChanges(await ledgerOf(record, project)).join() === 'true'
    }, 10_000, 30)
    check((await goThread()).mode === 'direct' && !yoloChanges(await ledgerOf(record, thread)).length, '线程那颗跟着变成「直接动手」;后端线程的设置 yolo 为真,记录只记在项目上')
    await shot(page, '07-project-direct-thread-follows')
    await goProject()
    await clickPill(page)
    await waitFor('项目账本又记一条 {yolo: false}', async () => yoloChanges(await ledgerOf(record, project)).join() === 'true,false', 10_000, 30)
    check((await goThread()).mode === 'ask', '切回「先问我」:项目账本又记一条,线程那颗跟着回来')

    check(pageErrors.length === 0, `页面没有未捕获的异常${pageErrors.length ? `:${pageErrors.slice(0, 2).join(' | ')}` : ''}`)
  } finally {
    await run.closeAll()
    process.stdout.write('\n[收尸] 窗、两台后端、临时目录都收了\n')
  }
  process.stdout.write(`\n读数:${JSON.stringify(readings)}\n`)
  process.stdout.write(`\n[gate:next-permission-switch] 绿 —— ${results.length} 条全过\n`)
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-permission-switch] 红 —— ${error?.stack ?? error}\n`)
  process.exit(1)
})
