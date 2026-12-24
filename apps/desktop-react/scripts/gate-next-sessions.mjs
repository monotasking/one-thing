#!/usr/bin/env node
/**
 * `gate:next-sessions` —— S4-b 笔 5「新会话列表」的离屏真机门(正本 `docs/design/rewrite-2026-10/desktop-data-layer.md`
 * §5、§6「笔 5」,交接 U58 / **U60**(10-25 方案一,样例页 `docs/ui-proposals-2026-10-25.html`);体例照 `gate-sessions.mjs`,
 * 拉起与收尸用 `scripts/lib/next-desktop-harness.mjs`)。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商),会话总览这块瓦画新会话列表:
 *  ① 模式钮:侧栏檐下一枚图标分段钮(自己一行),两段只画图标、名字念「聊天 /
 *    编程」,悬停出同一句提示;选中段底下一块滑块,切到编程时滑过去一整段宽(过渡 = `--dur-settle`);
 *  ② 聊天模式按日期分节:置顶 / 今天 / 昨天 / 更早(夹具里改过账本时刻的几条落进对的节),只列聊天会话;
 *    顶上功能行两行「新聊天 ⌘N / 搜索 ⌘F」(没有「添加工作目录」),⌘F 与点「搜索」都让那一行原地变成输入框(高不变);
 *  ③ 那条竖线:功能行与每一条会话行的图标列**中心**落在红灯中心那条线上、标题只有一条起笔线、节名从图标列左缘起
 *    (`gate:sessions` ① 的量法,数从 tokens.css 与 electron/main.ts 里现读);**行高 28、行与行零间隙**(功能行与会话行);
 *  ④ 切到编程:功能行三行「新会话 ⌘N / 添加工作目录 / 搜索 ⌘F」;最上面一节「项目」(项目一行,不进任何目录组);
 *    下面按工作目录分组,组里只有普通编程会话、置顶的在最上;组头只写目录名,**箭头紧跟名字 4px**
 *    (悬停才出,展开朝下、收起朝右),右端一枚 +(空组常显);没有「在这里开始一个会话」、没有底部「添加目录…」;
 *    线程不进侧栏;**两种模式各记各的上次打开**(切回聊天,聊天区回到刚才那条);
 *  ⑤ 项目行亮点:往项目的线程里发 `!tool exit {ok:false}`(假服务商的指令)→ 线程办不下去、退出 → 进程表里它是 ended
 *    且没成 → 项目那一行亮一颗点(线程账本的 session/exited 让侧栏重拉进程表);
 *  ⑥ 添加工作目录:系统选目录对话框在**主进程**里换成一只答固定路径的假函数(不真弹对话框),点功能行「添加工作目录」→
 *    新的一组接在最后、后端的清单里有它;
 *  ⑦ 在目录下新建:点那一组组头的「+」→ 后端多一条带这个工作目录的编程会话、它进了那一组、聊天区换成它;
 *    「新会话」→ 菜单先问目录(按最近用过排)→ 选一个 → 建在那里;同一张菜单「在某目录开项目」→ 后端多一个项目、
 *    它进了「项目」那一节;
 *  ⑧ 会话行菜单:改名(原地改名框)/ 置顶 / 归档 / 删除(确认框)各一遍,每一步回头问后端;
 *  ⑨ 组头右键「从列表移除」→ 那一组不见了、后端清单里也没了(会话不删);
 *  ⑩ 键盘:焦点进树,↓ 走到第一行,↵ 打开;
 *  ⑪ axe:两种模式的列表与「新会话」那张菜单各扫一遍(新面只在新后端下装得出来,`gate:a11y` 起的是旧后端,所以扫描长在这里);
 *  ⑫ 项目行亮点灭:线程标完成(`session.exit` ok true)→ 项目那一行的亮点灭。项目视图本身(5b 的看板 / 线程顶带,10-25 起由
 *    聊天道换成抽屉)不在这只门里量 —— 那一面归聊天道的门。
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
  if (raw === '0') return 0
  const alias = /^var\(--([\w-]+)\)$/.exec(raw)
  if (alias && depth < 4) return token(alias[1], depth + 1)
  throw new Error(`--${name} 读不成 px:${raw}`)
}
const CONTENT_LEAD_LEFT = token('content-lead-left')
const ROW_H = token('sidebar-row-h')
const ROW_GAP_V = token('sidebar-row-gap')
const CARET_GAP = token('expose-caret-gap')
const SEG_W = token('seg-icon-w')
const SETTLE_MS = Number(/--dur-settle:\s*(\d+)ms/.exec(TOKENS_SRC)?.[1] ?? NaN)
const GLYPH_W = token('expose-glyph-w')
const ROW_GAP = token('expose-row-gap-inline')
const TOPBAR_H = token('topbar-h')
const MOTION_SRC = readFileSync(path.join(appRoot, 'src/components/motion.ts'), 'utf-8')
const motionMs = (name) => Number(new RegExp(`${name} = (\\d+)`).exec(MOTION_SRC)[1])
const PREVIEW_DELAY_MS = motionMs('PREVIEW_DELAY_MS')
const PREVIEW_REOPEN_QUIET_MS = motionMs('PREVIEW_REOPEN_QUIET_MS')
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

/** 屏上那张列表此刻的样子:模式、各节(头 + 行)、哪一行选中。只读看得见的那一张(带 `data-shown` 的)。 */
const readList = (page) =>
  page.evaluate(() => {
    const root = document.querySelector('[data-testid="session-sidebar"]')
    if (!root) return null
    const list = [...root.querySelectorAll('[data-testid^="session-sidebar-list-"]')].find((el) => !el.closest('[inert]') && el.hasAttribute('data-shown'))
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
/** 编程模式里目录组那几节(去掉最上面「项目」那一节)。 */
const dirSectionsOf = (list) => (list?.sections ?? []).filter((s) => s.id.startsWith('dir:'))
const dirSectionOf = (list, dir) => dirSectionsOf(list).find((s) => s.id === `dir:${dir}`)

/** 点模式钮的一段(JS 点击;两段是 `ui/Segmented` 图标段的 radio,按值点)。 */
async function clickMode(page, mode) {
  const ok = await page.evaluate((id) => {
    const tab = document.querySelector(`[data-testid="session-mode-tabs"] [role="radio"][data-value="${id}"]`)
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
    const shelf = document.querySelector('[data-testid="app-sidebar"]')
    if (!shelf) return { error: '左栏不在 DOM 里' }
    const clip = shelf.getBoundingClientRect()
    const round = (n) => Math.round(n * 10) / 10
    const visible = (el) => {
      if (el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])')) return false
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
        ...[...shelf.querySelectorAll('[data-testid="expose-new-session"] > span:first-of-type, [data-testid="expose-new-coding-session"] > span:first-of-type, [data-testid="expose-search-row"] > span:first-of-type')]
          .filter(visible)
          .map((el) => round(el.getBoundingClientRect().left)),
      ]),
    ]
    const headLabels = [...shelf.querySelectorAll('[data-section-id] > span:first-child')].filter(visible).map((el) => round(el.getBoundingClientRect().left))
    const tab = shelf.querySelector('[data-testid="session-mode-tabs"] [role="radiogroup"]')
    const tabRect = tab?.getBoundingClientRect() ?? null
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
    }
  })

