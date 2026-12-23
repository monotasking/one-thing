#!/usr/bin/env node
/**
 * `gate:next-session-extras` —— 会话旁的三件事(10-26)接新后端的离屏真机门:AI 在后台起的命令、`@` 点名加载按需工具、
 * 「这一轮给 AI 带了什么」(上下文明细)。三块各自的三张状态表在它们自己的文件头:输入框顶上后台命令那一条
 * `src/composer/strips/background.tsx`、`@` 抽屉的工具那一组 `src/references/kinds/tool.ts`、聊天右边那条抽屉
 * `src/content/session-context/SessionContextDrawer.tsx`;数据层是 `src/data/{background-commands,tool-catalog,session-context}.ts`
 * 与它们在 `src/data/next/` 里的新实现(契约 `background`、`session.tools` / `loadTools` / `memorySources` / `budget`、
 * `extensions.list`、`agent.forSession`)。
 *
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商)。预建:工作目录里放一份 AGENTS.md(项目说明那一段)、
 * 门自己写的一台 stdio MCP 服务器(一只工具 `gate_echo`,按需工具 `mcp__echo__gate_echo`、集合 `mcp:echo`)配进设置、
 * 关掉工具前审查(审查员是假服务商,读不出结论就否决);两条编程会话 —— A 切成「直接动手」(bash 不出卡),B 一句都没发过。然后:
 *  ① **后台命令**:在 A 里发 `!tool bash {"command":"echo …; sleep 120","background":true}` → 输入框顶上出现
 *    「1 个后台命令在跑」那一条(报从点发送到它上屏的毫秒);点开:#1、命令、「已运行 …」;点「#1 的输出」→ 查看器开的就是
 *    后端答的那个输出文件、里面有 echo 的那一行;停止 → 那一行就地变成已退出、后端也说 exited;「清掉已退出的」→ 那一条
 *    整条不见、后端那张表空了;
 *  ② **@ 加载工具**:在 A 的输入框里打 `@echo` → 抽屉里有「工具」一组,列着 `mcp:echo`(1 只工具)与那只工具;点集合那一行
 *    → 输入框里落一枚工具记号、账本记 `tools/loaded`(by user,names mcp:echo);再打 `@echo` → 那两行写「已加载」;
 *    发一句 → 这一次请求的工具面(`session.budget` 的工具段)多了 `mcp__echo__gate_echo`,加载之前那一次没有;
 *  ③ **上下文明细**:点读数环 → 钉住的卡上点「明细」→ 聊天右边那条抽屉开着;五节都在:谁在回答(模型 / 思考 / 对话规则 /
 *    权限)、每次都带的说明(对话规则、工具用法、项目说明,各写来自谁)、每轮附上的现况(工作目录、日期)、能用的工具(内置一组
 *    有 bash,MCP 那一组有 `mcp__echo__gate_echo`)、对话历史(你的消息、AI 的回复);点开「项目说明」看得到 AGENTS.md 的原文;
 *    抽屉开着时扫一遍 axe;收起钮收得掉;B 一句都没发过 → 写「第一次发送后才知道各占多少」;
 *  全程页面零报错。
 *
 * 纪律(`scripts/lib/next-desktop-harness.mjs` 文件头):产物进门自己的构建目录(`--build-dir=`,不覆盖 `dist/` 与
 * `dist-electron/`)、屏外档、临时 `--user-data-dir`、新旧 store 与 HOME 全是临时目录、`file` 档钥匙、假服务商、不连真外网
 * (MCP 服务器是门自己写的本机 stdio 脚本);输入走 `page.evaluate` / CDP(只进这扇离屏窗,不动真光标);Dock 换成自动隐藏、
 * 停左边,界面语言钉成中文(判字的断言两种语言都认,钉住只为截图读得懂);`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-session-extras [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickComposerSend,
  clickTestId,
  createGateRun,
  ensureOverview,
  gateArgs,
  nextCall,
  nextGateEnv,
  prepareArtifacts,
  readNextDiscovery,
  typeIntoComposer,
  waitFor,
} from './lib/next-desktop-harness.mjs'
import { openSidebar } from './lib/shell-entries.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null
const require = createRequire(import.meta.url)

/* ── 判据这一头(从字典里读,不抄)──────────────────────────────────────────── */

