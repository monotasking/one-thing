#!/usr/bin/env node
/**
 * `gate:next-settings` —— 设置页「扩展」「连接器」「已授权」三页接新后端(S4-c)的离屏真机门。开关 `ONETHING_BACKEND_NEXT=1`
 * 开着,桌面自己拉起新后端(假服务商,门的测试扩展装着)。数据层接缝:`src/data/extensions-backend.ts`、
 * `src/data/mcp-connectors-backend.ts`、`src/data/permission-grants-backend.ts`。
 *
 * 预建:一个临时工作目录;独立起一台新后端,往设置 `permissions` 一节记两类放过的命令(`git status`、`ls`,记在那个目录的
 * 真实路径下 —— 与权限卡上点「以后不问」时后端记的同一个形);门自己写一只 stdio MCP 小脚本(一只回显工具)。然后:
 *  ① **扩展页列得出**:导航里有「扩展」「连接器」「已授权」三行;扩展页列出功能类扩展(对话规则、上下文压缩、自动翻译……),
 *    **没有任何服务商行**(后端 `extensions.list` 里清单自述 `provider` 的那几只 —— 含门装着的假服务商 —— 一只都不在,
 *    它们的名字也不在页上);axe 扫一遍;
 *  ② **行上的开关能切**:自动翻译那一行的开关切一下 → `settings.get('translate')` 的 `enabled` 翻过去,再切回来又翻回来
 *    (缺省值不假设:先读后端此刻那一格);没有开关格的扩展(定时器)行上没有开关;
 *  ③ **点进一只带设置的扩展,表单画出来,改一格后读回来是新值**:自动标题 → 详情、焦点在返回钮上 → 表单只画「标题最长几个字」
 *    一格 → 改成 31、失焦 → `settings.get('auto-title').maxChars === 31`;项目线程 → 「线程卡住时叫项目主聊天看一眼」那只开关
 *    切了 → `wakeLeadOnBlocked` 翻过去;详情里 axe 扫一遍;返回之后焦点回到那一行;
 *  ④ **连接器加一台**:对话框里填名字与那只小脚本的命令行 → 保存 → 行出现、状态「已连接」、1 只工具,设置里那一台 `approval: 'ask'`;
 *    **「调用前先问我」能切**:关掉 → 设置里 `approval: 'auto'`;
 *  ⑤ **已授权页**:列出放过的那两类(按工作目录分组,组头是目录名)→ 删 `ls` → 设置里只剩 `git status`、屏上那一行没了;
 *    「不问就用的连接器」里有刚才那一台 → 改回先问 → `approval: 'ask'`、那一行没了;「新会话直接动手」开关切一下 → `defaultYolo`
 *    翻过去;axe 扫一遍;
 *  ⑥ **连接器删掉**:删除 → 确认 → 行没了、设置里一台都不剩;
 *  全程页面零报错。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(不碰 `dist/` 与 `dist-electron/`)、屏外档、临时 `--user-data-dir`、
 * 新旧 store 全是临时目录、`file` 档钥匙、假服务商;输入走 `page.evaluate`(不动真光标);`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-settings [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickTestId,
  createGateRun,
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

/* ── 判据这一头(从字典里读,不抄)──────────────────────────────────────────── */

const DICTS = ['zh', 'en'].map((lang) => readFileSync(path.join(appRoot, `src/i18n/${lang}.ts`), 'utf-8'))
function msg(key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const values = DICTS.map((src) => new RegExp(`'${escaped}':\\s*['"]((?:[^'"\\\\]|\\\\.)*)['"]`).exec(src)?.[1]).filter(Boolean)
  if (values.length !== 2) throw new Error(`字典里读不到 ${key}`)
  return values
}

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

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
/**
 * 新后端下主题那一项还没接(`main.tsx` 启动表里 `startThemeSource` 自述 `LEGACY_RPC`),屏上是 `palette.css` 的静态值;设置页共用的
 * 那一档淡字(节标 `sectionTitle`、`sectionNote`、`settingRowHint`,以及与它们同色的行内说明)在它上面是 4.18:1,每一页都一样,
 * 不是这几页的事(与 `gate:next-network` 同一条判词;旧档 `gate:a11y` 在真主题下照判)。主题接上新后端那一笔把这一格删掉、照常判。
 * 别的规则照判。
 */