/**
 * 行高与行距:看得见的那张列表里每一条会话行的高,以及同一组里相邻两行之间的空隙(上一行底到下一行顶);
 * 功能行那一组同样量一遍。方案一:都是 28、空隙 0(悬停底色首尾相接)。
 */
const measureRowRhythm = (page) =>
  page.evaluate(() => {
    const round = (n) => Math.round(n * 10) / 10
    const list = [...document.querySelectorAll('[data-testid^="session-sidebar-list-"]')].find((el) => el.hasAttribute('data-shown'))
    const groups = [...(list?.querySelectorAll('[role="group"]') ?? [])]
    const heights = []
    const gaps = []
    for (const group of groups) {
      const rows = [...group.querySelectorAll(':scope > [role="treeitem"]')].map((row) => row.getBoundingClientRect())
      rows.forEach((r, i) => {
        heights.push(round(r.height))
        if (i > 0) gaps.push(round(r.top - rows[i - 1].bottom))
      })
    }
    const nav = [...document.querySelectorAll('[data-testid="expose-nav"] > :not([data-nav-veil])')].map((el) => el.getBoundingClientRect())
    return {
      heights: [...new Set(heights)],
      gaps: [...new Set(gaps)],
      rowCount: heights.length,
      navHeights: [...new Set(nav.map((r) => round(r.height)))],
      navGaps: [...new Set(nav.slice(1).map((r, i) => round(r.top - nav[i].bottom)))],
    }
  })

/** 顶上功能行此刻的样子:每一行的取件口、字、行尾的快捷键。 */
const readNav = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="expose-nav"] > :not([data-nav-veil])')].map((el) => {
      const row = el.matches('[data-testid]') ? el : el.querySelector('[data-testid]')
      return {
        testId: row?.getAttribute('data-testid') ?? null,
        text: (row?.querySelector('span')?.textContent ?? '').trim(),
        hint: row?.querySelector('kbd')?.textContent ?? null,
        searchOpen: Boolean(el.querySelector('[data-expose-search]') ?? (el.matches('[data-expose-search]') ? el : null)),
        height: Math.round(el.getBoundingClientRect().height * 10) / 10,
      }
    }),
  )

/** 模式钮:两段的名字与里面有没有字、滑块此刻的平移与过渡时长、钮的位置。 */
const readSwitch = (page) =>
  page.evaluate(() => {
    const group = document.querySelector('[data-testid="session-mode-tabs"] [role="radiogroup"]')
    if (!group) return null
    const thumb = group.querySelector('[data-seg-thumb]')
    const st = thumb ? getComputedStyle(thumb) : null
    const matrix = st && st.transform !== 'none' ? new DOMMatrixReadOnly(st.transform) : null
    const durations = (st?.transitionDuration ?? '').split(',').map((v) => parseFloat(v) * (v.trim().endsWith('ms') ? 1 : 1000))
    const props = (st?.transitionProperty ?? '').split(',').map((v) => v.trim())
    return {
      radios: [...group.querySelectorAll('[role="radio"]')].map((r) => ({
        value: r.getAttribute('data-value'),
        label: r.getAttribute('aria-label'),
        checked: r.getAttribute('aria-checked') === 'true',
        text: (r.textContent ?? '').trim(),
        icon: Boolean(r.querySelector('svg')),
      })),
      thumbX: matrix ? Math.round(matrix.m41 * 10) / 10 : 0,
      thumbMs: durations[props.indexOf('transform')] ?? null,
    }
  })

