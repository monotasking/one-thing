#!/usr/bin/env node
/**
 * `gate:next-project` —— 项目与线程那一面的离屏真机门:Dock 上的「看板」、消息底下挂着的线程、正文里的线程引用、
 * 线程以普通会话的界面打开、聊天标题。新会话列表本身归 `gate:next-sessions`。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商)。预建一个项目与两个线程(甲 卡住、乙 空闲),然后:
 *  ① 打开项目:聊天占满整片叶,看板不自己弹;Dock 上看板那块瓦亮点;点瓦 → 看板开在右架子,主聊天的 DOM 节点没换;
 *  ② 右键瓦「左边」→ 看板搬到左架子,「右边」→ 搬回来;
 *  ③ 开线程:消息底下挂出丙,就地变到受阻(同一个 DOM 节点),工具卡里没有它;
 *  ④ 点丙:丙的会话开在右架子(完整输入框、焦点在框里),主聊天留在中间、消息底下那一行标着正开着;打一句 ↵ → 丙不再卡住;
 *    点 Dock 瓦看板回到最前面,点它最上面那一行回到主聊天;
 *  ⑤ 主聊天里一次开三个线程、另写给丙一句:按开的先后排、要同意的自己露出来、点「允许」接着做;工具行写线程标题不写短号;
 *  ⑥ 正文里的 `T3` 画成「图标 + 标题」,点了进丙;查不到的短号原样是字;
 *  ⑦ 看板行尾「标为完成 / 重新打开」:行、侧栏、瓦上的点跟着变;
 *  ⑧ 窗拉到 900 宽:右架子收成窄条,页面不横向溢出;⑨ axe;⑩ 聊天标题原地改名;
 *  ⑪ 编程会话开线程:看板不自己弹,瓦亮点,看板跟着当前会话走;删会话连线程一起删。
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
const TITLE_FS = tokenPx('fs-meta')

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
const BOARD = '[data-testid="project-board"]'
const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const axeDetail = (result) => result.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', ')

const readProject = (page) =>
  page.evaluate(() => {
    const shown = (el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), width: Math.round(r.width) }
    }
    const frames = [...document.querySelectorAll('[data-session-aside-frame]')].filter(shown)
    const frame = frames.find((el) => !el.closest('[data-shelf]'))
    const side = frames.find((el) => el.closest('[data-shelf]')) ?? null
    if (!frame) return null
    const main = [...frame.querySelectorAll('[data-testid="chat-stream"]')].find(shown) ?? null
    const board = [...document.querySelectorAll('[data-testid="project-board"]')].find(shown) ?? null
    const active = document.activeElement
    return {
      frame: rect(frame),
      main: rect(main),
      board: rect(board),
      boardShelf: board?.closest('[data-shelf]')?.getAttribute('data-shelf') ?? null,
      boardOwner: board?.getAttribute('data-owner') ?? null,
      boardCurrent: [...(board?.querySelectorAll('[aria-current]') ?? [])].map((el) => el.getAttribute('data-testid')),
      boardText: board?.textContent ?? '',
      boardOverflow: board ? board.scrollWidth - board.clientWidth : 0,
      rows: [...(board?.querySelectorAll('[data-testid^="project-board-row-"]') ?? [])].map((row) => {
        const id = row.getAttribute('data-testid').slice('project-board-row-'.length)
        return {
          id,
          status: row.getAttribute('data-status'),
          text: board.querySelector(`[data-testid="project-board-status-${id}"]`)?.textContent ?? '',
          detail: board.querySelector(`[data-testid="project-board-detail-${id}"]`)?.textContent ?? null,
        }
      }),
      thread: side && {
        shelf: side.closest('[data-shelf]').getAttribute('data-shelf'),
        title: side.closest('[data-shelf]').querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? '',
        frame: rect(side),
        main: rect([...side.querySelectorAll('[data-testid="chat-stream"]')].find(shown) ?? null),
        messages: [...side.querySelectorAll('[data-message-id]')].map((el) => ({ role: el.getAttribute('data-role'), text: el.textContent ?? '' })),
        composer: Boolean([...side.querySelectorAll('[data-testid="composer-input"]')].find(shown)),
        focusInComposer: Boolean(active?.closest?.('[data-testid="composer-input"]') && side.contains(active)),
      },
      refCurrent: [...(main?.querySelectorAll('[data-testid="thread-refs"] [aria-current]') ?? [])].map((el) => el.getAttribute('data-testid')),
      tileDot: Boolean(document.querySelector('[data-testid="dock-tile-board"] [data-testid="dock-unread"]')),
      title: document.querySelector('[data-testid="topbar-tabs"] [role="tab"][aria-selected="true"]')?.textContent ?? '',
      messages: [...(main?.querySelectorAll('[data-message-id]') ?? [])].map((el) => ({ role: el.getAttribute('data-role'), text: el.textContent ?? '', mentions: [...el.querySelectorAll('button[data-ref-kind="thread"]')].map((one) => ({ text: one.textContent ?? '', icon: Boolean(one.querySelector('svg')) })) })),
      refs: [...(main?.querySelectorAll('[data-testid="thread-refs"]') ?? [])].flatMap((el) =>
        [...el.querySelectorAll('[data-testid^="thread-ref-"][data-status]')].map((row) => ({
          id: row.getAttribute('data-testid').slice('thread-ref-'.length),
          messageId: el.closest('[data-message-id]')?.getAttribute('data-message-id') ?? null,
          text: row.textContent ?? '',
          status: row.getAttribute('data-status'),
        })),
      ),
      mentions: [...(main?.querySelectorAll('[data-ref-kind="thread"]') ?? [])].map((el) => ({ text: el.textContent ?? '', tag: el.tagName, icon: Boolean(el.querySelector('svg')) })),
      toolCards: [...(main?.querySelectorAll('[data-tool-card]') ?? [])].map((el) => el.textContent ?? ''),
      composer: Boolean([...frame.querySelectorAll('[data-testid="composer-input"]')].find(shown)),
      focusInComposer: Boolean(active?.closest?.('[data-testid="composer-input"]')),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })
const readBoard = async (page) => (await readProject(page))?.rows ?? null

const titled = (read, title) => Boolean(read?.title.includes(title))
const threadTitled = (read, title) => Boolean(read?.thread?.title.includes(title))
const showBoard = async (page) => {
  if ((await readProject(page))?.board === null) await clickTestId(page, 'dock-tile-board')
  return waitFor('看板露出来', async () => {
    const read = await readProject(page)
    return read?.board ? read : undefined
  }, 5000, 30)
}

async function placeBoard(page, key) {
  await page.evaluate(() => {
    const tile = document.querySelector('[data-testid="dock-tile-board"]')
    const r = tile.getBoundingClientRect()
    tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }))
  })
  await waitFor('打开方式的菜单', () => page.evaluate((words) => {
    const row = [...document.querySelectorAll('[role="menu"] [role="menuitemradio"], [role="menu"] [role="menuitem"]')].find((el) => words.includes((el.textContent ?? '').trim()))
    row?.click()
    return Boolean(row)
  }, msg(key)), 5000, 30)
}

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

const visibleStream = `[...document.querySelectorAll('[data-session-aside-frame] [data-testid="chat-stream"]')].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)`
const stampMainChat = (page) => page.evaluate(`Boolean(window.__gateMainChat = ${visibleStream})`)
const mainChatSame = (page) => page.evaluate(`${visibleStream} === window.__gateMainChat`)

/** 窗口改宽(高不动),等渲染层量到。 */
async function setWindowWidth(app, page, width) {
  await app.evaluate(({ BrowserWindow }, w) => {
    const win = BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())
    const [, height] = win.getSize()
    win.setSize(w, height)
  }, width)
  await waitFor(`窗拉到 ${width} 宽`, () => page.evaluate((w) => Math.abs(window.innerWidth - w) <= 1, width), 5000, 20)
}