const PALETTE_ONLY_RULE = 'color-contrast'
const axeDetail = (result) => result.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', ')
async function axeSettings(page, label) {
  const result = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-testid="settings-panel"]').withTags(axeTags).disableRules([PALETTE_ONLY_RULE]).analyze()
  check(result.violations.length === 0, `axe:${label}零违例`, axeDetail(result))
}

/** 一只 stdio MCP 小脚本:一只回显工具(官方 SDK 的 server 那一半,与 next:smoke ⑫ 同一个配方)。 */
function writeMcpScript(dir) {
  const file = path.join(dir, 'gate-echo-mcp.mjs')
  writeFileSync(file, [
    `import { Server } from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server'))}`,
    `import { StdioServerTransport } from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))}`,
    "const server = new Server({ name: 'gate-echo', version: '1.0.0' }, { capabilities: { tools: {} } })",
    "server.setRequestHandler('tools/list', async () => ({ tools: [{ name: 'echo', description: '回显 text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] }))",
    "server.setRequestHandler('tools/call', async (request) => ({ content: [{ type: 'text', text: 'echo:' + request.params.arguments.text }] }))",
    'await server.connect(new StdioServerTransport())',
  ].join('\n'))
  return file
}

/* ── 页面里的几只手(一律 `page.evaluate`,不动真光标)──────────────────────── */

async function openSettingsPage(page, id) {
  if (!(await page.evaluate(() => Boolean(document.querySelector('[data-testid="settings-panel"]'))))) {
    await clickTestId(page, 'dock-tile-settings')
    await waitFor('设置开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="settings-panel"]'))), 10_000, 20)
  }
  await clickTestId(page, `settings-nav-${id}`)
  await waitFor(`设置页「${id}」上屏`, () => page.evaluate((pageId) => Boolean(document.querySelector(`[data-testid="settings-page-${pageId}"]`)), id), 10_000, 20)
}

const extensionRowIds = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid="extension-row"]')].map((el) => el.getAttribute('data-extension-id')))

/** 某一只扩展那一行里的开关:答 `aria-checked`(没有开关答 null)。 */
const rowSwitch = (page, id) => page.evaluate((target) => document.querySelector(`[data-testid="extension-row"][data-extension-id="${target}"] [role="switch"]`)?.getAttribute('aria-checked') ?? null, id)

async function clickIn(page, selector, label) {
  const ok = await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!(el instanceof HTMLElement)) return false
    el.click()
    return true
  }, selector)
  if (!ok) throw new Error(`点不到:${label}(${selector})`)
}

/** 给一只输入框填值(原生 setter + input 事件),再失焦 —— 与人「打完、点别处」同一个事件序。 */
async function fillAndBlur(page, selector, value) {
  const ok = await page.evaluate(({ sel, text }) => {
    const input = document.querySelector(sel)
    if (!(input instanceof HTMLInputElement)) return false
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.blur()
    return true
  }, { sel: selector, text: value })
  if (!ok) throw new Error(`输入框不在:${selector}`)
}

/** 对话框里第 n 只文字框填值(不失焦)。 */
async function fillDialogInput(page, index, value) {
  const ok = await page.evaluate(({ at, text }) => {
    const input = document.querySelectorAll('[data-testid="connectors-form"] input')[at]
    if (!(input instanceof HTMLInputElement)) return false
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  }, { at: index, text: value })
  if (!ok) throw new Error(`对话框里第 ${index + 1} 只输入框不在`)
}

const focusedTestId = (page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null)

const NARROW_PANEL_WIDTHS = [240, 320, 400, 560]
const WIDE_PANEL_WIDTHS = [561, 600, 1000]
const MEASURE_PANEL_HEIGHT = 320
const SCROLL_PROBE_PX = 40
const EDGE_TOLERANCE_PX = 0.5