/** 一个目录组头:名字右缘到箭头左缘的距离、箭头的显隐与朝向、+ 的位置与显隐。 */
const readGroupHead = (page, dir) =>
  page.evaluate((id) => {
    const head = document.querySelector(`[data-section-id="dir:${id}"]`)
    if (!head) return null
    const label = head.querySelector(':scope > span')
    const caret = head.querySelector('[data-section-caret]')
    const plus = document.querySelector(`[data-testid="dir-head-new-${id}"]`)
    const plusBox = plus?.parentElement ?? null
    const round = (n) => Math.round(n * 10) / 10
    const caretSt = caret ? getComputedStyle(caret) : null
    const matrix = caretSt && caretSt.transform !== 'none' ? new DOMMatrixReadOnly(caretSt.transform) : null
    return {
      expanded: head.getAttribute('aria-expanded') === 'true',
      gap: label && caret ? round(caret.getBoundingClientRect().left - label.getBoundingClientRect().right) : null,
      caretOpacity: caretSt ? Number(caretSt.opacity) : null,
      // 朝右 = 没转;朝下 = 转了 90°(矩阵的 b 分量是 sin90 = 1)。
      caretPointsDown: matrix ? Math.round(matrix.b) === 1 : false,
      plusRightGap: plus ? round(head.getBoundingClientRect().right - plus.getBoundingClientRect().right) : null,
      plusAfterCaret: plus && caret ? plus.getBoundingClientRect().left > caret.getBoundingClientRect().right : null,
      plusOpacity: plusBox ? Number(getComputedStyle(plusBox).opacity) : null,
    }
  }, dir)

