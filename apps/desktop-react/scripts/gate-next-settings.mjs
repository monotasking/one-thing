#!/usr/bin/env node
/**
 * `gate:next-settings` —— 设置页「扩展」「连接器」「权限」三页接新后端(S4-c)的离屏真机门。开关 `ONETHING_BACKEND_NEXT=1`
 * 开着,桌面自己拉起新后端(假服务商,门的测试扩展装着)。数据层接缝:`src/data/extensions-backend.ts`、
 * `src/data/mcp-connectors-backend.ts`、`src/data/permission-grants-backend.ts`。
 *
 * 预建:一个临时工作目录;独立起一台新后端,往设置 `permissions` 一节记两类放过的命令(`git status`、`ls`,记在那个目录的
 * 真实路径下 —— 与权限卡上点「以后不问」时后端记的同一个形);门自己写一只 stdio MCP 小脚本(一只回显工具)。然后:
 *  ① **扩展页列得出**:导航里有「扩展」「连接器」「权限」三行;扩展页列出功能类扩展(对话规则、上下文压缩、自动翻译……),
 *    **没有任何服务商行**(后端 `extensions.list` 里清单自述 `provider` 的那几只 —— 含门装着的假服务商 —— 一只都不在,
 *    它们的名字也不在页上);axe 扫一遍;
 *  ② **详情头上的开关能切**:点进自动翻译,开关切一下 → `settings.get('translate')` 的 `enabled` 翻过去,再切回来又翻回来
 *    (缺省值不假设:先读后端此刻那一格);列表行上没有开关;
 *  ③ **带设置的扩展,表单画出来,改一格后读回来是新值**:自动标题 → 表单只画「标题最长几个字」一格 → 改成 31、失焦 →
 *    `settings.get('auto-title').maxChars === 31`;详情里 axe 扫一遍;
 *  ③b **Skill 页**:撞名、缺密钥、读不了的都写出来;工具设置里填密钥、开关自动运行,后端跟着变;
 *  ④ **连接器加一台**:对话框里填名字与那只小脚本的命令行 → 保存 → 行出现、状态「已连接」、1 只工具,设置里那一台 `approval: 'ask'`;
 *    **「调用工具前」能换**:换成直接调用 → 设置里 `approval: 'auto'`;
 *  ⑤ **权限页**:列出放过的那两类(按工作目录分组,组头是路径)→ 删 `ls` → 设置里只剩 `git status`、屏上那一行没了;
 *    「不问就用的连接器」里有刚才那一台 → 改回先问 → `approval: 'ask'`、那一行没了;「新会话」换一格 → `defaultYolo`
 *    翻过去;axe 扫一遍;
 *  ⑥ **连接器删掉**:详情的 ⋯ → 删除 → 确认 → 行没了、设置里一台都不剩;
 *  ⑦ **窄档一次一屏**:面板 ≤820 宽时导航、页、详情各占一屏,左上返回;再宽左右两栏,每页逐页量;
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
    await clickTestId(page, 'entry-settings')
    await waitFor('设置开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="settings-panel"]'))), 10_000, 20)
  }
  await clickTestId(page, `settings-nav-${id}`)
  await waitFor(`设置页「${id}」上屏`, () => page.evaluate((pageId) => Boolean(document.querySelector(`[data-testid="settings-page-${pageId}"]`)), id), 10_000, 20)
}

const extensionRowIds = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid="extension-row"]')].map((el) => el.getAttribute('data-extension-id')))

const detailSwitch = (page) => page.evaluate(() => document.querySelector('[data-testid="extension-detail"] [role="switch"]')?.getAttribute('aria-checked') ?? null)

async function openExtension(page, id) {
  await clickIn(page, `[data-testid="extension-row"][data-extension-id="${id}"]`, `「${id}」那一行`)
  await waitFor(`「${id}」详情上屏`, () => page.evaluate((target) => document.querySelector('[data-testid="extension-detail"]')?.getAttribute('data-extension-id') === target, id), 10_000, 20)
}

const pressedChoice = (page, groupKey) => page.evaluate((labels) => [...document.querySelectorAll('[role="radiogroup"]')].find((el) => labels.includes(el.getAttribute('aria-label')))?.querySelector('[role="radio"][aria-checked="true"]')?.textContent?.trim() ?? null, msg(groupKey))

async function pressChoice(page, groupKey, choiceKey) {
  const ok = await page.evaluate(({ groups, choices }) => {
    const group = [...document.querySelectorAll('[role="radiogroup"]')].find((el) => groups.includes(el.getAttribute('aria-label')))
    const radio = [...(group?.querySelectorAll('[role="radio"]') ?? [])].find((el) => choices.includes((el.textContent ?? '').trim()))
    if (!(radio instanceof HTMLElement)) return false
    radio.click()
    return true
  }, { groups: msg(groupKey), choices: msg(choiceKey) })
  if (!ok) throw new Error(`点不到:${groupKey} → ${choiceKey}`)
}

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

const NARROW_PANEL_WIDTHS = [240, 320, 560, 820]
const WIDE_PANEL_WIDTHS = [821, 900, 1100]
const MEASURE_PANEL_HEIGHT = 320
const SCROLL_PROBE_PX = 40
const EDGE_TOLERANCE_PX = 0.5

const nearly = (a, b) => Math.abs(a - b) <= EDGE_TOLERANCE_PX

const settingsPageIds = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid^="settings-nav-"]')].map((el) => el.getAttribute('data-testid').slice('settings-nav-'.length)))

const measureSettingsInHost = (page, width) => page.evaluate(({ panelWidth, panelHeight, probe }) => {
  const panel = document.querySelector('[data-testid="settings-panel"]')
  const host = panel.parentElement
  host.style.flex = 'none'
  host.style.width = `${panelWidth}px`
  host.style.height = `${panelHeight}px`
  const nav = panel.querySelector('nav')
  const content = panel.querySelector('[data-testid^="settings-page-"]')
  const back = panel.querySelector('[data-settings-back]')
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
    nav: box(nav.parentElement),
    content: box(content),
    back: box(back),
    navTokenWidth: parseFloat(getComputedStyle(panel).getPropertyValue('--settings-nav-w')),
    navScrollsDown: scrolls(nav, 'scrollTop'),
    contentScrollsDown: scrolls(content, 'scrollTop'),
    descendantScrollsDown: [...content.querySelectorAll('*')].some((el) => scrolls(el, 'scrollTop')),
    rosterShown: content.querySelector('[data-roster-item]')?.getBoundingClientRect().width > 0,
    detailShown: content.querySelectorAll('h2')[1]?.getBoundingClientRect().width > 0,
  }
}, { panelWidth: width, panelHeight: MEASURE_PANEL_HEIGHT, probe: SCROLL_PROBE_PX })

const headerBarLayout = (page) => page.evaluate(() => {
  const panel = document.querySelector('[data-testid="settings-panel"]')
  const dialog = panel.closest('[role="dialog"]')
  const header = dialog.querySelector('header')
  const close = dialog.querySelector('[data-testid="panel-hide"]')
  const outer = dialog.getBoundingClientRect()
  const bar = header.getBoundingClientRect()
  const body = panel.getBoundingClientRect()
  const cross = close.getBoundingClientRect()
  return {
    barTop: bar.top - outer.top,
    barSpare: outer.width - bar.width,
    bodyGap: body.top - bar.bottom,
    closeInBar: header.contains(close) && cross.bottom <= bar.bottom,
    closeRight: outer.right - cross.right,
  }
})

const checkHeaderBar = async (page, name) => {
  const seen = await headerBarLayout(page)
  check(
    seen.barTop <= 2 && seen.barSpare <= 2 && Math.abs(seen.bodyGap) <= 1 && seen.closeInBar && seen.closeRight <= 12,
    `${name}:窗头横贯整窗、关闭在它右端,内容区从窗头下面开始`,
    JSON.stringify(seen),
  )
}

const clearSettingsHostSize = (page) => page.evaluate(() => {
  const host = document.querySelector('[data-testid="settings-panel"]').parentElement
  host.style.removeProperty('flex')
  host.style.removeProperty('width')
  host.style.removeProperty('height')
})

const describeSettingsPanel = ({ nav, back, content }) => `导航 ${nav.width}×${nav.height},返回 ${back.width}×${back.height},内容区 ${content.width}×${content.height}`

const oneScreenNarrowLayout = ({ panel, nav, back, content }, width) => (
  nav.width === 0
  && nearly(back.top, panel.top)
  && back.height > 0
  && nearly(back.bottom, content.top)
  && nearly(content.left, panel.left)
  && nearly(content.width, width)
  && nearly(content.bottom, panel.bottom)
)

const navOnlyNarrowLayout = ({ panel, nav, content }, width) => (
  content.width === 0 && nearly(nav.width, width) && nearly(nav.height, panel.height)
)

const sideBySideWideLayout = ({ panel, nav, back, content, navTokenWidth }, width) => (
  back.height === 0
  && nearly(nav.width, navTokenWidth)
  && nearly(nav.top, panel.top)
  && nearly(nav.height, panel.height)
  && nearly(content.left, nav.right)
  && nearly(content.width, width - navTokenWidth)
  && nearly(content.top, panel.top)
  && nearly(content.bottom, panel.bottom)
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
    await waitFor('Dock 上的「设置」瓦就位', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="entry-settings"]'))), 20_000)

    process.stdout.write('\n[4/9] ① 扩展页列得出,而且没有任何服务商行\n')
    await clickTestId(page, 'entry-settings')
    await waitFor('设置开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="settings-panel"]'))), 10_000, 20)
    const nav = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="settings-nav-"]')].map((el) => el.getAttribute('data-testid').slice('settings-nav-'.length)))
    check(['extensions', 'connectors', 'permissions'].every((id) => nav.includes(id)), `导航里有「扩展」「连接器」「权限」(列着:${nav.join(' / ')})`)
    check(nav.join(' ') === 'general appearance open keymap models connectors computer extensions permissions usage', '导航恰好十页、按页表的顺序;还走旧接口的五页不在')
    await checkHeaderBar(page, '弹窗')
    const frame = await page.evaluate(() => {
      const dialog = document.querySelector('[data-testid="settings-panel"]').closest('[role="dialog"]')
      return { kind: dialog.getAttribute('data-panel-kind'), more: Boolean(dialog.querySelector('[data-testid="panel-more"]')), hide: Boolean(dialog.querySelector('[data-testid="panel-hide"]')), tabs: dialog.querySelectorAll('[role="tab"]').length }
    })
    check(frame.kind === 'dialog' && frame.hide && !frame.more && frame.tabs === 0, '设置是一扇弹窗:只有关闭钮,没有「更多」,也没有标签', JSON.stringify(frame))
    await shot(page, '00-settings-dialog')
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
    check(rows.every((id) => features.some((one) => one.id === id)) && new Set(rows).size === rows.length, `列着的都是功能类扩展,没有重复(${rows.length} 只)`, rows.join(' '))
    check(['mcp', 'proxy', 'timer'].every((id) => !rows.includes(id)), '在别的页设置的(连接器、代理)与没有可设置的(定时器)不列')
    for (const [id, key] of [['agent', 'extension.agent.name'], ['history-compact', 'extension.history-compact.name'], ['translate', 'extension.translate.name']]) {
      const text = await page.evaluate((target) => document.querySelector(`[data-testid="extension-row"][data-extension-id="${target}"]`)?.textContent ?? '', id)
      check(msg(key).some((name) => text.includes(name)), `「${id}」那一行写的是人话名字`, text)
    }
    await shot(page, '01-extensions')
    await axeSettings(page, '扩展列表')

    process.stdout.write('\n[5/9] ② 点进自动翻译,详情头上的开关能切(缺省值不假设)\n')
    check(await page.evaluate(() => !document.querySelector('[data-testid="extension-row"] [role="switch"]')), '列表行上没有开关')
    await openExtension(page, 'translate')
    const translateBefore = (await call('settings', 'get', { id: 'translate' })).value.enabled
    check(typeof translateBefore === 'boolean' && (await detailSwitch(page)) === String(translateBefore), `自动翻译详情头上的开关与后端那一格一致(此刻 ${translateBefore})`)
    const translateSwitch = '[data-testid="extension-detail"] [role="switch"]'
    for (const want of [!translateBefore, translateBefore]) {
      // 写着的时候开关禁灰(律③):等上一下写完、开关能点了再点 —— 人也只能这么点。
      await waitFor('开关能点', () => page.evaluate((sel) => document.querySelector(sel)?.hasAttribute('disabled') === false, translateSwitch), 5_000, 20)
      await clickIn(page, translateSwitch, '自动翻译的开关')
      await waitFor(`settings.get('translate').enabled → ${want}`, async () => (await call('settings', 'get', { id: 'translate' })).value.enabled === want, 10_000)
      await waitFor('详情头的开关跟着翻', async () => (await detailSwitch(page)) === String(want), 5_000)
      check(true, `切一下:后端 enabled 变成 ${want},详情头的开关跟着翻`)
    }

    process.stdout.write('\n[6/9] ③ 点进带设置的扩展:表单画出来,改一格读回来是新值\n')
    await openExtension(page, 'auto-title')
    const fields = await waitFor('表单画出来', async () => {
      const keys = await page.evaluate(() => [...document.querySelectorAll('[data-testid="settings-field"]')].map((el) => el.getAttribute('data-setting-key')))
      return keys.length > 0 ? keys : undefined
    }, 10_000)
    check(JSON.stringify(fields) === JSON.stringify(['maxChars']), '自动标题的表单只画「标题最长几个字」一格(开关在详情头上,不在表单里再出现)', fields.join(' '))
    const label = await page.evaluate(() => document.querySelector('[data-testid="settings-field"][data-setting-key="maxChars"]')?.textContent ?? '')
    check(msg('extensionSetting.auto-title.maxChars').some((text) => label.includes(text)), '那一格的名字是人话', label)
    await fillAndBlur(page, '[data-testid="settings-field"][data-setting-key="maxChars"] input', '31')
    await waitFor("settings.get('auto-title').maxChars === 31", async () => (await call('settings', 'get', { id: 'auto-title' })).value.maxChars === 31, 10_000)
    check(true, '改成 31、失焦 → 后端读回来是 31')
    await shot(page, '02-extension-detail')
    await axeSettings(page, '扩展详情(带表单)')

    for (const [dir, field] of [['weather', 'onething-command: run.sh\n  onething-secrets: WEATHER_API_KEY'], ['git', 'onething-command: run.sh'], ['plain', 'note: x']]) {
      mkdirSync(path.join(nextStore, 'skills', dir), { recursive: true })
      writeFileSync(path.join(nextStore, 'skills', dir, 'run.sh'), '#!/bin/sh\necho ok\n')
      writeFileSync(path.join(nextStore, 'skills', dir, 'SKILL.md'), `---\nname: ${dir}\ndescription: gate\nmetadata:\n  ${field}\n---\ngate\n`)
    }
    mkdirSync(path.join(nextStore, 'skills', 'broken'), { recursive: true })
    writeFileSync(path.join(nextStore, 'skills', 'broken', 'SKILL.md'), 'no frontmatter')
    const weather = async () => (await call('skills', 'list', {})).skills.find((one) => one.name === 'weather')
    await waitFor('天气工具登记上', async () => (await weather())?.command === 'weather', 20_000)
    await openExtension(page, 'skills')
    const toolRows = await waitFor('skill 列出来', async () => {
      const found = await page.evaluate(() => [...document.querySelectorAll('[data-testid="skill-row"]')].map((el) => [el.getAttribute('data-skill-name'), Boolean(el.querySelector('[data-testid="skill-tool-open"]')), Boolean(el.querySelector('[data-testid="skill-problem"]')), Boolean(el.querySelector('[data-testid="skill-missing"]'))]))
      return found.length === 5 ? found : undefined
    }, 10_000)
    check(JSON.stringify(toolRows) === JSON.stringify([['git', true, true, false], ['plain', false, false, false], ['weather', true, false, true], ['extension-creator', false, false, false], ['tool-creator', false, false, false]]), 'Skill 页:撞名的写出原因、缺密钥的写在行上、普通 skill 没有工具设置、自带的排在最后', JSON.stringify(toolRows))
    check(await page.evaluate(() => document.querySelector('[data-testid="skills-unreadable"]')?.textContent?.includes('broken') === true), '读不了的文件夹单独列出来')
    await shot(page, '02b-skills')
    await axeSettings(page, 'Skill')
    await clickIn(page, '[data-skill-name="weather"] [data-testid="skill-tool-open"]', '天气的设置')
    const secretInput = '[data-secret-name="WEATHER_API_KEY"] input'
    await waitFor('工具设置开出来', () => page.evaluate((sel) => Boolean(document.querySelector(sel)), secretInput), 5_000, 20)
    await shot(page, '02c-skill-tool-empty')
    await fillAndBlur(page, secretInput, 'gate-key')
    await clickIn(page, '[data-testid="secret-save"]:not([disabled])', '保存密钥')
    await waitFor('密钥填上了', async () => (await weather()).tool.secrets[0].filled, 10_000)
    await waitFor('输入框收起来', () => page.evaluate((sel) => !document.querySelector(sel), secretInput), 5_000, 20)
    await clickIn(page, '[data-testid="skill-tool"] [role="switch"]', '自动运行')
    await waitFor('自动运行打开', async () => (await weather()).tool.auto === 'on', 10_000)
    await shot(page, '02d-skill-tool-filled')
    await waitFor('自动运行的开关又能点', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="skill-tool"] [role="switch"][aria-checked="true"]:not([disabled])'))), 5_000, 20)
    await clickIn(page, '[data-testid="skill-tool"] [role="switch"]:not([disabled])', '自动运行')
    await waitFor('自动运行关掉', async () => (await weather()).tool.auto === 'off', 10_000)
    check(true, '工具设置里填密钥、打开再关掉自动运行,后端跟着变')
    await page.keyboard.press('Escape')
    await waitFor('工具设置关掉,设置还开着', () => page.evaluate(() => !document.querySelector('[data-testid="skill-tool"]') && Boolean(document.querySelector('[data-testid="settings-panel"]'))), 5_000, 20)

    process.stdout.write('\n[6b/9] ③b 我的扩展:先问再启用、设置、密钥、改坏、改好、关掉\n')
    const extensionFile = path.join(nextStore, 'extensions', 'forecast', 'extension.ts')
    const forecast = `import { defineExtension, z } from '@onething/extension-sdk'
export default defineExtension({
  manifest: { id: 'forecast', name: '天气预报', version: '1', description: '每天报一次天气', settings: { version: 1, schema: z.object({ city: z.string().default('北京').meta({ title: '城市' }), days: z.number().int().min(1).max(7).default(3).meta({ title: '天数' }), alert: z.boolean().default(true).meta({ title: '下雨提醒' }) }) }, secrets: [{ name: 'FORECAST_KEY', title: '天气密钥' }] },
  activate() {},
})
`
    mkdirSync(path.dirname(extensionFile), { recursive: true })
    writeFileSync(extensionFile, forecast)
    const forecastCard = async () => (await call('external', 'list', {})).extensions.find((one) => one.id === 'forecast')
    const shownState = () => page.evaluate(() => document.querySelector('[data-extension-id="forecast"][data-testid="extension-row"]')?.getAttribute('data-external-state') ?? null)
    await waitFor('放进文件夹就列出来,没启用', async () => (await shownState()) === 'not-enabled', 15_000)
    await openExtension(page, 'forecast')
    const forecastSwitch = '[data-testid="extension-detail"][data-extension-id="forecast"] [role="switch"][aria-label*="forecast"]:not([disabled]), [data-testid="extension-detail"][data-extension-id="forecast"] [role="switch"][aria-label*="天气预报"]:not([disabled])'
    await clickIn(page, forecastSwitch, '启用')
    await waitFor('先问一遍', () => page.evaluate(() => document.querySelector('[role="alertdialog"]')?.textContent?.includes('extension.ts') === true), 5_000, 20)
    await shot(page, '02e-external-ask')
    check((await forecastCard()).state === 'not-enabled', '没点头之前没启用')
    await page.evaluate((labels) => { [...document.querySelectorAll('[role="alertdialog"] button')].find((el) => labels.includes(el.textContent.trim())).click() }, msg('external.enable'))
    await waitFor('跑起来、表单画出来', async () => (await shownState()) === 'running' && await page.evaluate(() => document.querySelectorAll('[data-testid="extension-detail"] [data-testid="settings-field"]').length === 3), 15_000)
    await shot(page, '02f-external-running')
    await axeSettings(page, '我的扩展')
    await fillAndBlur(page, '[data-testid="settings-field"][data-setting-key="city"] input', '上海')
    await waitFor('城市存进去', async () => (await call('settings', 'get', { id: 'forecast' })).value.city === '上海', 10_000)
    await fillAndBlur(page, '[data-secret-name="FORECAST_KEY"] input', 'gate-key')
    await clickIn(page, '[data-secret-name="FORECAST_KEY"] [data-testid="secret-save"]:not([disabled])', '保存密钥')
    await waitFor('密钥填上了', async () => (await forecastCard()).secrets[0].filled, 10_000)
    writeFileSync(extensionFile, 'export default 1 +')
    await waitFor('改坏了,写出原因,旧的还在跑', async () => (await shownState()) === 'kept-old' && await page.evaluate(() => document.querySelector('[data-testid="external-problem"]')?.textContent?.includes('extension.ts') === true), 15_000)
    await shot(page, '02g-external-broken')
    await axeSettings(page, '我的扩展(出错)')
    writeFileSync(extensionFile, forecast)
    await waitFor('改好就换', async () => (await shownState()) === 'running', 15_000)
    await clickIn(page, '[data-testid="external-reload"]:not([disabled])', '重新加载')
    await waitFor('重新加载完', () => page.evaluate((sel) => Boolean(document.querySelector(sel)), forecastSwitch), 15_000, 20)
    await clickIn(page, forecastSwitch, '关掉')
    await waitFor('关掉不问', async () => (await shownState()) === 'not-enabled' && (await forecastCard()).state === 'not-enabled', 15_000)
    await shot(page, '02h-external-off')
    check(true, '我的扩展:启用先问、设置与密钥写得进、改坏说原因、改好就换、关掉')

    process.stdout.write('\n[7/9] ④ 连接器加一台、「调用工具前」能换\n')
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
    check(msg('connectors.askChoice').includes(await pressedChoice(page, 'connectors.beforeCall')), '详情里「调用工具前」停在先问我')
    await pressChoice(page, 'connectors.beforeCall', 'connectors.autoChoice')
    await waitFor("approval → 'auto'", async () => (await call('settings', 'get', { id: 'mcp' })).value.servers?.[0]?.approval === 'auto', 10_000)
    await waitFor('分段停到直接调用', async () => msg('connectors.autoChoice').includes(await pressedChoice(page, 'connectors.beforeCall')), 5_000, 20)
    check(true, '换成直接调用 → 设置里 approval 是 auto,分段停在那一格')
    await shot(page, '03-connectors')
    await axeSettings(page, '连接器')

    process.stdout.write('\n[8/9] ⑤ 权限页:删一条放过的命令、改回先问、新会话开关;⑥ 连接器删掉\n')
    await openSettingsPage(page, 'permissions')
    const listed = await waitFor('放过的命令列出来', async () => {
      const value = await page.evaluate(() => ({
        group: document.querySelector('[data-testid="command-rule-group"]')?.getAttribute('data-workdir') ?? null,
        name: document.querySelector('[data-testid="command-rule-group"]')?.textContent ?? null,
        rules: [...document.querySelectorAll('[data-command-rule]')].map((el) => el.getAttribute('data-command-rule')),
      }))
      return value.rules.length === 2 ? value : undefined
    }, 10_000)
    check(listed.group === workdir && listed.name.includes(path.basename(workdir)), `按工作目录分组,组头是路径(${listed.name})`)
    check(JSON.stringify(listed.rules) === JSON.stringify(['git status', 'ls']), '两类放过的命令都在', listed.rules.join(' / '))
    await clickIn(page, '[data-command-rule="ls"] [data-testid="command-rule-remove"]', '「ls」那一行的删除')
    await waitFor('设置里只剩 git status', async () => JSON.stringify((await call('settings', 'get', { id: 'permissions' })).value.commandRules) === JSON.stringify({ [workdir]: ['git status'] }), 10_000)
    check(!(await page.evaluate(() => Boolean(document.querySelector('[data-command-rule="ls"]')))), '删 ls → 屏上那一行没了、设置里只剩 git status')
    await waitFor('不问就用的连接器里有那一台', () => page.evaluate((id) => Boolean(document.querySelector(`[data-testid="auto-connector"][data-connector-id="${id}"]`)), server.id), 10_000, 20)
    check(true, '「不问就用的连接器」里有刚才那一台')
    await shot(page, '04-permissions')
    await axeSettings(page, '权限')
    await clickIn(page, `[data-testid="auto-connector"][data-connector-id="${server.id}"] [data-testid="auto-connector-ask"]`, '改回先问')
    await waitFor("approval → 'ask'", async () => (await call('settings', 'get', { id: 'mcp' })).value.servers?.[0]?.approval === 'ask', 10_000)
    await waitFor('那一行没了', () => page.evaluate(() => !document.querySelector('[data-testid="auto-connector"]')), 5_000, 20)
    check(true, '改回先问 → 设置里 approval 是 ask,那一行没了')
    const yoloBefore = (await call('settings', 'get', { id: 'permissions' })).value.defaultYolo
    const pressed = await page.evaluate((labels) => {
      const toggle = [...document.querySelectorAll('[role="switch"]')].find((el) => labels.includes(el.getAttribute('aria-label')))
      if (!(toggle instanceof HTMLElement)) return false
      toggle.click()
      return true
    }, msg('permissions.newSessions'))
    check(pressed, '「新会话默认开 YOLO」是一只开关,点得到')
    await waitFor(`defaultYolo → ${!yoloBefore}`, async () => (await call('settings', 'get', { id: 'permissions' })).value.defaultYolo === !yoloBefore, 10_000)
    check(true, `「新会话默认开 YOLO」切了一下:defaultYolo ${yoloBefore} → ${!yoloBefore}`)

    await openSettingsPage(page, 'connectors')
    await clickIn(page, `[data-testid="connector-row"][data-connector-id="${server.id}"]`, '连接器那一行')
    await clickTestId(page, 'connector-more')
    await waitFor('⋯ 菜单里有删除', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="connector-remove"]'))), 5_000, 20)
    await clickTestId(page, 'connector-remove')
    await waitFor('删除确认开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="connectors-remove-confirm"]'))), 5_000, 20)
    await clickTestId(page, 'connectors-remove-confirm')
    await waitFor('设置里一台都不剩', async () => ((await call('settings', 'get', { id: 'mcp' })).value.servers ?? []).length === 0, 10_000)
    check(!(await page.evaluate(() => Boolean(document.querySelector('[data-testid="connector-row"]')))), '删掉 → 行没了、设置里一台都不剩')
    await shot(page, '05-connectors-empty')

    process.stdout.write('\n[9/9] ⑦ 窄档:面板 ≤820 宽时一次一屏,左上返回;再宽左右两栏\n')
    const pageIds = await settingsPageIds(page)
    for (const width of WIDE_PANEL_WIDTHS) {
      const wrong = []
      for (const id of pageIds) {
        await openSettingsPage(page, id)
        const wide = await measureSettingsInHost(page, width)
        if (!sideBySideWideLayout(wide, width)) wrong.push(`${id}:${describeSettingsPanel(wide)}`)
      }
      check(wrong.length === 0, `${width} 宽:${pageIds.length} 页都是导航定宽在左、内容区吃剩下的`, wrong.join(' | '))
    }
    for (const width of NARROW_PANEL_WIDTHS) {
      const wrong = []
      for (const id of pageIds) {
        await openSettingsPage(page, id)
        const narrow = await measureSettingsInHost(page, width)
        if (!oneScreenNarrowLayout(narrow, width)) wrong.push(`${id}:${describeSettingsPanel(narrow)}`)
        if (narrow.layout === 'fill' ? narrow.detailShown : false) wrong.push(`${id}:名册与详情同屏`)
      }
      check(wrong.length === 0, `${width} 宽:${pageIds.length} 页都占满、上方是返回`, wrong.join(' | '))
      await openSettingsPage(page, 'extensions')
      const list = await measureSettingsInHost(page, width)
      await shot(page, `06-settings-list-${width}`)
      check(list.rosterShown && list.descendantScrollsDown, `${width} 宽:扩展页先出名册、能滚`)
      await openExtension(page, 'auto-title')
      const detail = await measureSettingsInHost(page, width)
      await shot(page, `07-settings-detail-${width}`)
      check(!detail.rosterShown && detail.detailShown, `${width} 宽:点一只扩展换成详情`)
      await clickTestId(page, 'settings-back')
      await waitFor('返回名册', async () => (await measureSettingsInHost(page, width)).rosterShown, 5_000, 20)
      await clickTestId(page, 'settings-back')
      const navOnly = await waitFor('再返回就是导航', async () => {
        const measured = await measureSettingsInHost(page, width)
        return measured.nav.width > 0 ? measured : undefined
      }, 5_000, 20)
      await shot(page, `08-settings-nav-${width}`)
      check(navOnlyNarrowLayout(navOnly, width) && navOnly.navScrollsDown, `${width} 宽:返回两次只剩导航、占满、能滚`, describeSettingsPanel(navOnly))
    }
    await clearSettingsHostSize(page)

    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-settings] ok —— ${results.length} 条断言:扩展页列得出且没有服务商行、详情头的开关、表单写回、连接器增删与「先问我」、权限页三组都走新后端、窄档一次一屏\n`)
  } finally {
    await run.closeAll()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-settings] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