const nearly = (a, b) => Math.abs(a - b) <= EDGE_TOLERANCE_PX

const settingsPageIds = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid^="settings-nav-"]')].map((el) => el.getAttribute('data-testid').slice('settings-nav-'.length)))

const measureSettingsInHost = (page, width) => page.evaluate(({ panelWidth, panelHeight, probe }) => {
  const panel = document.querySelector('[data-testid="settings-panel"]')
  const host = panel.parentElement
  host.style.width = `${panelWidth}px`
  host.style.height = `${panelHeight}px`
  const nav = panel.querySelector('nav')
  const content = panel.querySelector('[data-testid^="settings-page-"]')
  const box = (el) => {
    const { left, right, top, bottom, width: w, height: h } = el.getBoundingClientRect()
    return { left, right, top, bottom, width: w, height: h }
  }
  const scrolls = (el, axis) => {
    const overflow = getComputedStyle(el)[axis === 'scrollTop' ? 'overflowY' : 'overflowX']
    if (overflow !== 'auto' && overflow !== 'scroll') return false
    const before = el[axis]
    el[axis] = before + probe
    const moved = el[axis] !== before
    el[axis] = before
    return moved
  }
  return {
    layout: content.getAttribute('data-layout'),
    panel: box(panel),
    nav: box(nav),
    content: box(content),
    navDirection: getComputedStyle(nav).flexDirection,
    navTokenWidth: parseFloat(getComputedStyle(panel).getPropertyValue('--settings-nav-w')),
    navScrollsAcross: scrolls(nav, 'scrollLeft'),
    contentScrollsDown: scrolls(content, 'scrollTop'),
    descendantScrollsDown: [...content.querySelectorAll('*')].some((el) => scrolls(el, 'scrollTop')),
  }
}, { panelWidth: width, panelHeight: MEASURE_PANEL_HEIGHT, probe: SCROLL_PROBE_PX })

const clearSettingsHostSize = (page) => page.evaluate(() => {
  const host = document.querySelector('[data-testid="settings-panel"]').parentElement
  host.style.removeProperty('width')
  host.style.removeProperty('height')
})

const describeSettingsPanel = ({ nav, content }) => `导航 ${nav.width}×${nav.height},内容区 ${content.width}×${content.height}`

const stackedNarrowLayout = ({ panel, nav, content, navDirection }, width) => (
  navDirection === 'row'
  && nearly(nav.width, width)
  && nearly(nav.top, panel.top)
  && nearly(nav.bottom, content.top)
  && nearly(content.left, panel.left)
  && nearly(content.width, width)
  && nearly(content.bottom, panel.bottom)
)

const sideBySideWideLayout = ({ panel, nav, content, navDirection, navTokenWidth }, width) => (
  navDirection === 'column'
  && nearly(nav.width, navTokenWidth)
  && nearly(nav.top, panel.top)
  && nearly(nav.height, panel.height)
  && nearly(content.left, nav.right)
  && nearly(content.width, width - navTokenWidth)
  && nearly(content.top, panel.top)
  && nearly(content.height, panel.height)
)