const DICTS = ['zh', 'en'].map((lang) => readFileSync(path.join(appRoot, `src/i18n/${lang}.ts`), 'utf-8'))
function msg(key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const values = DICTS.map((src) => new RegExp(`'${escaped}':\\s*(['"])((?:(?!\\1)[^\\\\]|\\\\.)*)\\1`).exec(src)?.[2]).filter(Boolean)
  if (values.length !== 2) throw new Error(`字典里读不到 ${key}`)
  return values
}
/** 字典里带 `{占位}` 的那句换成一条正则(两种语言任一句对得上就算)。 */
function msgPattern(key) {
  return new RegExp(msg(key).map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\w+\\\}/g, '.+')).join('|'))
}
const isMsg = (text, key) => msg(key).includes((text ?? '').trim())

const STAGE_KEY = 'onething.stage'
const AGENTS_MD = '# 门的项目说明\n先读再改,改完跑测试。\n'
const BG_MARK = 'gate-bg-ready'
const BG_COMMAND = `echo ${BG_MARK}; sleep 120`
const MCP_SET = 'mcp:echo'
const MCP_TOOL = 'mcp__echo__gate_echo'

const results = []
function check(ok, label, detail = '') {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label}${detail ? ` —— ${detail}` : ''}`)
}

async function shot(page, name, selector) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  const file = path.join(shotsDir, `${name}.png`)
  if (selector) {
    const handle = await page.$(selector)
    if (handle) {
      await handle.screenshot({ path: file })
      return
    }
  }
  await page.screenshot({ path: file })
}

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const axeDetail = (result) => result.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', ')

/** 门自己的那台 stdio MCP 服务器(一只工具,回显 text)。 */
function writeEchoServer(dir) {
  const script = path.join(dir, 'echo-mcp-server.cjs')
  writeFileSync(script, [
    `const { Server } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/server'))})`,
    `const { StdioServerTransport } = require(${JSON.stringify(require.resolve('@modelcontextprotocol/server/stdio'))})`,
    "const server = new Server({ name: 'echo', version: '1.0.0' }, { capabilities: { tools: {} } })",
    "server.setRequestHandler('tools/list', async () => ({ tools: [{ name: 'gate_echo', description: '回显 text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] }))",
    "server.setRequestHandler('tools/call', async (request) => ({ content: [{ type: 'text', text: 'echo:' + request.params.arguments.text }] }))",
    'server.connect(new StdioServerTransport())',
  ].join('\n'))
  return script
}

