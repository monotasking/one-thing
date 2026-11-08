#!/usr/bin/env node
/**
 * `gate:next-project` —— 10-25 方案一 · 侧抽屉(交接 U60;比稿 `docs/ui-proposals-2026-10-25.md` 方案一,样例页
 * `docs/ui-proposals-2026-10-25.html` 切到「一」)的离屏真机门。量的是聊天道那三件:聊天标题、主聊天里「开了线程」
 * 那张工具卡、项目会话右边那条能收没的抽屉(状态表在 `src/expose/components/ProjectDrawer.tsx` 文件头)。
 * 新会话列表本身归 `gate:next-sessions`(它的 ⑫ 只留项目行亮点灭那一条,项目视图那一面归这只门)。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商)。预建一个项目与两个线程(甲 卡住、乙 空闲),然后:
 *  ① 打开项目:没记过的项目抽屉开着、停在看板;**挤**形(会话叶 ≥ 892):抽屉宽 = `--side-drawer-w`、左边贴着主聊天、
 *    右边到叶边,主聊天让出这么宽;顶带右端那枚开关按下着、右上角亮点(甲卡住);
 *  ② 收起:开关一点 → 抽屉宽 0、那一条边线透明、整格 inert,主聊天长回整片叶宽;主聊天的 DOM 节点没换;
 *  ③ 开线程显示成工具卡:往项目主聊天发 `!tool thread_open`(指令让新线程自己 `thread_blocked`)→ 主聊天里一张
 *    「开了线程」的卡、一行 T3 线程 · 丙;那一行的状态**就地**跟着变到「卡住」(同一个 DOM 节点);界面没跳走;
 *  ④ 点卡上那一行:抽屉展开并翻到 T3(头「‹ T3 线程 · 丙 ×」、中间是 T3 自己的过程 —— 主聊天交代的那句话、状态块
 *    「卡住 + 原因 + 回复 / 标为完成」);那一行带选中;焦点进了抽屉;主聊天的 DOM 节点没换;
 *  ⑤ 回复:点「回复」焦点进回复框 → 打一句 ↵ → T3 自己的流里多了那句话、后端 T3 不再卡住,看板那一行、卡上那一行
 *    跟着变,状态块收起;
 *  ⑥ Esc 两段:第一下翻回看板(焦点落在 T3 那一行),第二下收起抽屉;
 *  ⑦ 标完成 / 重新打开:开关打开 → 看板上点甲 → 「标为完成」→ 看板那一行换成完成、侧栏项目那一行与开关上的亮点都灭;
 *    「重新打开」→ 甲回到按事实推的状态、状态块收起;
 *  ⑧ 窄会话叶:窗拉到 900 宽 → 抽屉**盖**在主聊天右边(绝对定位、带影子),主聊天一个像素都不让;
 *  ⑨ axe:看板页、线程页、主聊天里那张卡、顶带那枚开关各扫一遍(新面只在新后端下装得出来,所以扫描长在这里);
 *  ⑩ 聊天标题:顶带左边那一格就是名字(13px 半粗、零底色、没有 ⋯),悬停浮出一条淡线;点一下原地变输入框,↵ 落定 →
 *    后端与侧栏那一行都是新名字。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(不碰 `dist/` 与 `dist-electron/`)、屏外档、临时 `--user-data-dir`、
 * 新旧 store 全是临时目录、`file` 档钥匙、假服务商;输入走 `page.evaluate` / CDP(键盘与悬停经 CDP 只进这扇窗,
 * 不动真光标);`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-project [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickTestId,
  createGateRun,
  delay,
  ensureOverview,
  gateArgs,
  nextCall,
  nextGateEnv,
  prepareArtifacts,
  readNextDiscovery,
  waitFor,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null

/* ── 判据这一头(从源码里读,不抄)──────────────────────────────────────────── */

