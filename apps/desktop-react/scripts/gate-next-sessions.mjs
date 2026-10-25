#!/usr/bin/env node
/**
 * `gate:next-sessions` —— S4-b 笔 5「新会话列表」的离屏真机门(正本 `docs/design/rewrite-2026-10/desktop-data-layer.md`
 * §5、§6「笔 5」,交接 U58;体例照 `gate-sessions.mjs`,拉起与收尸用 `scripts/lib/next-desktop-harness.mjs`)。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商),会话总览这块瓦画新会话列表:
 *  ① 檐上「聊天 | 编程」两格:坐在左架子的檐上、红绿灯右边、与灯同一条中线;
 *  ② 聊天模式按日期分节:置顶 / 今天 / 昨天 / 更早(夹具里改过账本时刻的几条落进对的节),只列聊天会话;
 *  ③ 那条竖线:导航行与每一条会话行的图标列**中心**落在红灯中心那条线上、标题只有一条起笔线、节名从图标列左缘起
 *    (`gate:sessions` ① 的量法,数从 tokens.css 与 electron/main.ts 里现读);
 *  ④ 切到编程:按工作目录分组(手动加的空目录也成组、组里一行「在这里开始一个会话」),组里置顶的在最上;
 *    项目是它目录组里的一行(看板字形),线程不进侧栏;**两种模式各记各的上次打开**(切回聊天,聊天区回到刚才那条);
 *  ⑤ 项目行亮点:往项目的线程里发 `!tool thread_blocked`(假服务商的指令)→ 线程卡住 → 项目那一行亮一颗点
 *    (`threads.status` 信号到),组收起时组头替它亮;
 *  ⑥ 添加目录:系统选目录对话框在**主进程**里换成一只答固定路径的假函数(不真弹对话框),点「添加目录…」→ 新的
 *    一组接在最后、后端的清单里有它;
 *  ⑦ 在目录下新建:点那一组组头的「+」→ 后端多一条带这个工作目录的编程会话、它进了那一组、聊天区换成它;
 *    「新编程会话…」→ 选目录对话框 → 选一个列表里的目录 → 开始;
 *  ⑧ 会话行菜单:改名(原地改名框)/ 置顶 / 归档 / 删除(确认框)各一遍,每一步回头问后端;
 *  ⑨ 组头菜单「从列表移除」→ 那一组不见了、后端清单里也没了(会话不删);
 *  ⑩ 键盘:焦点进树,↓ 走到第一行,↵ 打开;
 *  ⑪ axe:两种模式的列表与选目录对话框各扫一遍(新面只在新后端下装得出来,`gate:a11y` 起的是旧后端,所以扫描长在这里);
 *  ⑫ 项目视图(笔 5b):项目有两个线程、一个卡住 → 打开项目,看板是聊天右边一列(从顶到底、输入框不伸进去,宽按
 *    `--project-board-w` 的夹子;窗拉到 900 宽时夹到下限)、两行(卡住的在上,状态字与原因对);点卡住那一行 → 进线程,
 *    顶上一条「← 项目名 | T1 标题」、右边是卡住;点「← 项目名」→ 回到项目、看板还在;经 `threads.setStatus` 把线程标成
 *    完成(界面上没有这个入口,样例页也没有,门直接调后端;假服务商的单行 `!tool` 一条会话只认一次,⑤ 已经用掉了)→
 *    看板那一行**就地**换成完成(同一个 DOM 节点、沉到底)、项目那一行的亮点灭;看板与顶带各扫一遍 axe。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(不碰 `dist/` 与 `dist-electron/`)、屏外档、临时 `--user-data-dir`、
 * 新旧 store 全是临时目录、`file` 档钥匙、假服务商;输入只走 `page.evaluate` / CDP;`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-sessions [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 * 构建目录缺省与 `gate:next-chat` 同一个;`--shots` 给了就把每一步的截图存过去(看样子用,不判)。
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickTestId,
  createGateRun,
  delay,
  ensureOverview,
  gateArgs,
  hasTestId,
  nextCall,
  nextGateEnv,
  prepareArtifacts,
  readNextDiscovery,
  readPaneMessages,
  waitFor,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null

/* ── 判据这一头(从源码里读,不抄 —— `gate-sessions.mjs` 同一条规矩)────────────── */