/** 打开这条会话(新会话列表里点它那一行;总览不在前面就先从 Dock 叫出来)。 */
async function enterSession(page, id) {
  const overviewShown = await page.evaluate(() => [...document.querySelectorAll('[data-testid="expose-nav"]')].some((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0))
  if (!overviewShown) {
    await openSidebar(page)
    await waitFor('会话总览叫到前面', () => page.evaluate(() => [...document.querySelectorAll('[data-testid="expose-nav"]')].some((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)), 10_000, 20)
  }
  await ensureOverview(page, `session-row-${id}`)
  const ok = await page.evaluate((testId) => {
    const row = [...document.querySelectorAll(`[data-testid="${testId}"]`)].find((el) => !el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])'))
    if (!(row instanceof HTMLElement)) return false
    row.click()
    return true
  }, `session-row-${id}`)
  if (!ok) throw new Error(`点不到会话 ${id}`)
  await waitFor(`会话列表里 ${id} 那一行选中`, () => page.evaluate((testId) => [...document.querySelectorAll(`[data-testid="${testId}"]`)].some((el) => !el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])') && el.getAttribute('aria-selected') === 'true'), `session-row-${id}`), 10_000, 20)
  await waitFor('那一条的输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))), 10_000, 20)
}

async function settledTurns(record, sessionId, turns) {
  return waitFor(`会话 ${sessionId} 的第 ${turns} 轮收场`, async () => {
    const fold = await nextCall(record, 'session', 'get', { sessionId })
    const replies = fold.messages.filter((m) => m.role === 'assistant')
    return replies.length >= turns && replies.every((m) => m.status !== 'streaming') ? fold : undefined
  }, 30_000, 50)
}

/** 活动那一层输入框顶上后台命令那一条(按它的无障碍名认)。 */
const readBackgroundBar = (page, labels) => page.evaluate((names) => {
  const bar = [...document.querySelectorAll('[data-pane-on] [data-testid="composer-panel"] button[aria-label]')].find((el) => names.includes(el.getAttribute('aria-label')))
  return bar ? { text: (bar.textContent ?? '').trim(), expanded: bar.getAttribute('aria-expanded') } : null
}, labels)

const backgroundRow = (page, number) => page.evaluate((n) => {
  const row = document.querySelector(`[data-pane-on] [data-testid="background-row-${n}"]`)
  if (!row) return null
  return {
    running: row.getAttribute('data-running'),
    command: row.querySelector('[data-testid="background-command"]')?.textContent ?? '',
    state: row.querySelector('[data-testid="background-state"]')?.textContent ?? '',
  }
}, number)

/** 光标放进活动那一层输入框的末尾(真的 focus,只在这扇离屏窗里)。 */
const focusComposerEnd = (page) => page.evaluate(() => {
  const box = document.querySelector('[data-pane-on] [data-testid="composer-input"]')
  if (!(box instanceof HTMLElement)) return false
  box.focus()
  const range = document.createRange()
  range.selectNodeContents(box)
  range.collapse(false)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  return true
})

/** 活动那一层的 `@` 抽屉:组头与每一行(名字 / 说明 / 尾巴)。 */
const readPickDrawer = (page) => page.evaluate(() => {
  const root = document.querySelector('[data-pane-on] [data-testid="composer-drawer"]')
  if (!root) return null
  return {
    heads: [...root.querySelectorAll('[class*="pickHead"]')].map((el) => (el.textContent ?? '').trim()),
    rows: [...root.querySelectorAll('[class*="pickRow"]')].map((row) => ({
      name: row.querySelector('[class*="pickMono"]')?.textContent ?? '',
      desc: row.querySelector('[class*="pickDesc"]')?.textContent ?? '',
      meta: row.querySelector('[class*="pickUsage"]')?.textContent ?? '',
    })),
  }
})

/** 上一次请求的工具面(`session.budget` 的工具段)。 */
async function budgetTools(record, sessionId) {
  const budget = await nextCall(record, 'session', 'budget', { sessionId })
  return budget ? budget.budget.segments.filter((segment) => segment.group === 'tools').map((segment) => segment.name) : []
}

/** 抽屉(上下文明细)此刻的样子。 */
const readContextDrawer = (page) => page.evaluate(() => {
  const root = [...document.querySelectorAll('[data-pane-on] [data-testid="session-context"]')].find((el) => el.hasAttribute('data-open'))
  if (!root) return null
  const section = (id) => root.querySelector(`[data-testid="session-context-section-${id}"]`)
  const rows = (id) => [...(section(id)?.querySelectorAll('[data-testid^="session-context-row-"]') ?? [])].map((row) => (row.textContent ?? '').trim())
  return {
    title: root.querySelector('h2')?.textContent ?? '',
    usage: root.querySelector('[data-testid="session-context-usage"]')?.textContent ?? null,
    unmeasured: root.querySelector('[data-testid="session-context-unmeasured"]')?.textContent ?? null,
    sections: [...root.querySelectorAll('[data-testid^="session-context-section-"]')].map((el) => el.querySelector('h3')?.textContent ?? ''),
    who: [...(root.querySelectorAll('[data-testid="session-context-who"] dt') ?? [])].map((dt) => `${dt.textContent}=${dt.nextElementSibling?.textContent ?? ''}`),
    system: rows('system'),
    turn: rows('turn'),
    tools: [...root.querySelectorAll('[data-testid^="session-context-tools-"]')].map((group) => (group.textContent ?? '').trim()),
    history: rows('history'),
  }
})

/** 点读数环 → 钉住的卡上点「明细」→ 等抽屉开着。答从点「明细」到抽屉开着的毫秒。 */
async function openContextDrawer(page) {
  await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="composer-context-ring"]')?.click())
  await waitFor('读数卡钉住、卡上有「明细」', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-context-details"]'))), 10_000, 20)
  const clickedAt = Date.now()
  await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="composer-context-details"]')?.click())
  await waitFor('上下文明细抽屉开着', async () => (await readContextDrawer(page)) !== null, 15_000, 20)
  const openedMs = Date.now() - clickedAt
  // 开的动画(--dur-land)放完再往下量 / 截图:外壳宽到 --side-drawer-w 才算落定。
  await waitFor('抽屉宽到落定', () => page.evaluate(() => {
    const root = [...document.querySelectorAll('[data-pane-on] [data-testid="session-context"]')].find((el) => el.hasAttribute('data-open'))
    const inner = root?.firstElementChild
    return root && inner ? Math.abs(root.getBoundingClientRect().width - inner.getBoundingClientRect().width) < 1 : false
  }), 5000, 20)
  return openedMs
}

async function main() {
  const run = createGateRun()
  const timings = {}
  try {
    process.stdout.write('\n[1/6] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-extras-gate-next-store-')
    const shellStore = await run.tempDir('next-extras-gate-shell-store-')
    const userDataDir = await run.tempDir('next-extras-gate-udd-')
    const workdir = realpathSync(await run.tempDir('next-extras-gate-work-'))
    const fakeHome = realpathSync(await run.tempDir('next-extras-gate-home-'))
    const mcpDir = realpathSync(await run.tempDir('next-extras-gate-mcp-'))
    writeFileSync(path.join(workdir, 'AGENTS.md'), AGENTS_MD)
    const mcpScript = writeEchoServer(mcpDir)
    const env = { ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }), HOME: fakeHome }

    process.stdout.write('\n[2/6] 预建(独立起一台新后端):MCP 服务器配进设置、关工具前审查;编程会话 A(直接动手)与 B(一句没发)\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    await nextCall(seeder.record, 'settings', 'patch', { id: 'mcp', patch: { servers: [{ id: 'echo', name: 'echo', transport: 'stdio', command: process.execPath, args: [mcpScript] }] } })
    await nextCall(seeder.record, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    const sessionA = (await nextCall(seeder.record, 'session', 'create', { title: '会话旁 · 编程', workdir })).id
    const sessionB = (await nextCall(seeder.record, 'session', 'create', { title: '会话旁 · 一句没发', workdir })).id
    await nextCall(seeder.record, 'session', 'configure', { sessionId: sessionA, set: { yolo: true } })
    await seeder.stop()

    process.stdout.write('\n[3/6] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1);Dock 改成自动隐藏、停左边;界面用中文\n')
    const { app, page, cdp } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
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
      win.setSize(1440, 900)
    })
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await waitFor('MCP 服务器连上,工具目录里有那个集合', async () => {
      const catalog = await nextCall(record, 'session', 'tools', { sessionId: sessionA })
      return catalog.items.some((item) => item.name === MCP_SET) ? catalog : undefined
    }, 30_000, 100)

    process.stdout.write('\n[4/6] ① 后台命令:AI 起一条 → 输入框顶上那一条 → 看输出 → 停止 → 清掉已退出的\n')
    await enterSession(page, sessionA)
    await typeIntoComposer(page, `!tool bash ${JSON.stringify({ command: BG_COMMAND, background: true })}`)
    const sentAt = Date.now()
    await clickComposerSend(page)
    const bar = await waitFor('输入框顶上出现「1 个后台命令在跑」', async () => {
      const value = await readBackgroundBar(page, msg('background.title'))
      return value && msgPattern('background.barRunning').test(value.text) ? value : undefined
    }, 30_000, 20)
    timings.barShown = Date.now() - sentAt
    check(bar.text.includes('1'), `条上写「${bar.text}」(点发送 → 上屏 ${timings.barShown}ms)`)
    await settledTurns(record, sessionA, 1)
    const [listed] = (await nextCall(record, 'background', 'list', { sessionId: sessionA })).items
    check(listed?.number === 1 && listed.status === 'running' && listed.command === BG_COMMAND, `后端那张表:#1 在跑、命令是那一句(输出文件 ${listed?.outputFile})`)
    await page.evaluate((names) => {
      const button = [...document.querySelectorAll('[data-pane-on] [data-testid="composer-panel"] button[aria-label]')].find((el) => names.includes(el.getAttribute('aria-label')))
      button?.click()
    }, msg('background.title'))
    const row = await waitFor('抽屉里 #1 那一行', () => backgroundRow(page, 1), 10_000, 20)
    check(row.running === 'true' && row.command === BG_COMMAND && msgPattern('background.running').test(row.state), `#1:命令「${row.command}」、${row.state}`)
    await shot(page, '01-background-drawer', '[data-pane-on] [data-testid="composer-panel"]')

    // 输出文件按 500ms 一批落盘(`toolkit-tool-bash-background.ts`);查看器读的是打开那一刻的盘上内容,先等 echo 那一行落盘。
    await waitFor('echo 那一行落进输出文件', () => readFileSync(listed.outputFile, 'utf8').includes(BG_MARK), 10_000, 50)
    await clickTestId(page, 'background-output-1')
    const viewer = await waitFor('查看器开的是那个输出文件、里面有 echo 那一行', () => page.evaluate((mark) => {
      const view = document.querySelector('[data-testid="file-viewer"]')
      const text = document.querySelector('[data-testid="viewer-body"]')?.textContent ?? ''
      return view && text.includes(mark) ? { path: view.getAttribute('data-viewer-path'), text } : undefined
    }, BG_MARK), 15_000, 20).catch(async (error) => {
      await shot(page, '02-background-output-failed')
      const seen = await page.evaluate(() => ({
        viewers: [...document.querySelectorAll('[data-testid="file-viewer"]')].map((el) => el.getAttribute('data-viewer-path')),
        body: (document.querySelector('[data-testid="viewer-body"]')?.textContent ?? '').slice(0, 200),
        honest: (document.querySelector('[data-testid="file-viewer"]')?.textContent ?? '').slice(0, 300),
      }))
      throw new Error(`${error.message}\n页面上:${JSON.stringify(seen)}`)
    })
    check(viewer.path === listed.outputFile, `查看器在看的就是后端答的输出文件(${viewer.path})`)
    await shot(page, '02-background-output')

    await enterSession(page, sessionA)
    if (!(await backgroundRow(page, 1))) {
      await page.evaluate((names) => {
        const button = [...document.querySelectorAll('[data-pane-on] [data-testid="composer-panel"] button[aria-label]')].find((el) => names.includes(el.getAttribute('aria-label')))
        button?.click()
      }, msg('background.title'))
      await waitFor('回到会话后再展开那一条', () => backgroundRow(page, 1), 10_000, 20)
    }
    const stopAt = Date.now()
    await clickTestId(page, 'background-stop-1')
    const stopped = await waitFor('那一行就地变成已退出', async () => {
      const value = await backgroundRow(page, 1)
      return value?.running === 'false' ? value : undefined
    }, 15_000, 20)
    timings.stop = Date.now() - stopAt
    check(msgPattern('background.killed').test(stopped.state) || msgPattern('background.exitCode').test(stopped.state), `停止之后那一行写「${stopped.state}」(${timings.stop}ms)`)
    const afterStop = (await nextCall(record, 'background', 'list', { sessionId: sessionA })).items
    check(afterStop.length === 1 && afterStop[0].status === 'exited', '后端也说 #1 已退出')
    const idleBar = await readBackgroundBar(page, msg('background.title'))
    check(Boolean(idleBar) && msgPattern('background.barExited').test(idleBar.text), `条上换成「${idleBar?.text}」`)
    await shot(page, '03-background-stopped', '[data-pane-on] [data-testid="composer-panel"]')
    await clickTestId(page, 'background-clear')
    await waitFor('清掉之后那一条整条不见', async () => (await readBackgroundBar(page, msg('background.title'))) === null, 10_000, 20)
    check((await nextCall(record, 'background', 'list', { sessionId: sessionA })).items.length === 0, '清掉已退出的:后端那张表空了,条不见了')

    process.stdout.write('\n[5/6] ② @ 加载工具:抽屉里「工具」一组 → 点集合 → 记号 + tools/loaded → 已加载 → 下一次请求的工具面多了它\n')
    const toolsBefore = await budgetTools(record, sessionA)
    check(!toolsBefore.includes(MCP_TOOL), `加载之前那一次请求的工具面没有 ${MCP_TOOL}`, toolsBefore.join(' '))
    await typeIntoComposer(page, '')
    await focusComposerEnd(page)
    await cdp.send('Input.insertText', { text: '@echo' })
    const drawer = await waitFor('@echo 的抽屉里有「工具」一组', async () => {
      const value = await readPickDrawer(page)
      return value && value.rows.some((one) => one.name === MCP_SET) ? value : undefined
    }, 15_000, 20)
    const setRow = drawer.rows.find((one) => one.name === MCP_SET)
    const toolRow = drawer.rows.find((one) => one.name === MCP_TOOL)
    check(drawer.heads.some((head) => isMsg(head, 'toolCatalog.group')), `组头「${drawer.heads.join(' / ')}」里有「工具」`)
    check(msgPattern('toolCatalog.setSize').test(setRow.desc) && Boolean(toolRow), `${MCP_SET} 写「${setRow.desc}」,${MCP_TOOL} 也在(说明「${toolRow?.desc}」)`)
    check(!setRow.meta && !toolRow.meta, '还没加载:两行都没写「已加载」')
    await shot(page, '04-at-tools', '[data-pane-on] [data-testid="composer-panel"]')
    await page.evaluate((name) => {
      const row = [...document.querySelectorAll('[data-pane-on] [data-testid="composer-drawer"] [class*="pickRow"]')].find((node) => node.querySelector('[class*="pickMono"]')?.textContent === name)
      row?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    }, MCP_SET)
    const chip = await waitFor('输入框里落下一枚工具记号', () => page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="composer-input"] [data-ref][data-kind="tool"]')?.getAttribute('data-ref') ?? undefined), 10_000, 20)
    check(JSON.parse(chip).name === MCP_SET, `记号指着 ${MCP_SET}`)
    const loaded = await waitFor('账本记了 tools/loaded(by user)', async () => {
      const { records } = await nextCall(record, 'session', 'ledger', { sessionId: sessionA })
      return records.find((one) => one.type === 'tools/loaded')
    }, 10_000, 50)
    check(loaded.data.by === 'user' && JSON.stringify(loaded.data.names) === JSON.stringify([MCP_SET]), `tools/loaded:${JSON.stringify(loaded.data)}`)
    await cdp.send('Input.insertText', { text: '查一下' })
    await shot(page, '05-at-tool-chip', '[data-pane-on] [data-testid="composer-panel"]')
    await clickComposerSend(page)
    await settledTurns(record, sessionA, 2)
    const bubbleChip = await waitFor('发出去的那句话里那枚工具记号留在气泡里', () => page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-pane-on] [data-message-id][data-role="user"]')]
      return rows.at(-1)?.querySelector('[data-ref-kind="tool"]')?.textContent ?? undefined
    }), 10_000, 20)
    check(bubbleChip.includes(MCP_SET), `气泡里那枚记号写着 ${MCP_SET}(这条会话里加载过它的标记)`)
    const toolsAfter = await budgetTools(record, sessionA)
    check(toolsAfter.includes(MCP_TOOL), `下一次请求的工具面多了 ${MCP_TOOL}`, toolsAfter.join(' '))

    await typeIntoComposer(page, '')
    await focusComposerEnd(page)
    await cdp.send('Input.insertText', { text: '@echo' })
    const again = await waitFor('再打 @echo:加载过的写「已加载」', async () => {
      const value = await readPickDrawer(page)
      return value?.rows.some((one) => one.name === MCP_SET && one.meta) ? value : undefined
    }, 15_000, 20)
    check(again.rows.filter((one) => one.name === MCP_SET || one.name === MCP_TOOL).every((one) => isMsg(one.meta, 'toolCatalog.loaded')), '集合与那只工具都写「已加载」')
    await shot(page, '06-at-tools-loaded')
    await typeIntoComposer(page, '')

    process.stdout.write('\n[6/6] ③ 上下文明细:读数环 → 明细 → 抽屉五节、来源、原文、全文;axe;一句没发过的会话\n')
    timings.drawer = await openContextDrawer(page)
    const view = await waitFor('抽屉五节都画出来(工具那一节有 MCP 那一组)', async () => {
      const value = await readContextDrawer(page)
      return value && value.sections.length === 5 && value.tools.some((group) => group.includes(MCP_TOOL)) && value.history.length > 0 ? value : undefined
    }, 15_000, 20)
    check(isMsg(view.title, 'sessionContext.title'), `抽屉的名字「${view.title}」(点「明细」→ 开着 ${timings.drawer}ms)`)
    check(['sessionContext.who', 'sessionContext.system', 'sessionContext.turn', 'sessionContext.tools', 'sessionContext.history'].every((key, i) => msg(key).some((text) => view.sections[i].startsWith(text))), `五节依次是「${view.sections.join(' / ')}」`)
    check(Boolean(view.usage), `顶上写上一次请求用了多少「${view.usage}」`)
    check(view.who.some((line) => line.includes('fake')) && view.who.some((line) => msg('composer.permissionDirect').some((text) => line.endsWith(text))), `谁在回答:${view.who.join(' · ')}`)
    const system = view.system.join(' | ')
    check(view.system.some((line) => line.startsWith('对话规则') && /来自\s*对话规则/.test(line)) && view.system.some((line) => line.startsWith('工具用法')) && view.system.some((line) => line.startsWith('项目说明') && /来自\s*项目说明/.test(line)), `每次都带的说明各写来自谁:${system}`)
    check(view.turn.some((line) => line.startsWith('工作目录') && /来自\s*工作环境/.test(line)) && view.turn.some((line) => line.startsWith('日期')), `每轮附上的现况:${view.turn.join(' | ')}`)
    check(view.tools.some((group) => group.startsWith(msg('sessionContext.builtin')[0]) && group.includes('bash')) && view.tools.some((group) => group.includes(MCP_TOOL)), `能用的工具按来源分组:${view.tools.map((group) => group.slice(0, 60)).join(' | ')}`)
    check(view.history.some((line) => line.startsWith('你的消息')) && view.history.some((line) => line.startsWith('AI 的回复')), `对话历史:${view.history.join(' | ')}`)
    await page.evaluate(() => {
      const row = document.querySelector('[data-pane-on] [data-testid="session-context-row-system:project"] [data-testid="session-context-toggle"]')
      row?.click()
    })
    const projectText = await waitFor('点开项目说明看得到原文', () => page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="session-context-row-system:project"] [data-testid="session-context-text"]')?.textContent ?? undefined), 10_000, 20)
    check(projectText.includes('先读再改,改完跑测试。'), '项目说明的原文就是 AGENTS.md 那几行(包在 project-instructions 里)')
    await shot(page, '07-context-drawer')
    const axe = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="session-context"]').withTags(axeTags).analyze()
    check(axe.violations.length === 0, 'axe:上下文明细抽屉开着时零违例', axeDetail(axe))
    const partsNode = await page.evaluateHandle(() => document.querySelector('[data-pane-on] [data-testid="session-context-section-system"]'))
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="session-context-mode"] [data-value="full"]')?.click())
    const full = await waitFor('点「全文」:屏上那份与后端 requestPreview 逐字相同', async () => {
      const shown = await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="session-context-full-text"]')?.textContent ?? undefined)
      if (shown === undefined) return undefined
      const answer = (await nextCall(record, 'session', 'requestPreview', { sessionId: sessionA })).text
      return shown === answer ? shown : undefined
    }, 15_000, 50)
    check(true, `全文与后端 requestPreview 逐字相同(${full.length} 字)`)
    check(full.includes('<project-instructions>') && full.includes('先读再改,改完跑测试。') && full.includes(MCP_TOOL) && full.includes('<system-reminder>'), '全文里有项目说明、MCP 那只工具和环境块')
    const fullActions = await page.evaluate(() => ['session-context-full-copy', 'session-context-full-export'].map((id) => document.querySelector(`[data-pane-on] [data-testid="${id}"]`)?.disabled))
    check(fullActions.every((disabled) => disabled === false), `复制、导出两颗钮可点(disabled=${fullActions.join(',')})`)
    check(await partsNode.evaluate((node) => node?.isConnected === true && node.closest('[hidden]') !== null), '分块那一面藏着、没有卸载')
    await shot(page, '07b-context-full')
    const axeFull = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-pane-on] [data-testid="session-context"]').withTags(axeTags).analyze()
    check(axeFull.violations.length === 0, 'axe:全文开着时零违例', axeDetail(axeFull))
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="session-context-mode"] [data-value="parts"]')?.click())
    await waitFor('切回「分块」', () => partsNode.evaluate((node) => node?.isConnected === true && node.closest('[hidden]') === null), 10_000, 20)
    check(true, '切回分块:还是原来那一个 DOM 节点')
    await partsNode.dispose()
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="session-context-close"]')?.click())
    await waitFor('收起钮收得掉', async () => (await readContextDrawer(page)) === null, 10_000, 20)
    check(true, '收起钮收起了抽屉')

    await enterSession(page, sessionB)
    await openContextDrawer(page)
    const fresh = await waitFor('一句没发过的会话:写「第一次发送后才知道各占多少」', async () => {
      const value = await readContextDrawer(page)
      return value?.unmeasured ? value : undefined
    }, 15_000, 20)
    check(isMsg(fresh.unmeasured, 'sessionContext.unmeasured') && fresh.system.length > 0, `没发过:「${fresh.unmeasured}」,各块照列(说明 ${fresh.system.length} 段)`)
    await shot(page, '08-context-unmeasured')

    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n  读数:点发送 → 后台命令那一条上屏 ${timings.barShown}ms;停止 → 那一行变已退出 ${timings.stop}ms;点「明细」→ 抽屉开着 ${timings.drawer}ms\n`)
    process.stdout.write(`\n[gate:next-session-extras] ok —— ${results.length} 条断言:后台命令看得见、看得了输出、停得了、清得掉;@ 点名加载按需工具、下一次请求工具面多了它;上下文明细五节、来源、原文、全文都走新后端\n`)
  } finally {
    await run.closeAll()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-session-extras] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