const TOKENS_SRC = readFileSync(path.join(appRoot, 'src/styles/tokens.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')
function tokenPx(name) {
  const hit = new RegExp(`--${name}:\\s*(\\d+(?:\\.\\d+)?)px;`).exec(TOKENS_SRC)
  if (!hit) throw new Error(`tokens.css 里 --${name} 不是 px`)
  return Number(hit[1])
}
const DRAWER_W = tokenPx('side-drawer-w')
const OVERLAY_BELOW = tokenPx('side-drawer-overlay-below')
const LABEL_FS = tokenPx('fs-label')

const DICTS = ['zh', 'en'].map((lang) => readFileSync(path.join(appRoot, `src/i18n/${lang}.ts`), 'utf-8'))
function msg(key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const values = DICTS.map((src) => new RegExp(`'${escaped}':\\s*['"]((?:[^'"\\\\]|\\\\.)*)['"]`).exec(src)?.[1]).filter(Boolean)
  if (values.length !== 2) throw new Error(`字典里读不到 ${key}`)
  return values
}
const isMsg = (text, key) => msg(key).includes((text ?? '').trim())

const results = []
function check(ok, label, detail = '') {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label}${detail ? ` —— ${detail}` : ''}`)
}

async function shot(page, name) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
}

const near = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance
const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const axeDetail = (result) => result.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', ')

/**
 * 看得见的那一片项目会话叶此刻的样子:外框、主聊天、抽屉(开没开、页、几何、算出来的定位与边线)、开关、主聊天里那张卡。
 * 主聊天 = 外框里**不在抽屉里**的那片聊天流。
 */
const readProject = (page) =>
  page.evaluate(() => {
    const round = (n) => Math.round(n * 10) / 10
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height) }
    }
    const frame = [...document.querySelectorAll('[data-session-aside-frame]')].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)
    if (!frame) return null
    const drawer = frame.querySelector('[data-testid="project-drawer"]')
    const streams = [...frame.querySelectorAll('[data-testid="chat-stream"]')]
    const main = streams.find((el) => !el.closest('[data-testid="project-drawer"]')) ?? null
    const thread = drawer?.querySelector('[data-testid="project-drawer-thread"]') ?? null
    const boardPage = drawer?.querySelector('[data-drawer-page="board"]') ?? null
    const style = drawer ? getComputedStyle(drawer) : null
    const toggle = document.querySelector('[data-testid="project-drawer-toggle"]')
    const card = main?.querySelector('[data-testid="thread-tool-card"]') ?? null
    const active = document.activeElement
    return {
      windowWidth: window.innerWidth,
      frame: rect(frame),
      main: rect(main),
      drawer: rect(drawer),
      open: drawer?.hasAttribute('data-open') ?? false,
      inert: drawer?.hasAttribute('inert') ?? false,
      position: style?.position ?? null,
      boxShadow: style?.boxShadow ?? null,
      page: thread && !thread.hasAttribute('inert') ? 'thread' : boardPage && !boardPage.hasAttribute('inert') ? 'board' : null,
      threadId: thread?.getAttribute('data-thread-id') ?? null,
      threadTitle: thread?.querySelector('[data-testid="project-drawer-thread-title"]')?.textContent ?? null,
      threadHead: thread?.querySelector('header')?.textContent ?? null,
      threadMessages: thread ? [...thread.querySelectorAll('[data-message-id]')].map((el) => ({ role: el.getAttribute('data-role'), text: el.textContent ?? '' })) : [],
      state: thread?.querySelector('[data-testid="project-drawer-state"]')?.getAttribute('data-status') ?? null,
      stateBody: thread?.querySelector('[data-testid="project-drawer-state-body"]')?.textContent ?? null,
      toggle: toggle ? { pressed: toggle.getAttribute('aria-pressed'), label: toggle.getAttribute('aria-label') } : null,
      toggleDot: document.querySelector('[data-testid="project-drawer-toggle-dot"]')?.getAttribute('data-light') ?? null,
      card: card
        ? {
            head: card.querySelector('[data-testid="thread-tool-card-head"]')?.textContent ?? '',
            rows: [...card.querySelectorAll('[data-testid^="thread-tool-row-"]')].map((el) => ({
              id: el.getAttribute('data-testid').slice('thread-tool-row-'.length),
              text: el.textContent ?? '',
              status: el.getAttribute('data-status'),
              tone: el.getAttribute('data-tool-tone'),
              current: el.getAttribute('aria-current') === 'true',
            })),
          }
        : null,
      focusInDrawer: Boolean(active && drawer?.contains(active)),
      focusTestId: active?.getAttribute?.('data-testid') ?? active?.closest?.('[data-testid]')?.getAttribute('data-testid') ?? null,
      focusTag: active?.tagName ?? null,
    }
  })

/** 抽屉的看板那一页(挂着就读,不论此刻在不在前面):每行的状态、状态字与细节。 */
const readBoard = (page) =>
  page.evaluate(() => {
    const frame = [...document.querySelectorAll('[data-session-aside-frame]')].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)
    const board = frame?.querySelector('[data-testid="project-drawer"] [data-testid="project-board"]')
    if (!board) return null
    return [...board.querySelectorAll('[data-testid^="project-board-row-"]')].map((row) => {
      const id = row.getAttribute('data-testid').slice('project-board-row-'.length)
      return {
        id,
        status: row.getAttribute('data-status'),
        text: row.querySelector(`[data-testid="project-board-status-${id}"]`)?.textContent ?? '',
        detail: row.querySelector(`[data-testid="project-board-detail-${id}"]`)?.textContent ?? null,
      }
    })
  })

/** 侧栏里项目那一行的亮点(念出来的那句;不亮 = null)。 */
const projectLightOf = (page, projectId) =>
  page.evaluate((id) => {
    const row = [...document.querySelectorAll(`[data-testid="session-row-${id}"]`)].find((el) => !el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])'))
    return row?.querySelector('[role="img"][aria-label]:not([data-row-glyph])')?.getAttribute('aria-label') ?? null
  }, projectId)

/** 点一个看得见的(停靠池里的会话叶也在 DOM 里,但在 `inert` 层里)。 */
async function clickVisible(page, selector) {
  const ok = await page.evaluate((sel) => {
    const el = [...document.querySelectorAll(sel)].find((one) => !one.closest('[inert]') && one.getBoundingClientRect().width > 0)
    if (!(el instanceof HTMLElement)) return false
    el.click()
    return true
  }, selector)
  if (!ok) throw new Error(`点不到看得见的 ${selector}`)
}

/** 给主聊天那片聊天流记一个身份(之后比是不是同一个 DOM 节点)。 */
const stampMainChat = (page) =>
  page.evaluate(() => {
    const frame = [...document.querySelectorAll('[data-session-aside-frame]')].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)
    window.__gateMainChat = [...(frame?.querySelectorAll('[data-testid="chat-stream"]') ?? [])].find((el) => !el.closest('[data-testid="project-drawer"]'))
    return Boolean(window.__gateMainChat)
  })
const mainChatSame = (page) =>
  page.evaluate(() => {
    const frame = [...document.querySelectorAll('[data-session-aside-frame]')].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)
    const now = [...(frame?.querySelectorAll('[data-testid="chat-stream"]') ?? [])].find((el) => !el.closest('[data-testid="project-drawer"]'))
    return Boolean(now) && now === window.__gateMainChat && now.isConnected
  })

/** 窗口改宽(高不动),等渲染层量到。 */
async function setWindowWidth(app, page, width) {
  await app.evaluate(({ BrowserWindow }, w) => {
    const win = BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())
    const [, height] = win.getSize()
    win.setSize(w, height)
  }, width)
  await waitFor(`窗拉到 ${width} 宽`, () => page.evaluate((w) => Math.abs(window.innerWidth - w) <= 1, width), 5000, 20)
}

/** 抽屉的宽这一段过渡放完(宽不再变)。 */
async function settleDrawer(page) {
  let last = null
  await waitFor('抽屉的宽停住', async () => {
    const read = await readProject(page)
    const width = read?.drawer?.width ?? null
    const same = width !== null && width === last
    last = width
    return same ? read : undefined
  }, 5000, 60)
  return readProject(page)
}

async function main() {
  const run = createGateRun()
  try {
    process.stdout.write('\n[1/11] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-project-gate-next-store-')
    const shellStore = await run.tempDir('next-project-gate-shell-store-')
    const userDataDir = await run.tempDir('next-project-gate-udd-')
    const workdir = await run.tempDir('next-project-gate-work-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })

    process.stdout.write('\n[2/11] 预建(独立起一台新后端):一个项目、两个线程;甲卡住\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const make = async (body) => (await nextCall(seeder.record, 'session', 'create', body)).id
    const project = await make({ kind: 'project', title: '项目 · 己', workdir })
    const threadA = await make({ parentSessionId: project, title: '线程 · 甲' })
    const threadB = await make({ parentSessionId: project, title: '线程 · 乙' })
    await nextCall(seeder.record, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    await nextCall(seeder.record, 'session', 'send', { sessionId: threadA, text: `!tool thread_blocked ${JSON.stringify({ reason: '等你决定用哪种存储' })}` })
    await waitFor('甲卡住', async () => (await nextCall(seeder.record, 'threads', 'board', { sessionId: project })).threads.some((t) => t.id === threadA && t.status === 'blocked'), 20_000, 100)
    await seeder.stop()
    check(true, '预建一个项目、两个线程,甲卡住(假服务商的 `!tool thread_blocked`)')

    process.stdout.write('\n[3/11] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)→ 打开项目\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    // 宽窗:会话叶要宽过「盖」的门槛(侧栏占掉一截),挤形才量得到。
    await setWindowWidth(app, page, 1440)
    await ensureOverview(page, `session-row-${project}`)
    await clickTestId(page, `session-row-${project}`)
    const opened = await waitFor('项目会话叶上屏、抽屉的看板两行都到', async () => {
      const read = await readProject(page)
      const board = await readBoard(page)
      return read?.main && read.drawer && board?.length === 2 ? read : undefined
    }, 20_000, 50)
    process.stdout.write(`  会话叶 ${JSON.stringify(opened.frame)}\n`)
    check(opened.frame.width >= OVERLAY_BELOW, `会话叶 ${opened.frame.width} 宽过「盖」的门槛 ${OVERLAY_BELOW}(这一段量的是挤形)`)

    process.stdout.write('\n[4/11] ① 没记过的项目:抽屉开着、停在看板;挤形的几何;开关按下着、右上角亮点\n')
    const squeezed = await settleDrawer(page)
    await shot(page, '01-drawer-open')
    check(squeezed.open && !squeezed.inert && squeezed.page === 'board', '抽屉开着、停在看板那一页', `open=${squeezed.open} page=${squeezed.page}`)
    check(near(squeezed.drawer.width, DRAWER_W), `抽屉宽 = --side-drawer-w ${DRAWER_W}(量到 ${squeezed.drawer.width})`)
    check(
      squeezed.position !== 'absolute' && near(squeezed.drawer.left, squeezed.main.right) && near(squeezed.drawer.right, squeezed.frame.right)
        && near(squeezed.drawer.top, squeezed.main.top) && near(squeezed.drawer.bottom, squeezed.main.bottom),
      '挤形:抽屉左边贴着主聊天、右边到叶边、从顶到底',
      `抽屉 ${JSON.stringify(squeezed.drawer)} · 主聊天 ${JSON.stringify(squeezed.main)}`,
    )
    check(near(squeezed.main.width + squeezed.drawer.width, squeezed.frame.width), '主聊天让出抽屉那么宽')
    const board0 = await readBoard(page)
    check(
      board0[0].id === threadA && board0[0].status === 'blocked' && board0[0].detail === '等你决定用哪种存储' && board0[1].id === threadB && board0[1].status === 'idle',
      '看板:卡住的甲在上(原因原样)、空闲的乙在下',
      JSON.stringify(board0),
    )
    check(squeezed.toggle?.pressed === 'true' && isMsg(squeezed.toggle.label, 'projectView.drawerHide'), `开关按下着、念「${squeezed.toggle?.label}」`)
    check(squeezed.toggleDot === 'attention', `开关右上角亮点(甲卡住,${squeezed.toggleDot})`)
    check(isMsg(await projectLightOf(page, project), 'sessionSidebar.lightAttention'), '侧栏项目那一行也亮点')

    process.stdout.write('\n[5/11] ② 收起:宽 0、零边线、inert;主聊天长回整片叶宽、DOM 节点没换\n')
    check(await stampMainChat(page), '记下主聊天那片聊天流')
    await clickTestId(page, 'project-drawer-toggle')
    const closed = await waitFor('抽屉收到 0 宽', async () => {
      const read = await readProject(page)
      return read && !read.open && read.drawer.width === 0 ? read : undefined
    }, 5000, 20)
    await shot(page, '02-drawer-closed')
    check(closed.inert && /rgba\(0, 0, 0, 0\)|transparent/.test(closed.boxShadow ?? ''), `收着:整格 inert、那一条边线透明(${closed.boxShadow})`)
    check(near(closed.main.width, closed.frame.width), `主聊天长回整片叶宽(${closed.main.width} / ${closed.frame.width})`)
    check(await mainChatSame(page), '主聊天是同一个 DOM 节点(抽屉开合不碰它)')
    check(closed.toggle?.pressed === 'false' && isMsg(closed.toggle.label, 'projectView.drawerShowAttention'), `开关抬起、念「${closed.toggle?.label}」`)

    process.stdout.write('\n[6/11] ③ 开线程显示成工具卡:主聊天发 !tool thread_open → 「开了线程」卡,T3 那一行就地变到卡住\n')
    const openArgs = { title: '线程 · 丙', instructions: `!tool thread_blocked ${JSON.stringify({ reason: '要你定用哪个端口' })}` }
    await nextCall(record, 'session', 'send', { sessionId: project, text: `!tool thread_open ${JSON.stringify(openArgs)}` })
    const threadC = await waitFor('后端多了线程丙', async () => (await nextCall(record, 'threads', 'board', { sessionId: project })).threads.find((t) => t.title === '线程 · 丙')?.id, 20_000, 100)
    const withCard = await waitFor('主聊天里那张卡认出丙', async () => {
      const read = await readProject(page)
      return read?.card?.rows.some((r) => r.id === threadC) ? read : undefined
    }, 20_000, 30)
    check(isMsg(withCard.card.head, 'chat.tool.threads.opened'), `卡的头一行「${withCard.card.head}」`)
    const rowC = withCard.card.rows.find((r) => r.id === threadC)
    check(withCard.card.rows.length === 1 && rowC.text.includes('T3') && rowC.text.includes('线程 · 丙'), `一行:T3 线程 · 丙(${rowC.text})`)
    await page.evaluate((id) => {
      window.__gateCardRow = document.querySelector(`[data-testid="thread-tool-row-${id}"]`)
    }, threadC)
    const blockedRow = await waitFor('卡上丙那一行变到卡住', async () => {
      const read = await readProject(page)
      const one = read?.card?.rows.find((r) => r.id === threadC)
      return one?.status === 'blocked' ? one : undefined
    }, 20_000, 30)
    const blockedWords = msg('projectView.state.blocked').map((word, i) => `${word} · ${msg('projectView.duration.under5')[i]}`)
    check(blockedWords.some((w) => blockedRow.text.includes(w)), `那一行写「卡住 · 时长」(${blockedRow.text})`)
    check(await page.evaluate((id) => document.querySelector(`[data-testid="thread-tool-row-${id}"]`) === window.__gateCardRow, threadC), '那一行是就地变的(同一个 DOM 节点)')
    check(await mainChatSame(page), '主聊天没被换掉(开线程不跳转)')
    await shot(page, '03-thread-card')

    process.stdout.write('\n[7/11] ④ 点卡上那一行:抽屉展开并翻到 T3;选中;焦点进抽屉;主聊天没换\n')
    await clickVisible(page, `[data-testid="thread-tool-row-${threadC}"]`)
    const onThread = await waitFor('抽屉开在丙那一页', async () => {
      const read = await readProject(page)
      return read?.open && read.page === 'thread' && read.threadId === threadC && read.state === 'blocked' && read.threadMessages.length > 0 ? read : undefined
    }, 10_000, 20)
    await settleDrawer(page)
    await shot(page, '04-drawer-thread')
    check(onThread.threadTitle === '线程 · 丙' && onThread.threadHead.includes('T3'), `头「‹ T3 ${onThread.threadTitle} ×」`)
    check(onThread.threadMessages.some((m) => m.role === 'user' && m.text.includes('thread_blocked')), '中间是丙自己的过程(主聊天交代的那句话在流里)', JSON.stringify(onThread.threadMessages.map((m) => m.role)))
    check(onThread.stateBody === '要你定用哪个端口', `状态块:卡住 + 原因「${onThread.stateBody}」`)
    check(onThread.card.rows.find((r) => r.id === threadC)?.current === true, '卡上那一行带选中')
    await waitFor('焦点进了抽屉', async () => (await readProject(page))?.focusInDrawer, 5000, 20)
    check(true, '焦点进了抽屉(打开什么,焦点进什么)')
    check(await mainChatSame(page), '主聊天是同一个 DOM 节点')

    process.stdout.write('\n[8/11] ⑤ 回复:焦点进回复框 → 打一句 ↵ → 丙不再卡住,看板与卡上那一行跟着变\n')
    await clickVisible(page, '[data-testid="project-drawer-reply-focus"]')
    await waitFor('焦点进了回复框', async () => {
      const read = await readProject(page)
      return read?.focusTag === 'INPUT' && read.focusInDrawer
    }, 5000, 20)
    check(true, '点「回复」焦点进回复框')
    await page.keyboard.type('用 8080')
    await page.keyboard.press('Enter')
    await waitFor('丙自己的流里多了那句话', async () => (await readProject(page))?.threadMessages.some((m) => m.role === 'user' && m.text.includes('用 8080')), 10_000, 30)
    check(true, '回复进了丙那条会话(它自己的流里看得到)')
    await waitFor('后端丙不再卡住', async () => (await nextCall(record, 'threads', 'board', { sessionId: project })).threads.find((t) => t.id === threadC)?.status !== 'blocked', 20_000, 100)
    const replied = await waitFor('看板、卡上那一行、状态块跟着变', async () => {
      const read = await readProject(page)
      const board = await readBoard(page)
      const card = read?.card?.rows.find((r) => r.id === threadC)
      const row = board?.find((r) => r.id === threadC)
      return row && row.status !== 'blocked' && card?.status === row.status && read.state === null ? { read, row } : undefined
    }, 20_000, 30)
    check(true, `丙那一行在看板与卡上都换成「${replied.row.text}」,状态块收起`)
    check(isMsg(await projectLightOf(page, project), 'sessionSidebar.lightAttention'), '甲还卡着:侧栏项目那一行照旧亮点')

    process.stdout.write('\n[9/11] ⑥ Esc 两段:翻回看板(焦点落在丙那一行)→ 收起\n')
    await page.keyboard.press('Escape')
    const backOnBoard = await waitFor('翻回看板', async () => {
      const read = await readProject(page)
      return read?.open && read.page === 'board' ? read : undefined
    }, 5000, 20)
    await waitFor('焦点落在丙那一行', async () => (await readProject(page))?.focusTestId === `project-board-row-${threadC}`, 5000, 20)
    check(backOnBoard.open, 'Esc 第一下:翻回看板,焦点落在刚才看的那一行')
    await page.keyboard.press('Escape')
    await waitFor('收起', async () => {
      const read = await readProject(page)
      return read && !read.open && read.drawer.width === 0 ? read : undefined
    }, 5000, 20)
    check(true, 'Esc 第二下:收起抽屉')
    check(await mainChatSame(page), '主聊天是同一个 DOM 节点')

    process.stdout.write('\n[10/11] ⑦ 标完成 / 重新打开(甲)→ 看板与侧栏的亮点跟着变\n')
    await clickTestId(page, 'project-drawer-toggle')
    await waitFor('抽屉开回看板', async () => {
      const read = await readProject(page)
      return read?.open && read.page === 'board' ? read : undefined
    }, 5000, 20)
    await clickVisible(page, `[data-testid="project-board-row-${threadA}"]`)
    await waitFor('翻到甲、卡住的状态块', async () => {
      const read = await readProject(page)
      return read?.threadId === threadA && read.state === 'blocked'
    }, 10_000, 20)
    await clickVisible(page, '[data-testid="project-drawer-done"]')
    const done = await waitFor('甲换成完成、状态块写摘要那一档', async () => {
      const read = await readProject(page)
      const board = await readBoard(page)
      return board?.find((r) => r.id === threadA)?.status === 'completed' && read.state === 'completed' ? board : undefined
    }, 10_000, 20)
    check(done.at(-1).id === threadA, '看板上甲沉到底(完成)', JSON.stringify(done.map((r) => `${r.id}:${r.status}`)))
    await waitFor('侧栏与开关上的亮点灭了', async () => (await projectLightOf(page, project)) === null && (await readProject(page)).toggleDot === null, 10_000, 20)
    check(true, '标完成之后:侧栏项目那一行与开关上的亮点都灭了')
    await shot(page, '05-marked-done')
    await clickVisible(page, '[data-testid="project-drawer-reopen"]')
    const reopened = await waitFor('甲回到按事实推的状态', async () => {
      const read = await readProject(page)
      const row = (await readBoard(page))?.find((r) => r.id === threadA)
      return row && row.status !== 'completed' && read.state === null ? row : undefined
    }, 10_000, 20)
    check(true, `重新打开:甲回到「${reopened.text}」(之前的声明作废),状态块收起`)

    process.stdout.write('\n[11/11] ⑧ 窄会话叶盖住 ⑨ axe ⑩ 聊天标题\n')
    /*
     * 线程页中间那片聊天流是**同一只 `ChatStream`**(消息、工具卡、权限卡),它的 axe 归聊天那几道门(`gate:next-chat`
     * 扫权限卡、`gate:a11y` 扫聊天区);这里扫的是抽屉自己的那几样:头、状态块、回复框。
     */
    const axeDrawerThread = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="project-drawer"]').exclude('[data-testid="project-drawer"] [data-testid="chat-stream"]').withTags(axeTags).analyze()
    check(axeDrawerThread.violations.length === 0, '线程页 axe 零违例', axeDetail(axeDrawerThread))
    await clickVisible(page, '[data-testid="project-drawer-back"]')
    await waitFor('翻回看板', async () => (await readProject(page))?.page === 'board', 5000, 20)
    await delay(300)
    const axeBoard = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="project-drawer"]').withTags(axeTags).analyze()
    check(axeBoard.violations.length === 0, '看板页 axe 零违例', axeDetail(axeBoard))
    const axeCard = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="thread-tool-card"]').include('[data-testid="project-drawer-toggle"]').withTags(axeTags).analyze()
    check(axeCard.violations.length === 0, '主聊天里那张卡与顶带那枚开关 axe 零违例', axeDetail(axeCard))

    const wide = await readProject(page)
    await setWindowWidth(app, page, 900)
    const narrow = await settleDrawer(page)
    await shot(page, '06-narrow-overlay')
    process.stdout.write(`  900 宽:会话叶 ${JSON.stringify(narrow.frame)} · 抽屉 ${JSON.stringify(narrow.drawer)} · 主聊天 ${JSON.stringify(narrow.main)}\n`)
    check(narrow.frame.width < OVERLAY_BELOW, `会话叶 ${narrow.frame.width} 窄过门槛 ${OVERLAY_BELOW}`)
    check(narrow.position === 'absolute' && narrow.open && near(narrow.drawer.width, DRAWER_W), `盖住形:抽屉绝对定位、宽照旧 ${DRAWER_W}`)
    check(near(narrow.main.width, narrow.frame.width) && near(narrow.drawer.right, narrow.frame.right), '主聊天一个像素都不让(整片叶宽),抽屉压在它右边')
    check(/rgba\(\d+, \d+, \d+, 0\.[1-9]\d*\) 0px \d+px \d+px/.test(narrow.boxShadow ?? ''), `带影子(${narrow.boxShadow})`)
    await setWindowWidth(app, page, wide.windowWidth)
    check(await mainChatSame(page), '窗宽来回之后主聊天还是同一个 DOM 节点')

    // ⑩ 聊天标题:顶带左边那一格(会话的身份格)。
    const readTitle = () =>
      page.evaluate(() => {
        const tab = document.querySelector('[data-testid="topbar-tabs"] [role="tab"][aria-selected="true"]')
        const label = tab?.querySelector('span span:last-child, span > span') ?? null
        const named = [...(tab?.querySelectorAll('span') ?? [])].find((el) => el.children.length === 0 && (el.textContent ?? '').trim()) ?? label
        const style = named ? getComputedStyle(named) : null
        const tabStyle = tab ? getComputedStyle(tab) : null
        return {
          renamable: tab?.hasAttribute('data-tab-renamable') ?? false,
          more: document.querySelectorAll('[data-tab-more]').length,
          text: named?.textContent ?? '',
          fontSize: style?.fontSize ?? null,
          fontWeight: style?.fontWeight ?? null,
          underline: style?.textDecorationColor ?? null,
          background: tabStyle?.backgroundColor ?? null,
          rect: tab ? (() => { const r = tab.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })() : null,
        }
      })
    const title0 = await readTitle()
    check(title0.renamable && title0.more === 0 && title0.text === '项目 · 己', `顶带左边就是名字「${title0.text}」,没有 ⋯`)
    check(title0.fontSize === `${LABEL_FS}px` && Number(title0.fontWeight) >= 600, `13px 半粗(${title0.fontSize} / ${title0.fontWeight})`)
    check(/rgba\(0, 0, 0, 0\)|transparent/.test(title0.background ?? ''), `零底色(${title0.background})`)
    await page.mouse.move(title0.rect.x, title0.rect.y)
    const hovered = await waitFor('悬停浮出一条淡线', async () => {
      const read = await readTitle()
      return read.underline && !/rgba\(0, 0, 0, 0\)/.test(read.underline) ? read : undefined
    }, 3000, 30)
    check(true, `悬停时名字下面那条线有了颜色(${title0.underline} → ${hovered.underline})`)
    await page.evaluate(() => {
      const tab = document.querySelector('[data-testid="topbar-tabs"] [role="tab"][aria-selected="true"]')
      tab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
      tab.click()
    })
    await waitFor('原地改名框出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="tab-rename-input"]'))), 5000, 20)
    check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'tab-rename-input'), '点一下名字:原地变输入框、焦点在框里')
    // 框一挂上就全选了原名(`ui/inline-edit`),直接打就是换掉它。
    await page.keyboard.type('项目 · 己(改过)')
    await page.keyboard.press('Enter')
    await waitFor('后端记下新名字', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => c.id === project)?.title === '项目 · 己(改过)', 10_000, 50)
    await waitFor('顶带与侧栏那一行都换了字', async () => {
      const title = await readTitle()
      const row = await page.evaluate((id) => [...document.querySelectorAll(`[data-testid="session-row-${id}"]`)].find((el) => !el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])'))?.textContent ?? '', project)
      return title.text === '项目 · 己(改过)' && row.includes('项目 · 己(改过)')
    }, 10_000, 30)
    check(true, '↵ 落定:后端、顶带、侧栏那一行都是新名字')
    await shot(page, '07-renamed')

    check(pageErrors.length === 0, `页面没有未捕获的异常${pageErrors.length ? `:${pageErrors.slice(0, 2).join(' | ')}` : ''}`)
  } finally {
    await run.closeAll()
    process.stdout.write('\n[收尸] 窗、两台后端、临时目录都收了\n')
  }
  process.stdout.write(`\n[gate:next-project] 绿 —— ${results.length} 条全过\n`)
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-project] 红 —— ${error?.stack ?? error}\n`)
  process.exit(1)
})