const TOKENS_SRC = readFileSync(path.join(appRoot, 'src/styles/tokens.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')
const MAIN_SRC = readFileSync(path.join(appRoot, 'electron/main.ts'), 'utf-8')
function token(name, depth = 0) {
  const hit = new RegExp(`--${name}:\\s*([^;]+);`).exec(TOKENS_SRC)
  if (!hit) throw new Error(`tokens.css 里没有 --${name}`)
  const raw = hit[1].trim()
  const px = /^(\d+(?:\.\d+)?)px$/.exec(raw)
  if (px) return Number(px[1])
  const alias = /^var\(--([\w-]+)\)$/.exec(raw)
  if (alias && depth < 4) return token(alias[1], depth + 1)
  throw new Error(`--${name} 读不成 px:${raw}`)
}
const CONTENT_LEAD_LEFT = token('content-lead-left')
const GLYPH_W = token('expose-glyph-w')
const ROW_GAP = token('expose-row-gap-inline')
const TRAFFIC_LEAD = token('titlebar-traffic-w')
const TOPBAR_H = token('topbar-h')
const TRAFFIC_X = Number(/trafficLightPosition: \{ x: (\d+)/.exec(MAIN_SRC)?.[1] ?? NaN)
const TRAFFIC_LIGHT_RADIUS = 6

/**
 * 一句界面文案在中英两份字典里的写法(壳按系统语言选一份,门两份都认)。从字典源文本里现读,不抄。
 */
const DICTS = ['zh', 'en'].map((lang) => readFileSync(path.join(appRoot, `src/i18n/${lang}.ts`), 'utf-8'))
function msg(key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const values = DICTS.map((src) => new RegExp(`'${escaped}':\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(src)?.[1]).filter(Boolean)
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

/**
 * 把一条会话账本里每条记录的时刻往前挪 `ms`(后端停着的时候改;改完删掉索引,后端起来时整本重扫)。
 * 只为把几条会话放进「昨天 / 更早」那几节 —— 门里没有别的办法让后端记下一个过去的时刻。
 */
function shiftLedger(store, sessionId, ms) {
  const file = path.join(store, 'sessions', sessionId, 'ledger.jsonl')
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const shifted = lines.map((line) => {
    const record = JSON.parse(line)
    record.time -= ms
    return JSON.stringify(record)
  })
  writeFileSync(file, `${shifted.join('\n')}\n`)
}

/** 一天里的「此刻」往前挪整 n 天,但落在那一天的中午(避开午夜前后,日子不会算错)。 */
function shiftToNoonDaysAgo(days) {
  const now = new Date()
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12, 0, 0)
  return now.getTime() - target.getTime()
}

async function shot(page, name) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
}

/** 屏上那张列表此刻的样子:模式、各节(头 + 行)、哪一行选中。只读看得见的那一张(不在 inert 里的)。 */
const readList = (page) =>
  page.evaluate(() => {
    const root = document.querySelector('[data-testid="session-sidebar"]')
    if (!root) return null
    const list = [...root.querySelectorAll('[data-testid^="session-sidebar-list-"]')].find((el) => !el.closest('[inert]') && !el.hasAttribute('inert'))
    const sections = [...(list?.querySelectorAll('[data-section-id]') ?? [])].map((head) => {
      const section = head.parentElement
      const rows = [...(section?.querySelectorAll('[role="treeitem"][data-session-id]') ?? [])].map((row) => ({
        id: row.getAttribute('data-session-id'),
        testId: row.getAttribute('data-testid'),
        title: row.querySelector('span')?.textContent ?? '',
        glyph: row.querySelector('[data-row-glyph]')?.getAttribute('data-row-glyph') ?? null,
        mark: row.querySelector('[data-row-glyph][role="img"]')?.getAttribute('aria-label') ?? null,
        light: row.querySelector('[role="img"][aria-label]:not([data-row-glyph])')?.getAttribute('aria-label') ?? null,
        selected: row.getAttribute('aria-selected') === 'true',
      }))
      return {
        id: head.getAttribute('data-section-id'),
        label: head.querySelector('span')?.textContent ?? '',
        expanded: head.getAttribute('aria-expanded') === 'true',
        light: head.querySelector('[role="img"]')?.getAttribute('aria-label') ?? null,
        rows,
      }
    })
    return { mode: root.getAttribute('data-mode'), list: list?.getAttribute('data-testid') ?? null, sections }
  })

const rowIdsOf = (list) => (list?.sections ?? []).flatMap((s) => s.rows.map((r) => r.id).filter(Boolean))

/** 点一格模式(JS 点击;两格是 `ui/Tabs` 的 tab)。 */
async function clickMode(page, mode) {
  const ok = await page.evaluate((id) => {
    const tab = document.querySelector(`[data-testid="session-mode-tabs"] [role="tab"][data-tab-id="${id}"]`)
    if (!(tab instanceof HTMLElement)) return false
    tab.click()
    return true
  }, mode)
  if (!ok) throw new Error(`点不到模式那一格:${mode}`)
  await waitFor(`列表换成 ${mode}`, async () => (await readList(page))?.mode === mode, 5000, 20)
}

/** 在一行上开它的动作表(点 ⋯),再点表里那一项(`key` 是字典键,中英两份都认)。 */
async function rowMenu(page, sessionId, key) {
  await clickTestId(page, `session-row-menu-${sessionId}`)
  await waitFor('动作表开出来', () => page.evaluate(() => Boolean(document.querySelector('[role="menu"]'))), 5000, 20)
  await clickMenuItem(page, key)
}

async function clickMenuItem(page, key) {
  const ok = await page.evaluate((labels) => {
    const item = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((el) => labels.includes((el.textContent ?? '').trim()))
    if (!(item instanceof HTMLElement)) return false
    item.click()
    return true
  }, msg(key))
  if (!ok) throw new Error(`菜单里没有「${msg(key).join(' / ')}」`)
}

async function menuItem(page, key) {
  await waitFor('菜单开出来', () => page.evaluate(() => Boolean(document.querySelector('[role="menu"]'))), 5000, 20)
  await clickMenuItem(page, key)
}

/** 那条竖线(`gate:sessions` ① 的量法,只量可见那张列表 + 导航行 + 檐上两格)。 */
const measureLead = (page) =>
  page.evaluate(() => {
    const shelf = document.querySelector('[data-shelf="left"]')
    if (!shelf) return { error: '左架子不在 DOM 里' }
    const clip = shelf.getBoundingClientRect()
    const round = (n) => Math.round(n * 10) / 10
    const visible = (el) => {
      if (el.closest('[inert]')) return false
      const st = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0 && r.top >= clip.top && r.bottom <= clip.bottom
    }
    const centerX = (el) => {
      const r = el.getBoundingClientRect()
      return round(r.left + r.width / 2)
    }
    const navIcons = [...shelf.querySelectorAll('[data-testid="expose-new-session"] > svg:first-child, [data-testid="expose-new-coding-session"] > svg:first-child, [data-testid="expose-search-row"] > svg:first-child, [data-testid="session-sidebar-add-dir"] > svg:first-child')]
      .filter(visible)
      .map(centerX)
    const rows = [...shelf.querySelectorAll('[data-testid^="session-row-"][role="treeitem"]')].filter(visible)
    const rowIcons = rows.map((row) => row.querySelector('[data-row-glyph]')).filter(Boolean).map(centerX)
    const titleLefts = [
      ...new Set([
        ...rows.map((row) => row.querySelector(':scope > span')).filter(Boolean).map((el) => round(el.getBoundingClientRect().left)),
        ...[...shelf.querySelectorAll('[data-testid="expose-new-session"] > span, [data-testid="expose-new-coding-session"] > span, [data-testid="expose-search-row"] > span')]
          .filter(visible)
          .map((el) => round(el.getBoundingClientRect().left)),
      ]),
    ]
    const headLabels = [...shelf.querySelectorAll('[data-section-id] > span:first-child')].filter(visible).map((el) => round(el.getBoundingClientRect().left))
    const tab = shelf.querySelector('[data-testid="session-mode-tabs"] [role="tab"]')
    const tabRect = tab?.getBoundingClientRect() ?? null
    const tabLabel = tab?.querySelector('span span, span')?.getBoundingClientRect() ?? null
    return {
      shelfLeft: round(clip.left),
      shelfTop: round(clip.top),
      navIcons,
      rowIcons,
      rowCount: rows.length,
      titleLefts,
      headLabels: [...new Set(headLabels)],
      tabInChrome: Boolean(tab?.closest('[data-pane-chrome]')),
      tabLeft: tabRect ? round(tabRect.left) : null,
      tabCenterY: tabRect ? round(tabRect.top + tabRect.height / 2) : null,
      tabLabelCenterY: tabLabel ? round(tabLabel.top + tabLabel.height / 2) : null,
    }
  })

/** 看得见的那一个(停靠池里的会话叶也在 DOM 里,但在 `inert` 层里)。 */
async function clickVisibleTestId(page, testId) {
  const ok = await page.evaluate((id) => {
    const el = [...document.querySelectorAll(`[data-testid="${id}"]`)].find((one) => !one.closest('[inert]') && one.getBoundingClientRect().width > 0)
    if (!(el instanceof HTMLElement)) return false
    el.click()
    return true
  }, testId)
  if (!ok) throw new Error(`点不到看得见的 [data-testid="${testId}"]`)
}

/** 屏上那张看板(看得见的那一张):每行的状态、要不要人处理、状态字、细节与整行的字。 */
const readBoard = (page) =>
  page.evaluate(() => {
    const board = [...document.querySelectorAll('[data-testid="project-board"]')].find((el) => !el.closest('[inert]'))
    if (!board) return null
    const rows = [...board.querySelectorAll('[data-testid^="project-board-row-"]')].map((row) => {
      const id = row.getAttribute('data-testid').slice('project-board-row-'.length)
      return {
        id,
        status: row.getAttribute('data-status'),
        attn: row.hasAttribute('data-attn'),
        text: row.querySelector(`[data-testid="project-board-status-${id}"]`)?.textContent ?? '',
        detail: row.querySelector(`[data-testid="project-board-detail-${id}"]`)?.textContent ?? null,
        label: row.textContent ?? '',
      }
    })
    return { rows }
  })

/** 项目视图的几何(看得见的那一片会话叶):外框、聊天区、输入框、看板、线程顶带,与顶带上的字。 */
const measureProjectView = (page) =>
  page.evaluate(() => {
    const round = (n) => Math.round(n * 10) / 10
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height) }
    }
    const frame = [...document.querySelectorAll('[data-session-aside-frame]')].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)
    if (!frame) return null
    const board = frame.querySelector('[data-testid="project-board"]')
    const band = frame.querySelector('[data-testid="thread-band"]')
    const dock = frame.querySelector('[data-composer-dock]')
    return {
      windowWidth: window.innerWidth,
      frame: rect(frame),
      chat: rect(dock?.parentElement ?? null),
      composer: rect(dock),
      board: rect(board),
      rowWidth: board ? round(board.parentElement.getBoundingClientRect().width) : null,
      band: rect(band),
      bandText: band
        ? {
            back: band.querySelector('[data-testid="thread-band-back"]')?.textContent ?? '',
            title: band.querySelector('[data-testid="thread-band-title"]')?.textContent ?? '',
            status: band.querySelector('[data-testid="thread-band-status"]')?.getAttribute('data-status') ?? null,
            statusText: band.querySelector('[data-testid="thread-band-status"]')?.textContent ?? '',
          }
        : null,
    }
  })

async function main() {
  const run = createGateRun()
  try {
    process.stdout.write('\n[1/12] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-sessions-gate-next-store-')
    const shellStore = await run.tempDir('next-sessions-gate-shell-store-')
    const userDataDir = await run.tempDir('next-sessions-gate-udd-')
    const dirA = await run.tempDir('next-sessions-gate-alpha-')
    const dirB = await run.tempDir('next-sessions-gate-beta-')
    const dirEmpty = await run.tempDir('next-sessions-gate-empty-')
    const dirAdded = await run.tempDir('next-sessions-gate-added-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })

    process.stdout.write('\n[2/12] 预建(独立起一台新后端,建完停掉;再把几条会话的账本时刻往前挪,放进「昨天 / 更早」)\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const make = async (body) => (await nextCall(seeder.record, 'session', 'create', body)).id
    const chatToday = await make({ title: '今天 · 甲' })
    const chatToday2 = await make({ title: '今天 · 乙' })
    const chatYesterday = await make({ title: '昨天 · 丙' })
    const chatOlder = await make({ title: '更早 · 丁' })
    const chatPinned = await make({ title: '置顶 · 戊' })
    await nextCall(seeder.record, 'session', 'pin', { sessionId: chatPinned, pinned: true })
    const codeA1 = await make({ title: '编程 · 一', workdir: dirA })
    const codeA2 = await make({ title: '编程 · 二(置顶)', workdir: dirA })
    await nextCall(seeder.record, 'session', 'pin', { sessionId: codeA2, pinned: true })
    const codeA3 = await make({ title: '编程 · 三', workdir: dirA })
    const project = await make({ kind: 'project', title: '项目 · 己', workdir: dirB })
    const thread = await make({ parentSessionId: project, title: '线程 · 甲' })
    const thread2 = await make({ parentSessionId: project, title: '线程 · 乙' })
    await nextCall(seeder.record, 'workspace', 'addCodingDir', { path: dirEmpty })
    await nextCall(seeder.record, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    await seeder.stop()
    shiftLedger(nextStore, chatYesterday, shiftToNoonDaysAgo(1))
    shiftLedger(nextStore, chatOlder, shiftToNoonDaysAgo(12))
    shiftLedger(nextStore, chatPinned, shiftToNoonDaysAgo(3))
    // 编程会话的先后:一最早、三最近(组里置顶的二仍在最上)。
    shiftLedger(nextStore, codeA1, 2 * 60 * 60 * 1000)
    rmSync(path.join(nextStore, 'sessions-index.json'), { force: true })
    check(readdirSync(path.join(nextStore, 'sessions')).length === 11, '预建 11 条会话(5 聊天、3 编程、1 项目 + 它的 2 个线程)与 1 个手动加的空目录')

    process.stdout.write('\n[3/12] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)→ 叫出会话总览\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await ensureOverview(page, `session-row-${chatToday}`)
    await waitFor('第一页上屏、所有页拉齐', () => page.evaluate(() => performance.getEntriesByName('session-sidebar:all-pages').length > 0), 20_000)
    await shot(page, '01-chat')

    process.stdout.write('\n[4/12] ① 檐上「聊天 | 编程」 ② 聊天模式按日期分节\n')
    const chat = await readList(page)
    check(chat.mode === 'chat', `缺省是聊天模式(${chat.mode})`)
    check(
      JSON.stringify(chat.sections.map((s) => s.id)) === JSON.stringify(['chat:pinned', 'chat:today', 'chat:yesterday', 'chat:earlier']),
      '四节依次是 置顶 / 今天 / 昨天 / 更早',
      chat.sections.map((s) => `${s.id}「${s.label}」`).join(' '),
    )
    const sectionRows = Object.fromEntries(chat.sections.map((s) => [s.id, s.rows.map((r) => r.id)]))
    check(
      JSON.stringify(sectionRows['chat:pinned']) === JSON.stringify([chatPinned])
        && sectionRows['chat:today'].includes(chatToday) && sectionRows['chat:today'].includes(chatToday2)
        && JSON.stringify(sectionRows['chat:yesterday']) === JSON.stringify([chatYesterday])
        && JSON.stringify(sectionRows['chat:earlier']) === JSON.stringify([chatOlder]),
      '每一条落在对的节里(置顶的只进置顶节)',
      JSON.stringify(sectionRows),
    )
    const chatIds = rowIdsOf(chat)
    check(![codeA1, codeA2, codeA3, project, thread, thread2].some((id) => chatIds.includes(id)), '编程会话、项目、线程都不进聊天模式')
    check(chat.sections.every((s) => s.rows.every((r) => r.glyph === 'none')), '聊天行都是最弱那一档的气泡字形')

    process.stdout.write('\n[5/12] ③ 那条竖线(红灯中心 = 图标列中心;一条文字起笔线;檐上两格与灯同一条中线)\n')
    check(CONTENT_LEAD_LEFT === TRAFFIC_X + TRAFFIC_LIGHT_RADIUS, `判据两处同源:--content-lead-left ${CONTENT_LEAD_LEFT} = trafficLightPosition.x ${TRAFFIC_X} + ${TRAFFIC_LIGHT_RADIUS}`)
    const leadChat = await measureLead(page)
    const line = leadChat.shelfLeft + CONTENT_LEAD_LEFT
    process.stdout.write(`  架子左缘 ${leadChat.shelfLeft} · 线 ${line} · 导航图标 ${JSON.stringify(leadChat.navIcons)} · 行图标 ${JSON.stringify([...new Set(leadChat.rowIcons)])}(${leadChat.rowCount} 行)· 标题起笔 ${JSON.stringify(leadChat.titleLefts)} · 节名 ${JSON.stringify(leadChat.headLabels)}\n`)
    check(leadChat.navIcons.length >= 2 && leadChat.navIcons.every((c) => Math.abs(c - line) <= 1), `导航行的图标中心都在线上(${line})`)
    check(leadChat.rowIcons.length === leadChat.rowCount && leadChat.rowCount >= 5 && leadChat.rowIcons.every((c) => Math.abs(c - line) <= 1), '每一条会话行的图标列中心都在线上')
    const wantTitle = line + GLYPH_W / 2 + ROW_GAP
    check(leadChat.titleLefts.length === 1 && Math.abs(leadChat.titleLefts[0] - wantTitle) <= 1, `标题与导航行的字只有一条起笔线 = ${wantTitle}`, JSON.stringify(leadChat.titleLefts))
    check(leadChat.headLabels.length === 1 && Math.abs(leadChat.headLabels[0] - (line - GLYPH_W / 2)) <= 1, `节名从图标列左缘(线 − ${GLYPH_W / 2})起`, JSON.stringify(leadChat.headLabels))
    check(leadChat.tabInChrome && leadChat.shelfTop === 0, '「聊天 | 编程」坐在左架子的檐上(侧栏通顶)')
    check(leadChat.tabLeft !== null && leadChat.tabLeft >= leadChat.shelfLeft + TRAFFIC_LEAD - 1, `两格在红绿灯让位之后(左缘 ${leadChat.tabLeft} ≥ ${leadChat.shelfLeft + TRAFFIC_LEAD})`)
    check(leadChat.tabCenterY !== null && Math.abs(leadChat.tabCenterY - TOPBAR_H / 2) <= 1, `两格与红绿灯同一条中线(y ${leadChat.tabCenterY} vs ${TOPBAR_H / 2})`)

    process.stdout.write('\n[6/12] ④ 切到编程:按工作目录分组、置顶在组首、项目一行、线程不进;两种模式各记各的上次打开\n')
    await clickTestId(page, `session-row-${chatToday}`)
    await waitFor('聊天区换成「今天 · 甲」', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === chatToday && r.selected)))
    await clickMode(page, 'coding')
    await waitFor('三组都在', async () => (await readList(page)).sections.length >= 3, 10_000)
    await shot(page, '02-coding')
    const codingList = await readList(page)
    const dirOf = (id) => id.slice('dir:'.length)
    check(
      JSON.stringify(codingList.sections.map((s) => dirOf(s.id))) === JSON.stringify([dirA, dirB, dirEmpty].map((d) => d.replace(/\/+$/, ''))),
      '一个目录一组,先后是进列表的先后(alpha / beta / 手动加的空目录)',
      codingList.sections.map((s) => `${s.label}`).join(' · '),
    )
    check(codingList.sections.every((s) => s.label === path.basename(dirOf(s.id))), '组头只写目录名')
    const alphaRows = codingList.sections[0].rows
    check(JSON.stringify(alphaRows.map((r) => r.id)) === JSON.stringify([codeA2, codeA3, codeA1]), '组里置顶的在最上,其余按最近活动', alphaRows.map((r) => r.title).join(' / '))
    check(alphaRows[0].glyph === 'mark' && alphaRows[1].glyph === 'none', '置顶的编程会话换成深一档的图钉字形,其余是提示符')
    const betaRows = codingList.sections[1].rows
    check(betaRows.length === 1 && betaRows[0].id === project && isMsg(betaRows[0].mark, 'sessionSidebar.projectMark'), '项目是它目录组里的一行(看板字形,念「项目」);线程不进侧栏', JSON.stringify(betaRows))
    check(![thread, thread2].some((id) => rowIdsOf(codingList).includes(id)), '线程不在编程列表里')
    const emptyRows = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="session-row-action-start:"]')].map((el) => el.textContent?.trim()))
    check(codingList.sections[2].rows.length === 0 && emptyRows.length === 1 && isMsg(emptyRows[0], 'sessionSidebar.startHere'), '空目录组下一行「在这里开始一个会话」')
    await clickTestId(page, `session-row-${codeA1}`)
    await waitFor('聊天区换成「编程 · 一」', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === codeA1 && r.selected)))
    await clickMode(page, 'chat')
    await waitFor('切回聊天,聊天区回到上次打开的「今天 · 甲」', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === chatToday && r.selected)), 10_000)
    await clickMode(page, 'coding')
    await waitFor('再切回编程,回到「编程 · 一」', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === codeA1 && r.selected)), 10_000)
    check(true, '两种模式各记各的上次打开(聊天 ⇄ 编程来回各回到自己那一条)')

    process.stdout.write('\n[7/12] ⑤ 项目行亮点:线程发 !tool thread_blocked → 卡住 → 项目那一行亮点;组收起时组头替它亮\n')
    check((await readList(page)).sections[1].rows[0].light === null, '线程卡住之前项目那一行不亮')
    await nextCall(record, 'session', 'send', { sessionId: thread, text: `!tool thread_blocked ${JSON.stringify({ reason: '等你决定用哪种存储' })}` })
    await waitFor('后端看板上线程是 blocked', async () => (await nextCall(record, 'threads', 'board', { sessionId: project })).threads.some((t) => t.status === 'blocked'), 20_000, 100)
    const lit = await waitFor('项目那一行亮点', async () => (await readList(page)).sections[1].rows[0].light, 10_000, 20)
    check(isMsg(lit, 'sessionSidebar.lightAttention'), `项目那一行亮一颗点(念「${lit}」)`)
    await page.evaluate((id) => document.querySelector(`[data-section-id="${id}"]`)?.click(), `dir:${dirB}`)
    const headLit = await waitFor('组收起后组头亮点', async () => (await readList(page)).sections[1].light, 5000, 20)
    check(isMsg(headLit, 'sessionSidebar.groupLight'), `组收起时组头替项目亮(念「${headLit}」)`)
    await shot(page, '03-project-light')
    await page.evaluate((id) => document.querySelector(`[data-section-id="${id}"]`)?.click(), `dir:${dirB}`)

    process.stdout.write('\n[8/12] ⑥ 添加目录(系统对话框在主进程里换成假的)⑦ 在目录下新建\n')
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] })
    }, dirAdded)
    await clickTestId(page, 'session-sidebar-add-dir')
    const afterAdd = await waitFor('新的一组出现', async () => {
      const list = await readList(page)
      return list.sections.some((s) => dirOf(s.id) === dirAdded) ? list : undefined
    }, 10_000, 20)
    check(dirOf(afterAdd.sections.at(-1).id) === dirAdded, '新加的一组接在最后', afterAdd.sections.map((s) => s.label).join(' · '))
    const dirsAfterAdd = (await nextCall(record, 'workspace', 'codingDirs', {})).items.map((d) => d.path)
    check(dirsAfterAdd.includes(dirAdded), '后端的清单里有它')
    const before = new Set((await nextCall(record, 'session', 'list', {})).items.map((c) => c.id))
    await clickTestId(page, `dir-head-new-${dirAdded}`)
    const created = await waitFor('后端多一条编程会话', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => !before.has(c.id)), 10_000, 50)
    check(created.kind === 'coding' && created.workdir === dirAdded, `点组头的「+」建出一条编程会话,工作目录是那个目录(${created.workdir})`)
    await waitFor('它进了那一组、选中了', async () => (await readList(page)).sections.find((s) => dirOf(s.id) === dirAdded)?.rows.some((r) => r.id === created.id && r.selected), 10_000, 20)
    check((await readPaneMessages(page)).length === 0, '聊天区换成了它(空的)')
    const before2 = new Set((await nextCall(record, 'session', 'list', {})).items.map((c) => c.id))
    await clickTestId(page, 'expose-new-coding-session')
    await waitFor('选目录对话框开出来', () => hasTestId(page, 'coding-dir-dialog'), 5000, 20)
    // 进场动画(遮罩与面板的淡入)放完再扫 —— 半透明那几帧里 axe 量到的是混过底色的字,对比度会假红。
    await waitFor('对话框进场动画放完', () => page.evaluate(() => (document.querySelector('[data-testid="dialog-scrim"]')?.getAnimations({ subtree: true }) ?? []).every((a) => a.playState !== 'running')), 5000, 20)
    await shot(page, '04-new-coding-dialog')
    const axeDialog = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-testid="coding-dir-dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    check(axeDialog.violations.length === 0, '选目录对话框 axe 零违例', axeDialog.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', '))
    await clickTestId(page, `coding-dir-${dirA}`)
    await clickTestId(page, 'coding-dir-confirm')
    const created2 = await waitFor('后端又多一条', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => !before2.has(c.id)), 10_000, 50)
    check(created2.workdir === dirA && !(await hasTestId(page, 'coding-dir-dialog')), '「新编程会话…」选了 alpha → 开始:建在 alpha、对话框收起')

    process.stdout.write('\n[9/12] ⑧ 会话行菜单:改名 / 置顶 / 归档 / 删除(每一步回头问后端)\n')
    await rowMenu(page, codeA3, 'expose.menuRename')
    await waitFor('原地改名框出来', () => hasTestId(page, `session-row-rename-${codeA3}`), 5000, 20)
    await page.evaluate((id) => {
      const input = document.querySelector(`[data-testid="session-row-rename-${id}"]`)
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, '编程 · 三(改过)')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    }, codeA3)
    await waitFor('后端记下新名字', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => c.id === codeA3)?.title === '编程 · 三(改过)', 10_000, 50)
    await waitFor('行上换了字', async () => (await readList(page)).sections[0].rows.some((r) => r.id === codeA3 && r.title === '编程 · 三(改过)'), 5000, 20)
    check(true, '改名:后端与行上都是新名字')
    await rowMenu(page, codeA1, 'expose.pin')
    await waitFor('后端记下置顶', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => c.id === codeA1)?.pinned === true, 10_000, 50)
    const pinnedRows = await waitFor('置顶的进了组首', async () => {
      const rows = (await readList(page)).sections[0].rows
      return rows.slice(0, 2).some((r) => r.id === codeA1) ? rows : undefined
    }, 5000, 20)
    check(pinnedRows.filter((r) => r.glyph === 'mark').length === 2, '置顶:后端记下、行进了组首、字形换成图钉', pinnedRows.map((r) => r.title).join(' / '))
    await rowMenu(page, codeA3, 'sessionSidebar.menuArchive')
    await waitFor('后端记下归档(缺省列表不列它)', async () => !(await nextCall(record, 'session', 'list', {})).items.some((c) => c.id === codeA3), 10_000, 50)
    await waitFor('行不见了', async () => !rowIdsOf(await readList(page)).includes(codeA3), 5000, 20)
    check(true, '归档:后端缺省列表不列它、行不见了')
    await rowMenu(page, codeA1, 'expose.menuDelete')
    await waitFor('确认框开出来', () => page.evaluate(() => Boolean(document.querySelector('[role="dialog"]'))), 5000, 20)
    await page.evaluate((labels) => {
      const button = [...document.querySelectorAll('[role="dialog"] button')].find((el) => labels.includes((el.textContent ?? '').trim()))
      button?.click()
    }, msg('expose.deleteConfirmAction'))
    await waitFor('后端删了它', async () => !(await nextCall(record, 'session', 'list', {})).items.some((c) => c.id === codeA1), 10_000, 50)
    await waitFor('行不见了', async () => !rowIdsOf(await readList(page)).includes(codeA1), 5000, 20)
    check(true, '删除:确认之后后端删了、行不见了')

    process.stdout.write('\n[10/12] ⑨ 组头菜单「从列表移除」⑩ 键盘\n')
    await clickTestId(page, `dir-head-menu-${dirEmpty}`)
    await menuItem(page, 'sessionSidebar.removeDir')
    await waitFor('那一组不见了', async () => !(await readList(page)).sections.some((s) => dirOf(s.id) === dirEmpty), 5000, 20)
    check(!(await nextCall(record, 'workspace', 'codingDirs', {})).items.some((d) => d.path === dirEmpty), '从列表移除:那一组不见了、后端清单里也没了')
    await clickMode(page, 'chat')
    const pressInTree = (key) =>
      page.evaluate((k) => {
        const tree = document.querySelector('[data-testid="session-sidebar-list-chat"] [role="tree"]')
        tree?.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
      }, key)
    await page.evaluate(() => document.querySelector('[data-testid="session-sidebar-list-chat"] [role="tree"]')?.focus())
    await pressInTree('ArrowDown')
    await delay(50)
    await pressInTree('ArrowDown')
    const activeRow = await waitFor('键盘位落在第一行', () => page.evaluate(() => document.querySelector('[data-testid="session-sidebar-list-chat"] [role="treeitem"][data-active="true"]')?.getAttribute('data-session-id')), 5000, 20)
    check(activeRow === chatPinned, `↓↓:节头之后第一行(${activeRow})`)
    await pressInTree('Enter')
    await waitFor('↵ 打开它', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === chatPinned && r.selected)), 5000, 20)
    check(true, '↵ 打开键盘位那一行')

    process.stdout.write('\n[11/12] ⑪ axe:两种模式的列表\n')
    for (const mode of ['chat', 'coding']) {
      await clickMode(page, mode)
      // 模式两格的底色有一段过渡,放完再扫(与对话框那一扫同一条:半透明那几帧对比度会假红)。
      await delay(400)
      const axe = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-testid="session-sidebar"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      check(axe.violations.length === 0, `${mode} 模式的列表 axe 零违例`, axe.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ""}`).join(" | ")}`).join(', '))
    }

    process.stdout.write('\n[12/12] ⑫ 项目视图:看板一列、两行一个卡住;点进线程有「← 项目名」、点回项目;标完成之后就地换行、项目亮点灭\n')
    await clickMode(page, 'coding')
    const projectLight = async () => (await readList(page)).sections.find((s) => dirOf(s.id) === dirB)?.rows.find((r) => r.id === project)?.light ?? null
    check(isMsg(await projectLight(), 'sessionSidebar.lightAttention'), '开始之前:线程甲还卡着(⑤ 那一下),项目那一行亮点')
    await clickTestId(page, `session-row-${project}`)
    const board = await waitFor('项目的看板两行都到', async () => {
      const read = await readBoard(page)
      return read && read.rows.length === 2 ? read : undefined
    }, 10_000, 20)
    await shot(page, '05-project-board')
    const [first, second] = board.rows
    check(first.id === thread && second.id === thread2, '看板两行,卡住的线程甲在上、空闲的线程乙在下', board.rows.map((r) => `${r.id}:${r.status}`).join(' / '))
    check(first.status === 'blocked' && first.attn && second.status === 'idle' && !second.attn, '状态对:甲卡住(要人处理,状态字加重)、乙空闲')
    check(first.label.startsWith('T1线程 · 甲') && second.label.startsWith('T2线程 · 乙'), '每行第一行是短号 + 标题', `${first.label} | ${second.label}`)
    const blockedText = msg('projectView.state.blocked').map((word, i) => `${word} ${msg('projectView.duration.under5')[i]}`)
    check(blockedText.includes(first.text) && first.detail === '等你决定用哪种存储', `卡住那一行写「${first.text} · ${first.detail}」(状态字带时长、原因原样)`)
    check(isMsg(second.text, 'projectView.state.idle') && second.detail === null, `空闲那一行只写「${second.text}」`)
    const layout = await measureProjectView(page)
    const clampHit = /--project-board-w:\s*clamp\((\d+)px,\s*(\d+)%,\s*(\d+)px\)/.exec(TOKENS_SRC)
    if (!clampHit) throw new Error('tokens.css 里 --project-board-w 不是 clamp(…px, …%, …px)')
    const [boardMin, boardPct, boardMax] = clampHit.slice(1).map(Number)
    const boardWidthOf = (rowWidth) => Math.min(boardMax, Math.max(boardMin, (rowWidth * boardPct) / 100))
    process.stdout.write(`  看板 ${JSON.stringify(layout.board)} · 聊天区 ${JSON.stringify(layout.chat)} · 输入框 ${JSON.stringify(layout.composer)} · 那一行宽 ${layout.rowWidth}\n`)
    const near = (a, b) => Math.abs(a - b) <= 1
    check(
      near(layout.board.left, layout.chat.right) && near(layout.board.top, layout.chat.top) && near(layout.board.bottom, layout.chat.bottom) && near(layout.board.right, layout.frame.right),
      '看板是聊天区右边一列:左边贴着聊天区、从顶到底、右边到叶边',
    )
    check(layout.composer.right <= layout.board.left + 1, '输入框不伸进看板那一列')
    check(near(layout.board.width, boardWidthOf(layout.rowWidth)), `看板宽 = clamp(${boardMin}, ${boardPct}%, ${boardMax}) = ${boardWidthOf(layout.rowWidth)}(量到 ${layout.board.width})`)
    check(!layout.band, '项目会话顶上没有线程顶带')
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
      globalThis.__gateBounds = win.getBounds()
      win.setSize(900, globalThis.__gateBounds.height)
    })
    const narrow = await waitFor('窗拉到 900 宽', async () => {
      const read = await measureProjectView(page)
      return read && near(read.windowWidth, 900) ? read : undefined
    }, 5000, 20)
    await shot(page, '06-project-board-900')
    check(near(narrow.board.width, boardWidthOf(narrow.rowWidth)) && narrow.chat.width > narrow.board.width, `900 宽:看板 ${narrow.board.width}(夹子算出 ${boardWidthOf(narrow.rowWidth)},那一行宽 ${narrow.rowWidth})、聊天区 ${narrow.chat.width} 仍比它宽`)
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
      win.setBounds(globalThis.__gateBounds)
    })
    await waitFor('窗回到原来的宽', async () => {
      const read = await measureProjectView(page)
      return read && near(read.windowWidth, layout.windowWidth) ? read : undefined
    }, 5000, 20)
    const axeBoard = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="project-board"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    check(axeBoard.violations.length === 0, '看板 axe 零违例', axeBoard.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', '))

    await clickVisibleTestId(page, `project-board-row-${thread}`)
    const band = await waitFor('进了线程甲、顶上有线程顶带', async () => {
      const read = await measureProjectView(page)
      return read?.band && read.bandText.title.includes('线程 · 甲') ? read : undefined
    }, 10_000, 20)
    await shot(page, '07-thread-band')
    check(band.bandText.back.includes('项目 · 己') && band.bandText.title === 'T1 线程 · 甲', `顶带「← ${band.bandText.back} | ${band.bandText.title}」`)
    check(band.bandText.status === 'blocked' && blockedText.includes(band.bandText.statusText), `顶带右边是此刻的状态「${band.bandText.statusText}」`)
    check(near(band.band.bottom, band.chat.top) && near(band.band.left, band.frame.left) && near(band.band.right, band.frame.right) && near(band.band.height, TOPBAR_H), '顶带在聊天区之上、横跨整片叶、一条顶带高')
    check(!band.board, '线程会话没有看板')
    check(!rowIdsOf(await readList(page)).includes(thread), '线程照旧不进侧栏')
    const axeBand = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="thread-band"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    check(axeBand.violations.length === 0, '线程顶带 axe 零违例', axeBand.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', '))

    await clickVisibleTestId(page, 'thread-band-back')
    await waitFor('回到项目:看板又在、侧栏里项目那一行选中', async () => {
      const read = await readBoard(page)
      const list = await readList(page)
      return read && read.rows.length === 2 && list.sections.some((s) => s.rows.some((r) => r.id === project && r.selected)) ? read : undefined
    }, 10_000, 20)
    check(true, '点「← 项目名」回到项目(看板在、项目那一行选中)')

    await page.evaluate((id) => {
      window.__gateBoardRow = [...document.querySelectorAll(`[data-testid="project-board-row-${id}"]`)].find((el) => !el.closest('[inert]'))
    }, thread)
    const marked = await nextCall(record, 'threads', 'setStatus', { threadId: thread, state: 'completed', summary: '用 SQLite 存。迁移脚本也写好了' })
    check(marked.thread?.status === 'completed', `后端把线程甲记成完成(答 ${marked.thread?.status})`)
    // 信号只带状态;摘要随后那一次看板重拉补上(数据层文件头),所以等到细节也到。
    const done = await waitFor('看板那一行换成完成、沉到底、摘要补上', async () => {
      const read = await readBoard(page)
      return read && read.rows.length === 2 && read.rows[1].id === thread && read.rows[1].status === 'completed' && read.rows[1].detail ? read : undefined
    }, 10_000, 20)
    await shot(page, '08-thread-done')
    check(isMsg(done.rows[1].text, 'projectView.state.completed') && done.rows[1].detail === '用 SQLite 存。', `完成那一行写「${done.rows[1].text} · ${done.rows[1].detail}」(摘要第一句)`)
    check(await page.evaluate((id) => [...document.querySelectorAll(`[data-testid="project-board-row-${id}"]`)].find((el) => !el.closest('[inert]')) === window.__gateBoardRow, thread), '那一行是就地换的(同一个 DOM 节点,没有整列重挂)')
    await waitFor('项目那一行的亮点灭了', async () => (await projectLight()) === null, 10_000, 20)
    check(true, '线程标完成之后项目那一行不亮')
    check(pageErrors.length === 0, `页面没有未捕获的异常${pageErrors.length ? `:${pageErrors.slice(0, 2).join(' | ')}` : ''}`)
  } finally {
    await run.closeAll()
    process.stdout.write('\n[收尸] 窗、两台后端、临时目录都收了\n')
  }
  process.stdout.write(`\n[gate:next-sessions] 绿 —— ${results.length} 条全过\n`)
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-sessions] 红 —— ${error?.stack ?? error}\n`)
  process.exit(1)
})