async function main() {
  const run = createGateRun()
  try {
    process.stdout.write('\n[1/9] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-settings-gate-next-store-')
    const shellStore = await run.tempDir('next-settings-gate-shell-store-')
    const userDataDir = await run.tempDir('next-settings-gate-udd-')
    const workdir = realpathSync(await run.tempDir('next-settings-gate-work-'))
    const scripts = await run.tempDir('next-settings-gate-mcp-')
    const fakeHome = realpathSync(await run.tempDir('next-settings-gate-home-'))
    const env = { ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }), HOME: fakeHome }
    const mcpScript = writeMcpScript(scripts)

    process.stdout.write('\n[2/9] 预建(独立起一台新后端):两类放过的命令记在临时工作目录下\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    await nextCall(seeder.record, 'settings', 'patch', { id: 'permissions', patch: { commandRules: { [workdir]: ['git status', 'ls'] } } })
    await seeder.stop()

    process.stdout.write('\n[3/9] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    const call = (contract, name, body = {}) => nextCall(readNextDiscovery(nextStore) ?? record, contract, name, body)
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())
      win.setSize(1280, 860)
    })
    await waitFor('Dock 上的「设置」瓦就位', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="dock-tile-settings"]'))), 20_000)

    process.stdout.write('\n[4/9] ① 扩展页列得出,而且没有任何服务商行\n')
    await clickTestId(page, 'dock-tile-settings')
    await waitFor('设置开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="settings-panel"]'))), 10_000, 20)
    const nav = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="settings-nav-"]')].map((el) => el.getAttribute('data-testid').slice('settings-nav-'.length)))
    check(['extensions', 'connectors', 'permissions'].every((id) => nav.includes(id)), `导航里有「扩展」「连接器」「已授权」(列着:${nav.join(' / ')})`)
    await openSettingsPage(page, 'extensions')
    const rows = await waitFor('扩展列表画出来', async () => {
      const ids = await extensionRowIds(page)
      return ids.length >= 5 ? ids : undefined
    }, 15_000)
    const backendRows = await call('extensions', 'list', {})
    const providers = backendRows.filter((one) => one.provider)
    const features = backendRows.filter((one) => !one.provider)
    check(providers.length >= 5 && providers.some((one) => one.id === 'fake-provider'), `后端名册里清单自述是服务商的有 ${providers.length} 只(含门装着的假服务商)`, providers.map((one) => one.id).join(' '))
    check(providers.every((one) => !rows.includes(one.id)), '扩展页里没有任何服务商行', rows.join(' '))
    const pageText = await page.evaluate(() => document.querySelector('[data-testid="settings-page-extensions"]')?.textContent ?? '')
    check(providers.every((one) => !pageText.includes(one.name)), '服务商的名字也不在页上', providers.map((one) => one.name).join(' / '))
    check(JSON.stringify(rows) === JSON.stringify(features.map((one) => one.id)), `功能类扩展一只不少、按后端名册的顺序(${rows.length} 只)`, rows.join(' '))
    for (const [id, key] of [['agent', 'extension.agent.name'], ['history-compact', 'extension.history-compact.name'], ['translate', 'extension.translate.name'], ['mcp', 'extension.mcp.name']]) {
      const text = await page.evaluate((target) => document.querySelector(`[data-testid="extension-row"][data-extension-id="${target}"]`)?.textContent ?? '', id)
      check(msg(key).some((name) => text.includes(name)), `「${id}」那一行写的是人话名字`, text)
    }
    await shot(page, '01-extensions')
    await axeSettings(page, '扩展列表')

    process.stdout.write('\n[5/9] ② 行上的开关能切(缺省值不假设)\n')
    check((await rowSwitch(page, 'timer')) === null, '定时器那一行没有开关(它那一节设置里没有 enabled)')
    const translateBefore = (await call('settings', 'get', { id: 'translate' })).value.enabled
    check(typeof translateBefore === 'boolean' && (await rowSwitch(page, 'translate')) === String(translateBefore), `自动翻译那一行的开关与后端那一格一致(此刻 ${translateBefore})`)
    const translateSwitch = '[data-testid="extension-row"][data-extension-id="translate"] [role="switch"]'
    for (const want of [!translateBefore, translateBefore]) {
      // 写着的时候开关禁灰(律③):等上一下写完、开关能点了再点 —— 人也只能这么点。
      await waitFor('开关能点', () => page.evaluate((sel) => document.querySelector(sel)?.hasAttribute('disabled') === false, translateSwitch), 5_000, 20)
      await clickIn(page, translateSwitch, '自动翻译的开关')
      await waitFor(`settings.get('translate').enabled → ${want}`, async () => (await call('settings', 'get', { id: 'translate' })).value.enabled === want, 10_000)
      await waitFor('行上的开关跟着翻', async () => (await rowSwitch(page, 'translate')) === String(want), 5_000)
      check(true, `切一下:后端 enabled 变成 ${want},行上开关跟着翻`)
    }

    process.stdout.write('\n[6/9] ③ 点进带设置的扩展:表单画出来,改一格读回来是新值\n')
    await clickIn(page, '[data-testid="extension-row"][data-extension-id="auto-title"] [data-testid="extension-open"]', '自动标题那一行')
    await waitFor('详情上屏', () => page.evaluate(() => document.querySelector('[data-testid="extension-detail"]')?.getAttribute('data-extension-id') === 'auto-title'), 10_000, 20)
    check((await focusedTestId(page)) === 'extension-back', '进详情:焦点在「‹ 扩展」那颗钮上')
    const fields = await waitFor('表单画出来', async () => {
      const keys = await page.evaluate(() => [...document.querySelectorAll('[data-testid="settings-field"]')].map((el) => el.getAttribute('data-setting-key')))
      return keys.length > 0 ? keys : undefined
    }, 10_000)
    check(JSON.stringify(fields) === JSON.stringify(['maxChars']), '自动标题的表单只画「标题最长几个字」一格(开关在顶上,不在表单里再出现)', fields.join(' '))
    const label = await page.evaluate(() => document.querySelector('[data-testid="settings-field"][data-setting-key="maxChars"]')?.textContent ?? '')
    check(msg('extensionSetting.auto-title.maxChars').some((text) => label.includes(text)), '那一格的名字是人话', label)
    await fillAndBlur(page, '[data-testid="settings-field"][data-setting-key="maxChars"] input', '31')
    await waitFor("settings.get('auto-title').maxChars === 31", async () => (await call('settings', 'get', { id: 'auto-title' })).value.maxChars === 31, 10_000)
    check(true, '改成 31、失焦 → 后端读回来是 31')
    await shot(page, '02-extension-detail')
    await axeSettings(page, '扩展详情(带表单)')
    await clickTestId(page, 'extension-back')
    await waitFor('回到列表、焦点落回那一行', async () => (await focusedTestId(page)) === 'extension-open' && (await page.evaluate(() => document.activeElement?.closest('[data-testid="extension-row"]')?.getAttribute('data-extension-id'))) === 'auto-title', 5_000, 20)
    check(true, '返回之后焦点回到自动标题那一行')

    await clickIn(page, '[data-testid="extension-row"][data-extension-id="threads"] [data-testid="extension-open"]', '项目线程那一行')
    const wakeSwitch = '[data-testid="settings-field"][data-setting-key="wakeLeadOnBlocked"] [role="switch"]'
    await waitFor('项目线程的表单画出那只开关', () => page.evaluate((sel) => Boolean(document.querySelector(sel)), wakeSwitch), 10_000, 20)
    const wakeBefore = (await call('settings', 'get', { id: 'threads' })).value.wakeLeadOnBlocked
    await clickIn(page, wakeSwitch, '线程卡住时叫主聊天的开关')
    await waitFor(`threads.wakeLeadOnBlocked → ${!wakeBefore}`, async () => (await call('settings', 'get', { id: 'threads' })).value.wakeLeadOnBlocked === !wakeBefore, 10_000)
    check(true, `项目线程表单里的开关切了:后端 wakeLeadOnBlocked ${wakeBefore} → ${!wakeBefore}`)
    await clickTestId(page, 'extension-back')

    process.stdout.write('\n[7/9] ④ 连接器加一台、「调用前先问我」能切\n')
    await openSettingsPage(page, 'connectors')
    await waitFor('「添加连接器」能点(列表读到之前它是禁着的)', () => page.evaluate(() => document.querySelector('[data-testid="connectors-add"]')?.hasAttribute('disabled') === false), 10_000, 20)
    await clickTestId(page, 'connectors-add')
    await waitFor('对话框开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="connectors-form"]'))), 5_000, 20)
    await fillDialogInput(page, 0, '门回显')
    await fillDialogInput(page, 1, `"${process.execPath}" "${mcpScript}"`)
    await clickTestId(page, 'connectors-save')
    const server = await waitFor('设置里多了一台', async () => (await call('settings', 'get', { id: 'mcp' })).value.servers?.[0], 10_000)
    check(server.name === '门回显' && server.approval === 'ask' && server.transport === 'stdio' && server.command === process.execPath, `设置里那一台:id ${server.id}、缺省先问`, JSON.stringify({ ...server, args: undefined }))
    await waitFor('那一行连上了(1 只工具)', () => page.evaluate((id) => document.querySelector(`[data-testid="connector-row"][data-connector-id="${id}"]`)?.getAttribute('data-connector-status') === 'connected', server.id), 20_000)
    const cards = await call('mcp', 'servers', {})
    check(cards.servers[0]?.status === 'connected' && cards.servers[0]?.tools.length === 1, '后端也说连上了、1 只工具', JSON.stringify(cards.servers))
    const askState = () => page.evaluate((id) => {
      const switches = [...document.querySelectorAll(`[data-testid="connector-row"][data-connector-id="${id}"] [role="switch"]`)]
      return switches.length === 2 ? switches[1].getAttribute('aria-checked') : null
    }, server.id)
    check((await askState()) === 'true', '行上有「调用前先问我」开关,开着')
    await page.evaluate((id) => [...document.querySelectorAll(`[data-testid="connector-row"][data-connector-id="${id}"] [role="switch"]`)][1].click(), server.id)
    await waitFor("approval → 'auto'", async () => (await call('settings', 'get', { id: 'mcp' })).value.servers?.[0]?.approval === 'auto', 10_000)
    check((await askState()) === 'false', '关掉「调用前先问我」→ 设置里 approval 是 auto,行上开关关着')
    await shot(page, '03-connectors')
    await axeSettings(page, '连接器')

    process.stdout.write('\n[8/9] ⑤ 已授权页:删一条放过的命令、改回先问、新会话开关;⑥ 连接器删掉\n')
    await openSettingsPage(page, 'permissions')
    const listed = await waitFor('放过的命令列出来', async () => {
      const value = await page.evaluate(() => ({
        group: document.querySelector('[data-testid="command-rule-group"]')?.getAttribute('data-workdir') ?? null,
        name: document.querySelector('[data-testid="command-rule-group"]')?.textContent ?? null,
        rules: [...document.querySelectorAll('[data-command-rule]')].map((el) => el.getAttribute('data-command-rule')),
      }))
      return value.rules.length === 2 ? value : undefined
    }, 10_000)
    check(listed.group === workdir && listed.name === path.basename(workdir), `按工作目录分组,组头是目录名(${listed.name})`)
    check(JSON.stringify(listed.rules) === JSON.stringify(['git status', 'ls']), '两类放过的命令都在', listed.rules.join(' / '))
    await clickIn(page, '[data-command-rule="ls"] [data-testid="command-rule-remove"]', '「ls」那一行的删除')
    await waitFor('设置里只剩 git status', async () => JSON.stringify((await call('settings', 'get', { id: 'permissions' })).value.commandRules) === JSON.stringify({ [workdir]: ['git status'] }), 10_000)
    check(!(await page.evaluate(() => Boolean(document.querySelector('[data-command-rule="ls"]')))), '删 ls → 屏上那一行没了、设置里只剩 git status')
    await waitFor('不问就用的连接器里有那一台', () => page.evaluate((id) => Boolean(document.querySelector(`[data-testid="auto-connector"][data-connector-id="${id}"]`)), server.id), 10_000, 20)
    check(true, '「不问就用的连接器」里有刚才那一台')
    await shot(page, '04-permissions')
    await axeSettings(page, '已授权')
    await clickIn(page, `[data-testid="auto-connector"][data-connector-id="${server.id}"] [data-testid="auto-connector-ask"]`, '改回先问')
    await waitFor("approval → 'ask'", async () => (await call('settings', 'get', { id: 'mcp' })).value.servers?.[0]?.approval === 'ask', 10_000)
    await waitFor('那一行没了', () => page.evaluate(() => !document.querySelector('[data-testid="auto-connector"]')), 5_000, 20)
    check(true, '改回先问 → 设置里 approval 是 ask,那一行没了')
    const yoloBefore = (await call('settings', 'get', { id: 'permissions' })).value.defaultYolo
    const yoloLabels = msg('permissions.defaultYolo')
    await page.evaluate((labels) => [...document.querySelectorAll('[role="switch"]')].find((el) => labels.includes(el.getAttribute('aria-label')))?.click(), yoloLabels)
    await waitFor(`defaultYolo → ${!yoloBefore}`, async () => (await call('settings', 'get', { id: 'permissions' })).value.defaultYolo === !yoloBefore, 10_000)
    check(true, `「新会话直接动手」开关切了:defaultYolo ${yoloBefore} → ${!yoloBefore}`)

    await openSettingsPage(page, 'connectors')
    await clickIn(page, `[data-testid="connector-row"][data-connector-id="${server.id}"] [data-testid="connector-remove"]`, '连接器的删除')
    await waitFor('删除确认开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="connectors-remove-confirm"]'))), 5_000, 20)
    await clickTestId(page, 'connectors-remove-confirm')
    await waitFor('设置里一台都不剩', async () => ((await call('settings', 'get', { id: 'mcp' })).value.servers ?? []).length === 0, 10_000)
    check(!(await page.evaluate(() => Boolean(document.querySelector('[data-testid="connector-row"]')))), '删掉 → 行没了、设置里一台都不剩')
    await shot(page, '05-connectors-empty')

    process.stdout.write('\n[9/9] ⑦ 窄档:面板 ≤560 宽时导航在上横滚、内容区在下占满;再宽照旧左右两栏\n')
    await openSettingsPage(page, 'extensions')
    for (const width of WIDE_PANEL_WIDTHS) {
      const wide = await measureSettingsInHost(page, width)
      check(sideBySideWideLayout(wide, width), `${width} 宽:导航定宽在左、内容区吃剩下的`, describeSettingsPanel(wide))
    }
    for (const width of NARROW_PANEL_WIDTHS) {
      const narrow = await measureSettingsInHost(page, width)
      await shot(page, `06-settings-${width}`)
      check(stackedNarrowLayout(narrow, width), `${width} 宽:导航在上、内容区在下占满`, describeSettingsPanel(narrow))
      check(narrow.navScrollsAcross, `${width} 宽:导航能横向滚`)
      check(narrow.contentScrollsDown, `${width} 宽:表单页的内容区能滚`)
    }
    await openSettingsPage(page, 'models')
    for (const width of WIDE_PANEL_WIDTHS) {
      const wide = await measureSettingsInHost(page, width)
      check(wide.layout === 'fill' && sideBySideWideLayout(wide, width), `${width} 宽:吃满高度的那一页同样在导航右边`, describeSettingsPanel(wide))
    }
    for (const width of NARROW_PANEL_WIDTHS) {
      const narrow = await measureSettingsInHost(page, width)
      await shot(page, `07-settings-fill-${width}`)
      check(narrow.layout === 'fill' && stackedNarrowLayout(narrow, width), `${width} 宽:吃满高度的那一页同样在导航下面占满`, describeSettingsPanel(narrow))
      check(narrow.descendantScrollsDown, `${width} 宽:吃满高度的那一页自己能滚`)
    }
    const pageIds = await settingsPageIds(page)
    for (const width of NARROW_PANEL_WIDTHS) {
      const blank = []
      for (const id of pageIds) {
        await openSettingsPage(page, id)
        const narrow = await measureSettingsInHost(page, width)
        if (!stackedNarrowLayout(narrow, width)) blank.push(`${id}:${describeSettingsPanel(narrow)}`)
      }
      check(blank.length === 0, `${width} 宽:导航里的 ${pageIds.length} 页内容区都占满`, blank.join(' | '))
    }
    await clearSettingsHostSize(page)

    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-settings] ok —— ${results.length} 条断言:扩展页列得出且没有服务商行、行上开关、详情表单写回、连接器增删与「先问我」、已授权三节都走新后端、窄档内容区不塌\n`)
  } finally {
    await run.closeAll()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-settings] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