async function sentRowsOf(page, sender) {
  return page.evaluate((id) => [...document.querySelectorAll(`[data-testid="sent-message"][data-sender="${id}"]`)].filter((el) => !el.closest('[inert]')).map((el) => ({ text: el.textContent ?? '', role: el.closest('article')?.dataset.role, open: Boolean(el.querySelector('[data-testid="sent-message-open"]')) })), sender)
}

async function main() {
  const run = createGateRun()
  try {
    process.stdout.write('\n[1/12] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-project-gate-next-store-')
    const shellStore = await run.tempDir('next-project-gate-shell-store-')
    const userDataDir = await run.tempDir('next-project-gate-udd-')
    const workdir = await run.tempDir('next-project-gate-work-')
    const env = { ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }), HOME: await run.tempDir('next-gate-home-') }

    process.stdout.write('\n[2/12] 预建(独立起一台新后端):一个项目、两个线程;甲卡住\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const make = async (body) => (await nextCall(seeder.record, 'session', 'create', body)).id
    const project = await make({ kind: 'project', title: '项目 · 己', workdir })
    const threadA = await make({ parentSessionId: project, title: '线程 · 甲' })
    const threadB = await make({ parentSessionId: project, title: '线程 · 乙' })
    await nextCall(seeder.record, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    await nextCall(seeder.record, 'session', 'send', { sessionId: threadA, text: `!tool exit ${JSON.stringify({ ok: false, summary: '等你决定用哪种存储' })}` })
    await waitFor('甲卡住', async () => (await nextCall(seeder.record, 'task', 'list', { parentId: project })).items.some((t) => t.id === threadA && t.state === 'ended' && t.end?.outcome !== 'completed'), 20_000, 100)
    await seeder.stop()
    check(true, '预建一个项目、两个线程,甲卡住(假服务商的 `!tool exit`,ok 为假)')

    process.stdout.write('\n[3/12] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)→ 打开项目\n')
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

    process.stdout.write('\n[4/12] ① 聊天占满;看板那块瓦亮点;点瓦 → 看板开在右架子\n')
    const opened = await waitFor('项目会话叶上屏、瓦亮点', async () => {
      const read = await readProject(page)
      return read?.main && titled(read, '项目 · 己') && read.tileDot ? read : undefined
    }, 20_000, 50)
    check(opened.board === null && near(opened.main.width, opened.frame.width), `看板不自己弹,聊天占满整片叶(${opened.main.width} / ${opened.frame.width})`)
    await shot(page, '01-project')
    check(await stampMainChat(page), '记下主聊天那片聊天流')
    await clickTestId(page, 'dock-tile-board')
    const boarded = await waitFor('看板两行都到', async () => {
      const read = await readProject(page)
      return read?.rows.length === 2 ? read : undefined
    }, 10_000, 30)
    await delay(400)
    await shot(page, '02-board-right')
    const settled = await readProject(page)
    check(settled.boardShelf === 'right' && settled.board.left >= settled.main.right - 1, `看板在右架子,不压聊天(${settled.board.left} / ${settled.main.right})`)
    const board0 = boarded.rows
    check(
      board0[0].id === threadA && board0[0].status === 'blocked' && board0[0].detail === '等你决定用哪种存储' && board0[1].id === threadB && board0[1].status === 'idle',
      '看板:卡住的甲在上(原因原样)、空闲的乙在下',
      JSON.stringify(board0),
    )
    check(!/T\d/.test(settled.boardText) && settled.boardOwner === project && settled.boardCurrent.join() === 'project-board-owner', '看板上没有短号;最上面一行是项目自己,标着「在看」')
    check(isMsg(await projectLightOf(page, project), 'sessionSidebar.lightAttention'), '侧栏项目那一行也亮点')
    check(await mainChatSame(page), '主聊天是同一个 DOM 节点')

    process.stdout.write('\n[5/12] ② 右键瓦换打开位置:左架子 → 再回右架子\n')
    await placeBoard(page, 'dock.edgeLeft')
    await waitFor('看板搬到左架子', async () => (await readProject(page))?.boardShelf === 'left', 5000, 30)
    await delay(400)
    await shot(page, '03-board-left')
    await placeBoard(page, 'dock.edgeRight')
    await waitFor('看板搬回右架子', async () => (await readProject(page))?.boardShelf === 'right', 5000, 30)
    check(await mainChatSame(page), '左右都摆得过去,主聊天的 DOM 节点没换')
    await ensureOverview(page, `session-row-${project}`)

    process.stdout.write('\n[6/12] ③ 开线程:主聊天发 !tool thread_open → 消息底下挂出丙,就地变到受阻\n')
    const openArgs = { title: '线程 · 丙', instructions: `!tool exit ${JSON.stringify({ ok: false, summary: '要你定用哪个端口' })}` }
    await nextCall(record, 'session', 'send', { sessionId: project, text: `!tool thread_open ${JSON.stringify(openArgs)}` })
    const threadC = await waitFor('后端多了线程丙', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => c.parentSessionId === project && c.title === '线程 · 丙')?.id, 20_000, 100)
    const withCard = await waitFor('消息底下挂出丙', async () => {
      const read = await readProject(page)
      return read?.refs.some((r) => r.id === threadC) ? read : undefined
    }, 20_000, 30)
    const rowC = withCard.refs.find((r) => r.id === threadC)
    check(withCard.refs.length === 1 && rowC.text.includes('线程 · 丙'), `挂着一个线程(${rowC.text})`)
    check(!withCard.toolCards.some((text) => text.includes('线程 · 丙')), '开线程不再出现在工具卡里')
    await page.evaluate((id) => {
      window.__gateCardRow = document.querySelector(`[data-testid="thread-ref-${id}"]`)
    }, threadC)
    const blockedRow = await waitFor('丙变到受阻', async () => {
      const read = await readProject(page)
      const one = read?.refs.find((r) => r.id === threadC)
      return one?.status === 'blocked' ? one : undefined
    }, 20_000, 30)
    check(msg('projectView.state.blocked').some((w) => blockedRow.text.includes(w)) && blockedRow.text.includes('要你定用哪个端口'), `写状态与缺什么(${blockedRow.text})`)
    check(await page.evaluate((id) => document.querySelector(`[data-testid="thread-ref-${id}"]`) === window.__gateCardRow, threadC), '那一行是就地变的(同一个 DOM 节点)')
    check(await mainChatSame(page), '主聊天没被换掉(开线程不跳转)')
    await shot(page, '04-thread-card')

    process.stdout.write('\n[7/12] ④ 点丙:在右架子打开丙的会话 → 直接在输入框里回复 → 从看板回主聊天\n')
    await clickVisible(page, `[data-testid="thread-ref-open-${threadC}"]`)
    const onThread = await waitFor('丙的会话上屏、焦点在输入框里', async () => {
      const read = await readProject(page)
      return threadTitled(read, '线程 · 丙') && read.thread.composer && read.thread.focusInComposer && read.thread.messages.some((m) => m.text.includes('!tool exit')) ? read : undefined
    }, 10_000, 20)
    await delay(400)
    await shot(page, '05-thread-session')
    check(onThread.thread.shelf === 'right' && near(onThread.thread.main.width, onThread.thread.frame.width) && onThread.thread.frame.left >= onThread.main.right - 1, `线程开在右架子,不压主聊天(${onThread.thread.frame.left} / ${onThread.main.right})`)
    check(onThread.thread.title === '线程 · 丙', `右架子的标签只写线程标题(${onThread.thread.title})`)
    check(titled(onThread, '项目 · 己') && (await mainChatSame(page)), '主聊天还在中间,DOM 节点没换')
    check(onThread.refCurrent.join() === `thread-ref-open-${threadC}`, `消息底下那一行标着正开着(${onThread.refCurrent.join()})`)
    await page.keyboard.type('用 8080')
    await page.keyboard.press('Enter')
    await waitFor('丙自己的流里多了那句话', async () => (await readProject(page))?.thread?.messages.some((m) => m.role === 'user' && m.text.includes('用 8080')), 10_000, 30)
    await waitFor('后端丙不再卡住', async () => (await nextCall(record, 'task', 'list', { parentId: project })).items.find((t) => t.id === threadC)?.state !== 'ended', 20_000, 100)
    const boardBack = await showBoard(page)
    check(boardBack.boardOwner === project && boardBack.boardShelf === 'right' && boardBack.rows.length === 3, '点 Dock 瓦,看板回到右架子最前面,还是这个项目的')
    await clickVisible(page, '[data-testid="project-board-owner"]')
    const replied = await waitFor('回到主聊天,看板与消息底下那一行跟着变', async () => {
      const read = await readProject(page)
      const card = read?.refs.find((r) => r.id === threadC)
      const row = read?.rows.find((r) => r.id === threadC)
      return titled(read, '项目 · 己') && row && row.status !== 'blocked' && card?.status === row.status ? row : undefined
    }, 20_000, 30)
    check(true, `回复进了丙;点看板最上面那一行回到主聊天,丙在两处都换成「${replied.text}」`)

    process.stdout.write('\n[8/12] ⑤ 一次开三个、另写给丙一句\n')
    const before = (await readProject(page)).refs.find((r) => r.id === threadC).messageId
    const openLine = (title, instructions) => `!tool thread_open ${JSON.stringify({ title, instructions })}`
    const groupText = [
      openLine('要同意的', `!tool bash ${JSON.stringify({ command: 'curl -s http://127.0.0.1:9/' })}`),
      openLine('在做的', '!hang'),
      openLine('做完的', '!stream 60 50'),
      `!tool write ${JSON.stringify({ path: '#T3', content: '顺便补测试' })}`,
    ].join('\n')
    await nextCall(record, 'session', 'send', { sessionId: project, text: groupText })
    const asking = await waitFor('要同意的那个线程自己露出来', async () => (await readProject(page))?.refs.find((r) => r.status === 'waiting-approval'), 20_000, 30)
    check(asking.text.includes('curl'), `不用展开就看得见它想做什么(${asking.text})`)
    const finished = await waitFor('做完的停下来', async () => (await nextCall(record, 'task', 'list', { parentId: project })).items.find((t) => t.state === 'sleeping' && ![threadA, threadB, threadC].includes(t.id) && t.end?.outcome === 'completed')?.id, 20_000, 50)
    await nextCall(record, 'session', 'exit', { sessionId: finished, ok: true, summary: '都过了。' })
    const grouped = await waitFor('四个线程一行一个都在', async () => {
      const refs = (await readProject(page))?.refs ?? []
      return refs.length === 4 && refs.some((r) => r.status === 'running') && refs.some((r) => r.status === 'completed') ? refs : undefined
    }, 20_000, 30)
    check(new Set(grouped.map((r) => r.messageId)).size === 1 && grouped[0].messageId !== before && grouped.some((r) => r.id === threadC), '丙挪到最近写给它的那条消息底下,旧消息不留')
    check(grouped[0].id === threadC, `按开的先后排:先开的丙在最上(${grouped.map((r) => r.status).join(' / ')})`)
    await delay(600)
    await shot(page, '06-ref-group')
    const axeGroup = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="thread-refs"]').withTags(axeTags).analyze()
    check(axeGroup.violations.length === 0, '一组线程 axe 零违例', axeDetail(axeGroup))
    await clickVisible(page, `[data-testid="thread-ref-allow-${asking.id}"]`)
    await waitFor('点允许之后它不再等', async () => {
      const one = (await readProject(page))?.refs.find((r) => r.id === asking.id)
      return one !== undefined && one.status !== 'waiting-approval'
    }, 20_000, 30)
    check(true, '在主聊天里点「允许」,线程接着做')
    await delay(400)
    await shot(page, '06b-ref-allowed')
    check(isMsg(await projectLightOf(page, project), 'sessionSidebar.lightAttention'), '甲还卡着:侧栏项目那一行照旧亮点')

    process.stdout.write('\n[9/12] ⑥ 正文里的线程引用\n')
    await nextCall(record, 'session', 'send', { sessionId: project, text: '看 T3「线程 · 丙」与 T99,端口在 **#T3** 那边' })
    const mentioned = await waitFor('回复里两处 T3 都换成引用', async () => {
      const read = await readProject(page)
      const reply = read?.messages.findLast((m) => m.role === 'assistant' && m.text.includes('T99'))
      return reply?.mentions.length === 2 ? { reply, mentions: reply.mentions } : undefined
    }, 20_000, 50)
    check(mentioned.mentions.every((m) => m.text === '线程 · 丙' && m.icon), `画成「图标 + 标题」(${JSON.stringify(mentioned.mentions)})`)
    check(mentioned.reply.text.includes('看 线程 · 丙与 T99,端口在 线程 · 丙 那边'), `标题不写两遍,查不到的 T99 原样(${mentioned.reply.text})`)
    await delay(600)
    await shot(page, '07-mention')
    const axeMention = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] button[data-ref-kind="thread"]').withTags(axeTags).analyze()
    check(axeMention.violations.length === 0, '线程引用 axe 零违例', axeDetail(axeMention))
    await clickVisible(page, `[data-testid="thread-mention-${threadC}"]`)
    await waitFor('点引用进了丙', async () => { const read = await readProject(page); return threadTitled(read, '线程 · 丙') && titled(read, '项目 · 己') }, 10_000, 30)
    await showBoard(page)
    await clickVisible(page, '[data-testid="project-board-owner"]')
    await waitFor('回到主聊天', async () => titled(await readProject(page), '项目 · 己'), 10_000, 30)
    check(true, '点引用在右架子打开那个线程,主聊天不动')

    const readLine = `!tool read ${JSON.stringify({ path: '#T3' })}`
    await nextCall(record, 'session', 'send', { sessionId: project, text: `${readLine}\n${readLine}` })
    const readRow = await waitFor('读线程的工具行', async () => {
      await page.evaluate(() => {
        const card = [...document.querySelectorAll('[data-pane-on] [data-tool-card]')].filter((el) => !el.closest('[inert]')).at(-1)
        card?.querySelector('button[aria-expanded="false"]')?.click()
      })
      return (await readProject(page))?.mentions.find((m) => m.tag === 'SPAN')
    }, 20_000, 300)
    await delay(500)
    await shot(page, '07b-tool-row')
    check(readRow.text === '线程 · 丙' && !readRow.icon, '工具行里写线程标题,不写短号,也不重复画图标')

    process.stdout.write('\n[10/12] ⑦ 看板行尾标完成 / 重新打开(甲)\n')
    await clickVisible(page, `[data-testid="project-board-done-${threadA}"]`)
    const done = await waitFor('甲换成完成', async () => {
      const board = await readBoard(page)
      return board?.find((r) => r.id === threadA)?.status === 'completed' ? board : undefined
    }, 10_000, 20)
    check(done.slice(done.findIndex((r) => r.id === threadA)).every((r) => r.status === 'completed'), '甲沉到完成那一档')
    await waitFor('侧栏与瓦上的点灭了', async () => (await projectLightOf(page, project)) === null && !(await readProject(page)).tileDot, 10_000, 20)
    check(titled(await readProject(page), '项目 · 己'), '侧栏项目那一行与 Dock 瓦上的点都灭了;点行尾的钮不会顺带打开线程')
    await shot(page, '08-marked-done')
    await clickVisible(page, `[data-testid="project-board-reopen-${threadA}"]`)
    const reopened = await waitFor('甲回到按事实推的状态', async () => {
      const row = (await readBoard(page))?.find((r) => r.id === threadA)
      return row && row.status !== 'completed' ? row : undefined
    }, 10_000, 20)
    check(true, `重新打开:甲回到「${reopened.text}」`)

    process.stdout.write('\n[11/12] ⑧ 窄窗 ⑨ axe ⑩ 聊天标题\n')
    await delay(300)
    const axeBoard = await new AxeBuilder({ page }).setLegacyMode(true).include(BOARD).withTags(axeTags).analyze()
    check(axeBoard.violations.length === 0, '看板 axe 零违例', axeDetail(axeBoard))
    const firstSent = await sentRowsOf(page, threadC)
    check(firstSent[0]?.role === 'session' && firstSent[0].open && firstSent[0].text.includes('线程 · 丙') && !/T3/.test(firstSent[0].text), `线程写来的消息单独一种样子、点得开,不露出给模型看的来路行(${firstSent[0]?.text})`)
    await shot(page, '09-thread-report')
    const axeSent = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="sent-message"]').withTags(axeTags).analyze()
    check(axeSent.violations.length === 0, '线程消息 axe 零违例', axeDetail(axeSent))
    const axeCard = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="thread-refs"]').withTags(axeTags).analyze()
    check(axeCard.violations.length === 0, '消息底下的线程 axe 零违例', axeDetail(axeCard))

    check((await readProject(page)).boardOverflow <= 0, '看板不横向溢出')
    await setWindowWidth(app, page, 900)
    await delay(500)
    const narrow = await readProject(page)
    await shot(page, '10-narrow')
    const collapsed = await page.evaluate(() => document.querySelector('[data-shelf="right"]')?.hasAttribute('data-shelf-collapsed') ?? false)
    check(narrow.board === null && collapsed && narrow.pageOverflow <= 0 && narrow.main.right <= narrow.frame.right, `900 宽:右架子自己收成窄条,聊天 ${narrow.main.width} 不溢出`)
    await setWindowWidth(app, page, 1440)
    await delay(500)
    if ((await readProject(page)).board === null) await clickTestId(page, 'dock-tile-board')
    await waitFor('拉宽之后看板回来', async () => (await readProject(page))?.boardShelf === 'right', 5000, 30)

    // ⑩ 聊天标题:顶带左边那一格(会话的身份格)。
    const readTitle = () =>
      page.evaluate(() => {
        const tab = document.querySelector('[data-testid="topbar-tabs"] [role="tab"][aria-selected="true"]')
        const label = tab?.querySelector('span span:last-child, span > span') ?? null
        const named = [...(tab?.querySelectorAll('span') ?? [])].filter((el) => el.children.length === 0 && (el.textContent ?? '').trim()).at(-1) ?? label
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
          rect: named ? (() => { const r = named.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })() : null,
        }
      })
    const title0 = await readTitle()
    check(title0.renamable && title0.more === 0 && title0.text === '项目 · 己', `顶带左边目录名之后就是名字「${title0.text}」,没有 ⋯`)
    check(title0.fontSize === `${TITLE_FS}px` && Number(title0.fontWeight) === 500, `13px 中等字重(${title0.fontSize} / ${title0.fontWeight})`)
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
    await page.keyboard.type('(改过)')
    await page.keyboard.press('Enter')
    await waitFor('后端记下新名字', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => c.id === project)?.title === '项目 · 己(改过)', 10_000, 50)
    await waitFor('顶带与侧栏那一行都换了字', async () => {
      const title = await readTitle()
      const row = await page.evaluate((id) => [...document.querySelectorAll(`[data-testid="session-row-${id}"]`)].find((el) => !el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])'))?.textContent ?? '', project)
      return title.text === '项目 · 己(改过)' && row.includes('项目 · 己(改过)')
    }, 10_000, 30)
    check(true, '↵ 落定:后端、顶带、侧栏那一行都是新名字')
    await shot(page, '11-renamed')

    process.stdout.write('\n[12/12] ⑪ 编程会话开线程:看板跟着当前会话走;连线程一起删\n')
    await waitFor('点瓦收起看板(没拿焦点时第一下先送焦点)', async () => {
      if ((await readProject(page))?.board === null) return true
      await clickTestId(page, 'dock-tile-board')
      return undefined
    }, 5000, 400)
    const coding = (await nextCall(record, 'session', 'create', { kind: 'coding', title: '编程 · 庚', workdir })).id
    await waitFor('编程会话进了列表', () => page.evaluate((id) => Boolean(document.querySelector(`[data-testid="session-row-${id}"]`)), coding), 10_000, 30)
    await clickVisible(page, `[data-testid="session-row-${coding}"]`)
    await waitFor('打开编程会话,瓦不亮', async () => {
      const read = await readProject(page)
      return read?.main && !read.tileDot && titled(read, '编程 · 庚')
    }, 10_000, 30)
    check(true, '没有线程的编程会话:瓦不亮点')
    const codingArgs = { title: '线程 · 辛', instructions: `!tool exit ${JSON.stringify({ ok: false, summary: '等你给账号' })}` }
    await nextCall(record, 'session', 'send', { sessionId: coding, text: `!tool thread_open ${JSON.stringify(codingArgs)}` })
    const codingThread = await waitFor('后端多了线程辛', async () => (await nextCall(record, 'session', 'list', {})).items.find((c) => c.parentSessionId === coding)?.id, 20_000, 100)
    const codingOpened = await waitFor('消息底下挂出辛并变到受阻', async () => {
      const read = await readProject(page)
      return read?.refs.some((r) => r.id === codingThread && r.status === 'blocked') && read.tileDot ? read : undefined
    }, 20_000, 30)
    check(codingOpened.board === null, '看板没有自己弹开,瓦上亮点')
    check(isMsg(await projectLightOf(page, coding), 'sessionSidebar.lightAttention'), '列表里编程会话那一行亮点')
    await shot(page, '12-coding-thread')
    await clickTestId(page, 'dock-tile-board')
    const codingBoard = await waitFor('看板打开,里面是辛', async () => {
      const read = await readProject(page)
      return read?.rows.some((r) => r.id === codingThread) ? read : undefined
    }, 5000, 30)
    await delay(400)
    await shot(page, '13-coding-board')
    check(codingBoard.boardOwner === coding && codingBoard.rows.length === 1 && codingBoard.boardShelf === 'right', '看板换成这条会话的线程,仍在右架子')
    check((await sentRowsOf(page, codingThread)).length === 1, '编程会话的线程写来的消息也是单独一种样子')
    await page.evaluate((id) => {
      const row = [...document.querySelectorAll(`[data-testid="session-row-${id}"]`)].find((el) => !el.closest('[inert]'))
      const r = row.getBoundingClientRect()
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + r.height / 2 }))
    }, coding)
    const pick = (selector, labels) => page.evaluate(([sel, words]) => {
      const el = [...document.querySelectorAll(sel)].find((one) => words.includes((one.textContent ?? '').trim()))
      el?.click()
      return Boolean(el)
    }, [selector, labels])
    await waitFor('菜单里点删除', () => pick('[role="menu"] [role="menuitem"]', msg('expose.menuDelete')), 5000, 30)
    const confirmText = await waitFor('确认框', () => page.evaluate(() => document.querySelector('[role="alertdialog"]')?.textContent ?? undefined), 5000, 30)
    check(msg('sessionSidebar.deleteWithThreads').some((tpl) => confirmText.includes(tpl.replace('{name}', '编程 · 庚').replace('{n}', '1'))), `确认框写明连线程一起删(${confirmText})`)
    await shot(page, '14-coding-delete')
    await pick('[role="alertdialog"] button', msg('expose.deleteConfirmAction'))
    await waitFor('会话与线程都删了', async () => !(await nextCall(record, 'session', 'list', {})).items.some((c) => c.id === coding || c.id === codingThread), 10_000, 50)
    check(true, '确认之后会话和它的线程都删了')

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