/** 用 CDP 把(看不见的)指针挪到一个元素正中,读悬停提示;挪开。 */
async function tooltipOf(page, selector) {
  const box = await page.evaluate((sel) => {
    const el = [...document.querySelectorAll(sel)].find((one) => !one.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])') && one.getBoundingClientRect().width > 0)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, selector)
  if (!box) throw new Error(`悬停的目标不在:${selector}`)
  await page.mouse.move(box.x, box.y)
  const text = await waitFor(`「${selector}」的悬停提示`, () => page.evaluate(() => document.querySelector('[role="tooltip"]')?.textContent ?? null), 3000, 20)
  await page.mouse.move(1, 1)
  await waitFor('提示收起', () => page.evaluate(() => !document.querySelector('[role="tooltip"]')), 3000, 20)
  return text
}

async function dirPreviewOf(page, dir) {
  const box = await page.evaluate((d) => {
    const el = [...document.querySelectorAll(`[data-section-id="dir:${d}"]`)].find((one) => !one.closest('[inert]') && one.getBoundingClientRect().width > 0)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }, dir)
  if (!box) throw new Error(`组头不在:${dir}`)
  await delay(PREVIEW_REOPEN_QUIET_MS + 100)
  await page.mouse.move(box.x, box.y)
  const card = await waitFor(`「${dir}」的目录预览卡`, () => page.evaluate(() => {
    const el = document.querySelector('[data-testid="dir-preview"]')
    if (!el || el.querySelector('[data-pending]')) return null
    return {
      label: el.getAttribute('aria-label'),
      path: el.querySelector('[data-testid="dir-preview-path"]')?.textContent ?? null,
      recent: el.querySelector('[data-testid="dir-preview-recent"]')?.textContent ?? '',
      branch: el.querySelector('[data-testid="dir-preview-branch"]')?.textContent ?? null,
      open: Boolean(el.querySelector('[data-testid="dir-preview-open"]')),
    }
  }), PREVIEW_DELAY_MS + 3000, 20)
  await page.mouse.move(1, 1)
  await waitFor('目录预览卡收起', () => page.evaluate(() => !document.querySelector('[data-testid="dir-preview"]')), 3000, 20)
  return card
}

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
    const env = { ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }), HOME: await run.tempDir('next-gate-home-') }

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

    process.stdout.write('\n[4/12] ① 模式钮(图标分段钮)② 聊天模式按日期分节、功能行两行\n')
    const sw = await readSwitch(page)
    check(
      sw && JSON.stringify(sw.radios.map((r) => r.value)) === JSON.stringify(['chat', 'coding']) && sw.radios.every((r) => r.icon && r.text === ''),
      '模式钮两段:聊天在左、编程在右,段里只有图标、没有字',
      JSON.stringify(sw?.radios),
    )
    check(isMsg(sw.radios[0].label, 'sessionSidebar.modeChat') && isMsg(sw.radios[1].label, 'sessionSidebar.modeCoding'), `两段的名字念「${sw.radios[0].label} / ${sw.radios[1].label}」`)
    check(sw.radios[0].checked && sw.thumbX === 0, `缺省聊天那一段选中,滑块垫在它底下(平移 ${sw.thumbX})`)
    const tipCoding = await tooltipOf(page, '[data-testid="session-mode-tabs"] [role="radio"][data-value="coding"]')
    check(isMsg(tipCoding, 'sessionSidebar.modeCoding'), `悬停「编程」那一段出提示「${tipCoding}」`)
    const chat = await readList(page)
    check(chat.mode === 'chat', `缺省是聊天模式(${chat.mode})`)
    check(
      JSON.stringify(chat.sections.map((s) => s.id)) === JSON.stringify(['automations', 'chat:pinned', 'chat:today', 'chat:yesterday', 'chat:earlier']),
      '五节依次是 自动化 / 置顶 / 今天 / 昨天 / 更早',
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
    const navChat = await readNav(page)
    check(
      JSON.stringify(navChat.map((r) => r.testId)) === JSON.stringify(['expose-new-session', 'expose-search-row'])
        && isMsg(navChat[0].text, 'sessionSidebar.newChat') && isMsg(navChat[1].text, 'sessionSidebar.search'),
      `聊天模式功能行两行「${navChat.map((r) => r.text).join(' / ')}」,没有「添加工作目录」`,
    )
    check(navChat[0].hint && navChat[1].hint, `两行行尾写着快捷键(${navChat[0].hint} / ${navChat[1].hint})`)
    // ⌘F:焦点在列表里时按下去,「搜索」那一行原地变成输入框,高不变;Esc 收回。
    await page.evaluate(() => document.querySelector('[data-testid="session-sidebar-list-chat"] [role="tree"]')?.focus())
    await page.keyboard.press('Meta+f')
    const navSearching = await waitFor('⌘F 打开搜索框', async () => {
      const rows = await readNav(page)
      return rows[1]?.searchOpen ? rows : undefined
    }, 5000, 20)
    check(navSearching[1].height === navChat[1].height, `⌘F:「搜索」那一行原地变成输入框,高不变(${navChat[1].height} → ${navSearching[1].height})`)
    await page.keyboard.press('Escape')
    await waitFor('Esc 收回搜索框', async () => !(await readNav(page))[1]?.searchOpen, 5000, 20)
    await clickTestId(page, 'expose-search-row')
    await waitFor('点「搜索」那一行同样变成输入框', async () => (await readNav(page))[1]?.searchOpen, 5000, 20)
    await page.keyboard.press('Escape')
    await waitFor('再收回', async () => !(await readNav(page))[1]?.searchOpen, 5000, 20)
    check(true, '点「搜索」那一行也原地变成输入框,Esc 收回')

    process.stdout.write('\n[5/12] ③ 那条竖线(红灯中心 = 图标列中心;一条文字起笔线;模式钮在檐下自己一行)· 行高 28、零间隙\n')
    check(CONTENT_LEAD_LEFT === TRAFFIC_X + TRAFFIC_LIGHT_RADIUS, `判据两处同源:--content-lead-left ${CONTENT_LEAD_LEFT} = trafficLightPosition.x ${TRAFFIC_X} + ${TRAFFIC_LIGHT_RADIUS}`)
    const leadChat = await measureLead(page)
    const line = leadChat.shelfLeft + CONTENT_LEAD_LEFT
    process.stdout.write(`  左栏左缘 ${leadChat.shelfLeft} · 线 ${line} · 功能行图标 ${JSON.stringify(leadChat.navIcons)} · 行图标 ${JSON.stringify([...new Set(leadChat.rowIcons)])}(${leadChat.rowCount} 行)· 标题起笔 ${JSON.stringify(leadChat.titleLefts)} · 节名 ${JSON.stringify(leadChat.headLabels)}\n`)
    check(leadChat.navIcons.length >= 2 && leadChat.navIcons.every((c) => Math.abs(c - line) <= 1), `功能行的图标中心都在线上(${line})`)
    check(leadChat.rowIcons.length === leadChat.rowCount && leadChat.rowCount >= 5 && leadChat.rowIcons.every((c) => Math.abs(c - line) <= 1), '每一条会话行的图标列中心都在线上')
    const wantTitle = line + GLYPH_W / 2 + ROW_GAP
    check(leadChat.titleLefts.length === 1 && Math.abs(leadChat.titleLefts[0] - wantTitle) <= 1, `标题与功能行的字只有一条起笔线 = ${wantTitle}`, JSON.stringify(leadChat.titleLefts))
    check(leadChat.headLabels.length === 1 && Math.abs(leadChat.headLabels[0] - (line - GLYPH_W / 2)) <= 1, `节名从图标列左缘(线 − ${GLYPH_W / 2})起`, JSON.stringify(leadChat.headLabels))
    check(!leadChat.tabInChrome && leadChat.shelfTop === 0, '侧栏通顶,模式钮不占檐上那一条')
    check(leadChat.tabLeft !== null && leadChat.tabLeft >= leadChat.shelfLeft && leadChat.tabCenterY !== null && leadChat.tabCenterY > TOPBAR_H, `模式钮在檐下自己那一行(中线 y ${leadChat.tabCenterY} > ${TOPBAR_H})`)
    const rhythmChat = await measureRowRhythm(page)
    process.stdout.write(`  行高 ${JSON.stringify(rhythmChat.heights)}(${rhythmChat.rowCount} 行)· 行距 ${JSON.stringify(rhythmChat.gaps)} · 功能行高 ${JSON.stringify(rhythmChat.navHeights)} · 功能行距 ${JSON.stringify(rhythmChat.navGaps)}\n`)
    check(JSON.stringify(rhythmChat.heights) === JSON.stringify([ROW_H]) && rhythmChat.rowCount >= 5, `会话行一律高 ${ROW_H}`)
    check(rhythmChat.gaps.every((g) => Math.abs(g - ROW_GAP_V) <= 0.5), `同一节里相邻两行零间隙(悬停底色首尾相接)`, JSON.stringify(rhythmChat.gaps))
    check(JSON.stringify(rhythmChat.navHeights) === JSON.stringify([ROW_H]) && rhythmChat.navGaps.every((g) => Math.abs(g) <= 0.5), `功能行同样高 ${ROW_H}、零间隙`)

    process.stdout.write('\n[6/12] ④ 切到编程:模式钮滑块滑过去;功能行三行;「项目」一节在最上;目录组(箭头紧跟名字、右端 +);两种模式各记各的上次打开\n')
    await clickTestId(page, `session-row-${chatToday}`)
    await waitFor('聊天区换成「今天 · 甲」', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === chatToday && r.selected)))
    await clickMode(page, 'coding')
    const swCoding = await waitFor('滑块滑到编程那一段', async () => {
      const read = await readSwitch(page)
      return read?.radios[1].checked && Math.abs(read.thumbX - SEG_W) <= 0.5 ? read : undefined
    }, 5000, 20)
    check(swCoding.thumbMs === SETTLE_MS, `切到编程:滑块平移一整段宽 ${SEG_W},过渡 ${swCoding.thumbMs}ms(= --dur-settle ${SETTLE_MS}ms)`)
    await waitFor('项目一节与三组都在', async () => (await readList(page)).sections.length >= 5, 10_000)
    await shot(page, '02-coding')
    const codingList = await readList(page)
    const dirOf = (id) => id.slice('dir:'.length)
    check(codingList.sections[0].id === 'automations' && isMsg(codingList.sections[0].label, 'automation.section'), `最上面一节是「${codingList.sections[0].label}」`)
    check(codingList.sections[1].id === 'coding:projects' && isMsg(codingList.sections[1].label, 'sessionSidebar.sectionProjects'), `它下面一节是「${codingList.sections[1].label}」`)
    const projectSection = codingList.sections[1].rows
    check(
      projectSection.length === 1 && projectSection[0].id === project && isMsg(projectSection[0].mark, 'sessionSidebar.projectMark'),
      '项目在「项目」那一节里(项目字形,念「项目」)',
      JSON.stringify(projectSection),
    )
    check(!dirSectionsOf(codingList).some((s) => s.rows.some((r) => r.id === project)), '项目不进任何目录组')
    check(
      JSON.stringify(dirSectionsOf(codingList).map((s) => dirOf(s.id))) === JSON.stringify([dirA, dirB, dirEmpty].map((d) => d.replace(/\/+$/, ''))),
      '下面一个目录一组,先后是进列表的先后(alpha / 只有项目的 beta / 手动加的空目录)',
      dirSectionsOf(codingList).map((s) => `${s.label}`).join(' · '),
    )
    check(dirSectionsOf(codingList).every((s) => s.label === path.basename(dirOf(s.id))), '组头只写目录名')
    const alphaRows = dirSectionOf(codingList, dirA).rows
    check(JSON.stringify(alphaRows.map((r) => r.id)) === JSON.stringify([codeA2, codeA3, codeA1]), '组里置顶的在最上,其余按最近活动', alphaRows.map((r) => r.title).join(' / '))
    check(alphaRows[0].glyph === 'mark' && alphaRows[1].glyph === 'none', '置顶的编程会话换成深一档的图钉字形,其余是提示符')
    check(dirSectionOf(codingList, dirB).rows.length === 0 && dirSectionOf(codingList, dirEmpty).rows.length === 0, '只有项目的目录与空目录:组里空着')
    check(![thread, thread2].some((id) => rowIdsOf(codingList).includes(id)), '线程不在编程列表里')
    check(
      await page.evaluate(() => document.querySelectorAll('[data-testid^="session-row-action-"]').length === 0
        && [...document.querySelectorAll('[data-testid="session-sidebar-add-dir"]')].every((el) => el.closest('[data-testid="expose-nav"]'))),
      '没有「在这里开始一个会话」;「添加工作目录」只在顶上功能行里(列表底下没有)',
    )
    const navCoding = await readNav(page)
    check(
      JSON.stringify(navCoding.map((r) => r.testId)) === JSON.stringify(['expose-new-coding-session', 'session-sidebar-add-dir', 'expose-search-row'])
        && isMsg(navCoding[0].text, 'sessionSidebar.newSession') && isMsg(navCoding[1].text, 'sessionSidebar.addDir'),
      `编程模式功能行三行「${navCoding.map((r) => r.text).join(' / ')}」`,
    )
    const leadCoding = await measureLead(page)
    check(leadCoding.navIcons.length === 3 && leadCoding.navIcons.every((c) => Math.abs(c - line) <= 1), '三行功能行的图标中心都在线上')
    check(leadCoding.rowIcons.every((c) => Math.abs(c - line) <= 1) && leadCoding.headLabels.every((x) => Math.abs(x - (line - GLYPH_W / 2)) <= 1), '编程模式的行图标与组名同样对着那条线(组名从 14 起笔)', JSON.stringify(leadCoding.headLabels))
    const rhythmCoding = await measureRowRhythm(page)
    check(JSON.stringify(rhythmCoding.heights) === JSON.stringify([ROW_H]) && rhythmCoding.gaps.every((g) => Math.abs(g - ROW_GAP_V) <= 0.5), `编程模式的行同样高 ${ROW_H}、零间隙`, JSON.stringify(rhythmCoding))
    const headA = await readGroupHead(page, dirA)
    process.stdout.write(`  alpha 组头:${JSON.stringify(headA)}\n`)
    check(Math.abs(headA.gap - CARET_GAP) <= 0.5, `箭头紧跟组名(间距 ${headA.gap},应为 ${CARET_GAP})`)
    check(headA.expanded && headA.caretOpacity === 0 && headA.caretPointsDown, '展开着:箭头不悬停不出、转成朝下')
    check(headA.plusAfterCaret && headA.plusOpacity === 0, '组头右端的 + 在箭头之后,不悬停不出')
    const headEmpty = await readGroupHead(page, dirEmpty)
    check(headEmpty.plusOpacity === 1, '空目录组的 + 常显')
    await page.evaluate((id) => document.querySelector(`[data-section-id="dir:${id}"]`)?.click(), dirA)
    const headCollapsed = await waitFor('alpha 收起', async () => {
      const read = await readGroupHead(page, dirA)
      return read && !read.expanded && !read.caretPointsDown && Math.abs(read.gap - CARET_GAP) <= 0.5 ? read : undefined
    }, 5000, 20)
    check(headCollapsed.caretOpacity === 0 && Math.abs(headCollapsed.gap - CARET_GAP) <= 0.5, `收起:箭头朝右、同样悬停才出,仍紧跟组名(${headCollapsed.gap})`)
    await page.evaluate((id) => document.querySelector(`[data-section-id="dir:${id}"]`)?.click(), dirA)
    await waitFor('alpha 展开回来', async () => (await readGroupHead(page, dirA))?.expanded, 5000, 20)
    const cardHead = await dirPreviewOf(page, dirA)
    check(
      cardHead.label === path.basename(dirA) && cardHead.path === dirA && cardHead.recent.includes('编程 · 三') && !cardHead.branch,
      `组头悬停浮出目录预览卡:目录名、完整路径、组里最近那条会话;不是仓库就没有分支那一行(${JSON.stringify(cardHead)})`,
    )
    await clickTestId(page, `session-row-${codeA1}`)
    await waitFor('聊天区换成「编程 · 一」', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === codeA1 && r.selected)))
    await clickMode(page, 'chat')
    await waitFor('切回聊天,聊天区回到上次打开的「今天 · 甲」', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === chatToday && r.selected)), 10_000)
    await clickMode(page, 'coding')
    await waitFor('再切回编程,回到「编程 · 一」', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === codeA1 && r.selected)), 10_000)
    check(true, '两种模式各记各的上次打开(聊天 ⇄ 编程来回各回到自己那一条)')

    process.stdout.write('\n[7/12] ⑤ 项目行亮点:线程发 !tool exit(没成)→ 项目那一行亮点\n')
    const projectLight = async () => (await readList(page)).sections.find((s) => s.id === 'coding:projects')?.rows.find((r) => r.id === project)?.light ?? null
    check((await projectLight()) === null, '线程卡住之前项目那一行不亮')
    await nextCall(record, 'session', 'send', { sessionId: thread, text: `!tool exit ${JSON.stringify({ ok: false, summary: '等你决定用哪种存储' })}` })
    await waitFor('进程表里线程退出且没成', async () => (await nextCall(record, 'task', 'list', { parentId: project })).items.some((t) => t.id === thread && t.state === 'ended' && t.end?.outcome !== 'completed'), 20_000, 100)
    const lit = await waitFor('项目那一行亮点', projectLight, 10_000, 20)
    check(isMsg(lit, 'sessionSidebar.lightAttention'), `项目那一行亮一颗点(念「${lit}」)`)
    await shot(page, '03-project-light')

    process.stdout.write('\n[8/12] ⑥ 添加工作目录(系统对话框在主进程里换成假的)⑦ 在目录下新建、「新会话」菜单、在某目录开项目\n')
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] })
    }, dirAdded)
    await clickTestId(page, 'session-sidebar-add-dir')
    const afterAdd = await waitFor('新的一组出现', async () => {
      const list = await readList(page)
      return dirSectionOf(list, dirAdded) ? list : undefined
    }, 10_000, 20)
    check(dirOf(dirSectionsOf(afterAdd).at(-1).id) === dirAdded, '新加的一组接在最后', dirSectionsOf(afterAdd).map((s) => s.label).join(' · '))
    const dirsAfterAdd = (await nextCall(record, 'workspace', 'codingDirs', {})).items.map((d) => d.path)
    check(dirsAfterAdd.includes(dirAdded), '后端的清单里有它')
    const before = new Set((await nextCall(record, 'session', 'list', {})).items.map((c) => c.id))
    await clickTestId(page, `dir-head-new-${dirAdded}`)
    const created = await waitFor('后端多一条编程会话', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => !before.has(c.id)), 10_000, 50)
    check(created.kind === 'coding' && created.workdir === dirAdded, `点组头的「+」建出一条编程会话,工作目录是那个目录(${created.workdir})`)
    await waitFor('它进了那一组、选中了', async () => dirSectionOf(await readList(page), dirAdded)?.rows.some((r) => r.id === created.id && r.selected), 10_000, 20)
    check((await readPaneMessages(page)).length === 0, '聊天区换成了它(空的)')
    const newViaRow = async (label) => {
      const known = new Set((await nextCall(record, 'session', 'list', {})).items.map((c) => c.id))
      await clickTestId(page, 'expose-new-coding-session')
      const made = await waitFor(label, async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => !known.has(c.id)), 10_000, 50)
      const menuOpen = await page.evaluate(() => Boolean(document.querySelector('[role="menu"]')))
      return { made, menuOpen }
    }
    const follow1 = await newViaRow('「新建」直接建出一条')
    check(
      follow1.made.kind === 'coding' && follow1.made.workdir === dirAdded && !follow1.menuOpen,
      `「新建」不问目录,跟着上一次选中那条的目录(${path.basename(follow1.made.workdir ?? '')})`,
    )
    await waitFor('它选中了', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === follow1.made.id && r.selected)), 10_000, 20)
    await clickTestId(page, `session-row-${codeA3}`)
    await waitFor('选中 alpha 里那一条', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === codeA3 && r.selected)), 10_000, 20)
    const follow2 = await newViaRow('「新建」又建出一条')
    check(follow2.made.workdir === dirA, `换选 alpha 里一条之后,「新建」跟着换到 alpha(${path.basename(follow2.made.workdir ?? '')})`)
    await shot(page, '04-new-session-follows')

    const before3 = new Set((await nextCall(record, 'session', 'list', {})).items.map((c) => c.id))
    await page.evaluate((id) => {
      const head = document.querySelector(`[data-section-id="dir:${id}"]`)
      const r = head.getBoundingClientRect()
      head.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + r.height / 2 }))
    }, dirA)
    const projectLabels = msg('sessionSidebar.newProjectIn').map((tpl) => tpl.replace('{name}', path.basename(dirA)))
    await waitFor('组头右键菜单里有「在 alpha 开项目」', () => page.evaluate((labels) => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].some((el) => labels.includes((el.textContent ?? '').trim())), projectLabels), 5000, 20)
    await waitFor('菜单进场动画放完', () => page.evaluate(() => {
      const surface = document.querySelector('[data-menu-surface]')
      return Boolean(surface) && surface.getAnimations({ subtree: true }).every((a) => a.playState !== 'running')
    }), 5000, 20)
    const axeMenu = await new AxeBuilder({ page }).setLegacyMode(true).include('[role="menu"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    check(axeMenu.violations.length === 0, '组头右键菜单 axe 零违例', axeMenu.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', '))
    await page.evaluate((labels) => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((el) => labels.includes((el.textContent ?? '').trim()))?.click(), projectLabels)
    const fresh3 = await waitFor('后端多一个项目', async () => {
      const items = (await nextCall(record, 'session', 'list', {})).items.filter((c) => !before3.has(c.id))
      return items.length > 0 ? items : undefined
    }, 10_000, 50)
    const createdProject = fresh3[0]
    check(
      fresh3.length === 1 && createdProject.kind === 'project' && createdProject.workdir === dirA,
      `组头右键「在 ${path.basename(dirA)} 开项目」:后端多一个项目,工作目录是 alpha`,
      fresh3.map((c) => `${c.kind} · ${c.workdir} · ${c.title}`).join(' | '),
    )
    await waitFor('它进了「项目」那一节、选中了', async () => (await readList(page)).sections.find((s) => s.id === 'coding:projects')?.rows.some((r) => r.id === createdProject.id && r.selected), 10_000, 20)
    check(!dirSectionsOf(await readList(page)).some((s) => s.rows.some((r) => r.id === createdProject.id)), '新项目进了「项目」那一节、不在任何目录组里')

    process.stdout.write('\n[9/12] ⑧ 会话行菜单:改名 / 置顶 / 归档 / 删除(每一步回头问后端)\n')
    const alphaOf = async () => dirSectionOf(await readList(page), dirA)?.rows ?? []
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
    await waitFor('行上换了字', async () => (await alphaOf()).some((r) => r.id === codeA3 && r.title === '编程 · 三(改过)'), 5000, 20)
    check(true, '改名:后端与行上都是新名字')
    await rowMenu(page, codeA1, 'expose.pin')
    await waitFor('后端记下置顶', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => c.id === codeA1)?.pinned === true, 10_000, 50)
    const pinnedRows = await waitFor('置顶的进了组首', async () => {
      const rows = await alphaOf()
      return rows.slice(0, 2).some((r) => r.id === codeA1) ? rows : undefined
    }, 5000, 20)
    check(pinnedRows.filter((r) => r.glyph === 'mark').length === 2, '置顶:后端记下、行进了组首、字形换成图钉', pinnedRows.map((r) => r.title).join(' / '))
    await rowMenu(page, codeA3, 'sessionSidebar.menuArchive')
    await waitFor('后端记下归档(缺省列表不列它)', async () => !(await nextCall(record, 'session', 'list', {})).items.some((c) => c.id === codeA3), 10_000, 50)
    await waitFor('行不见了', async () => !rowIdsOf(await readList(page)).includes(codeA3), 5000, 20)
    check(true, '归档:后端缺省列表不列它、行不见了')
    await rowMenu(page, codeA1, 'expose.menuDelete')
    await waitFor('确认框开出来', () => page.evaluate(() => Boolean(document.querySelector('[role="alertdialog"]'))), 5000, 20)
    await page.evaluate((labels) => {
      const button = [...document.querySelectorAll('[role="alertdialog"] button')].find((el) => labels.includes((el.textContent ?? '').trim()))
      button?.click()
    }, msg('expose.deleteConfirmAction'))
    await waitFor('后端删了它', async () => !(await nextCall(record, 'session', 'list', {})).items.some((c) => c.id === codeA1), 10_000, 50)
    await waitFor('行不见了', async () => !rowIdsOf(await readList(page)).includes(codeA1), 5000, 20)
    check(true, '删除:确认之后后端删了、行不见了')

    process.stdout.write('\n[10/12] ⑨ 组头右键「从列表移除」⑩ 键盘\n')
    await page.evaluate((id) => {
      const head = document.querySelector(`[data-section-id="dir:${id}"]`)
      const r = head.getBoundingClientRect()
      head.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + r.height / 2 }))
    }, dirEmpty)
    await menuItem(page, 'sessionSidebar.removeDir')
    await waitFor('那一组不见了', async () => !dirSectionOf(await readList(page), dirEmpty), 5000, 20)
    check(!(await nextCall(record, 'workspace', 'codingDirs', {})).items.some((d) => d.path === dirEmpty), '组头右键「从列表移除」:那一组不见了、后端清单里也没了')
    await clickMode(page, 'chat')
    const pressInTree = (key) =>
      page.evaluate((k) => {
        const tree = document.querySelector('[data-testid="session-sidebar-list-chat"] [role="tree"]')
        tree?.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
      }, key)
    await page.evaluate(() => document.querySelector('[data-testid="session-sidebar-list-chat"] [role="tree"]')?.focus())
    await pressInTree('Home')
    for (let step = 0; step < 3; step += 1) {
      await delay(50)
      await pressInTree('ArrowDown')
    }
    const activeRow = await waitFor('键盘位落在第一行', () => page.evaluate(() => document.querySelector('[data-testid="session-sidebar-list-chat"] [role="treeitem"][data-active="true"]')?.getAttribute('data-session-id')), 5000, 20)
    check(activeRow === chatPinned, `Home、↓ 三下:走过「新建自动化」与置顶的节头,落在第一条会话(${activeRow})`)
    await pressInTree('Enter')
    await waitFor('↵ 打开它', async () => (await readList(page)).sections.some((s) => s.rows.some((r) => r.id === chatPinned && r.selected)), 5000, 20)
    check(true, '↵ 打开键盘位那一行')

    process.stdout.write('\n[11/12] ⑪ axe:两种模式的列表\n')
    for (const mode of ['chat', 'coding']) {
      await clickMode(page, mode)
      // 模式钮的滑块与字色有一段过渡,放完再扫(半透明那几帧对比度会假红)。
      await delay(400)
      const axe = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-testid="session-sidebar"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      check(axe.violations.length === 0, `${mode} 模式的列表 axe 零违例`, axe.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ""}`).join(" | ")}`).join(', '))
    }

    process.stdout.write('\n[12/12] ⑫ 项目行亮点灭:线程标完成之后项目那一行不亮了(信号就地改看板那一行,项目那一行跟着熄)\n')
    await clickMode(page, 'coding')
    check(isMsg(await projectLight(), 'sessionSidebar.lightAttention'), '开始之前:线程甲还卡着(⑤ 那一下),项目那一行亮点')
    const marked = await nextCall(record, 'session', 'exit', { sessionId: thread, ok: true, summary: '用 SQLite 存。迁移脚本也写好了' })
    const row = (await nextCall(record, 'task', 'list', { parentId: project })).items.find((t) => t.id === thread)
    check(marked.exited === true && row?.end?.outcome === 'completed', `后端把线程甲记成完成(进程表 ${row?.state} / ${row?.end?.outcome})`)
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
