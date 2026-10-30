#!/usr/bin/env node
/**
 * `gate:next-manage` —— 「设置与管理」六件接新后端(10-26)的离屏真机门。开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端
 * (假服务商,门的测试扩展装着)。数据层接缝:`src/data/agent-rules-backend.ts`、`src/data/spaces-port.ts`、`src/data/usage-backend.ts`、
 * `src/data/wechat-backend.ts`、`src/data/tasks-backend.ts`、`src/data/timers-backend.ts`、`src/data/translate-review-backend.ts`。
 *
 * 预建:门自己在 127.0.0.1 上起一台假 iLink(微信渠道的 HTTP 协议,只答扫码、等扫码、收消息、发消息四口 —— 绝不连真渠道);往临时
 * store 的规则文件夹里放一份规则 `gate-rule.md`(用于聊天,正文带一枚记号 GATE-RULE-42);独立起一台新后端建一条聊天会话。然后:
 *  ① **对话规则**:扩展页「对话规则」详情列得出那一条;先在会话里发「!system」(假服务商把这次请求的 system 原样答出来)—— 答里没有
 *    记号;在详情里把「聊天」换成 gate-rule → 后端 `agent.list` 的 `active.chat` 是它 → 回会话再发「!system」—— 答里有记号(下一轮
 *    用的就是它的话);axe 扫一遍;
 *  ② **工作区**:Dock 上「工作区」瓦在;建一个(照搬缺省工作区的设置)→ 后端清单多一个、`copiedFrom` 是 default;改名 → 后端名字变了;
 *    切回缺省工作区,删它 → 两段确认,第一段说「里面的会话会一起删掉」→ 后端清单里没了;axe 扫一遍;
 *  ③ **用量**:设置页「用量」:合计的请求数与 token 与后端 `cost.usage` 逐字一致、大于 0;分项表按服务商有「假服务商」那一行,切按模型
 *    有 fake-1 那一行;axe 扫一遍;
 *  ④ **微信**:扩展页「微信」详情 → 「扫码登录」→ 一张码上屏、带倒数 → 假 iLink 答「确认了」→ 屏上「已登录 · owner-1」、白名单里有
 *    owner-1、后端 `wechat.status.loggedIn`;打开「接收微信消息」→ 屏上「正在收消息」;退出登录(先问)→ 屏上未登录、后端 loggedIn
 *    false;axe 扫一遍(扫码那一屏与登录后那一屏各一遍);
 *  ⑤ **定时器与流程**:扩展页「定时器」详情加一条(名字、时间)→ 后端 `timer.list` 有它、下次到点有数;任务面「定时」一节列着它;
 *    「管理定时」深链回设置里那只扩展的详情;任务面「新建 → 翻译审校」起一个 → 走到「等你确认」:详情里那一块在、译文出来了、Dock 上「任务」瓦亮点、弹了一条「在等你确认」;
 *    填备注、点「确认」→ 接着走到完成,终稿里带着备注;再起一个 → 暂停(后端 paused)→ 继续(回到等你确认)→ 取消(先问;后端
 *    cancelled),之后瓦上的点灭了;axe 扫三屏(列表、等你确认的详情、新建表);
 *  ⑥ **翻译审校**:就是 ⑤ 里那一个 —— 原文、译文、终稿三块都画出来,终稿与后端 `translateReview.get` 逐字相等;
 *  全程页面零报错。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(`--build-dir=`,不碰 `dist/` 与 `dist-electron/`)、屏外档、临时 `--user-data-dir`、
 * 新旧 store 全是临时目录、`file` 档钥匙、假服务商、假 iLink;不连 5175、不连真外网;输入走 `page.evaluate`(不动真光标);`finally`
 * 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-manage [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import http from 'node:http'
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
  hasTestId,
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

const MARKER = 'GATE-RULE-42'
const RULE_NAME = 'gate-rule'
const TIMER_NAME = 'gate-morning'
const SOURCE_TEXT = '门里的一句原文'
const NOTE = '口语一点'

/* ── 判据这一头(从字典里读,不抄)──────────────────────────────────────────── */

const DICTS = ['zh', 'en'].map((lang) => readFileSync(path.join(appRoot, `src/i18n/${lang}.ts`), 'utf-8'))
function msg(key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const values = DICTS.map((src) => new RegExp(`'${escaped}':\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(src)?.[1]).filter(Boolean)
  if (values.length !== 2) throw new Error(`字典里读不到 ${key}`)
  return values.map((value) => value.replace(/\\'/g, "'"))
}
const anyOf = (text, key, vars = {}) => msg(key).some((template) => text.includes(Object.entries(vars).reduce((out, [name, value]) => out.replaceAll(`{${name}}`, value), template)))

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
/** 与 `gate:next-settings` 同一条判词:新后端下主题还没接,屏上是 `palette.css` 的静态值,淡字那一档在它上面是 4.18:1;别的规则照判。 */
const PALETTE_ONLY_RULE = 'color-contrast'
const axeDetail = (result) => result.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', ')
async function axeOn(page, selector, label) {
  const result = await new AxeBuilder({ page }).setLegacyMode(true).include(selector).withTags(axeTags).disableRules([PALETTE_ONLY_RULE]).analyze()
  check(result.violations.length === 0, `axe:${label}零违例`, axeDetail(result))
}

/* ── 假 iLink(只答扫码、等扫码、收消息、发消息四口;照 wechat 扩展测试那一台的形)──────────────── */

async function startFakeIlink() {
  const state = { status: { status: 'wait' }, requests: [] }
  const json = (res, value) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(value))
  }
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      state.requests.push(url.pathname)
      if (url.pathname === '/ilink/bot/get_bot_qrcode') return json(res, { qrcode: 'qr-gate-1', qrcode_img_content: 'https://fake.weixin.test/qr/qr-gate-1' })
      if (url.pathname === '/ilink/bot/get_qrcode_status') return setTimeout(() => !res.writableEnded && json(res, state.status), 100)
      if (url.pathname === '/ilink/bot/getupdates') return setTimeout(() => !res.writableEnded && json(res, { ret: 0, msgs: [], get_updates_buf: 'buf-0' }), 300)
      if (url.pathname === '/ilink/bot/sendmessage') return json(res, { ret: 0 })
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    base,
    state,
    confirm: () => {
      state.status = { status: 'confirmed', bot_token: 'gate-bot-token', baseurl: base, ilink_bot_id: 'bot-1@im.bot', ilink_user_id: 'owner-1' }
    },
    close: () => new Promise((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}

/* ── 页面里的几只手(一律 `page.evaluate`,不动真光标)──────────────────────── */

async function clickIn(page, selector, label) {
  const ok = await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!(el instanceof HTMLElement)) return false
    el.click()
    return true
  }, selector)
  if (!ok) throw new Error(`点不到:${label}(${selector})`)
}

const exists = (page, selector) => page.evaluate((sel) => Boolean(document.querySelector(sel)), selector)
const textOf = (page, selector) => page.evaluate((sel) => document.querySelector(sel)?.textContent ?? null, selector)

/** 原生 setter + input 事件(受控输入框与多行框都认)。 */
async function fill(page, selector, value) {
  const ok = await page.evaluate(({ sel, text }) => {
    const el = document.querySelector(sel)
    if (!(el instanceof HTMLInputElement) && !(el instanceof HTMLTextAreaElement)) return false
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  }, { sel: selector, text: value })
  if (!ok) throw new Error(`输入框不在:${selector}`)
}

/** 点开一只下拉(按它的无障碍名),再点那一项(按字;给几句候选时认得其中一句就行 —— 界面语言跟着系统走)。 */
async function pickOption(page, scopeSelector, comboName, optionTexts) {
  const candidates = Array.isArray(optionTexts) ? optionTexts : [optionTexts]
  const opened = await page.evaluate(({ scope, name }) => {
    const combo = [...document.querySelectorAll(`${scope} [role="combobox"]`)].find((el) => el.getAttribute('aria-label') === name)
    if (!(combo instanceof HTMLElement)) return false
    combo.click()
    return true
  }, { scope: scopeSelector, name: comboName })
  if (!opened) throw new Error(`下拉不在:${comboName}`)
  await waitFor(`「${candidates[0]}」那一项出现`, () => page.evaluate((texts) => [...document.querySelectorAll('[role="option"]')].some((el) => texts.includes(el.textContent?.trim())), candidates), 5_000, 20)
  await page.evaluate((texts) => [...document.querySelectorAll('[role="option"]')].find((el) => texts.includes(el.textContent?.trim()))?.click(), candidates)
}

/** 确认框(`ui/Dialog` 的 ConfirmHost,画成 `ui/AlertDialog`)里点那颗按钮(按字典里那个键的中英两句认)。答对话框里的字。 */
async function answerConfirm(page, buttonKey) {
  const labels = msg(buttonKey)
  const body = await waitFor('确认框开出来', () => page.evaluate(() => document.querySelector('[role="alertdialog"][aria-modal="true"]')?.textContent ?? null), 5_000, 20)
  const clicked = await page.evaluate((texts) => {
    const button = [...document.querySelectorAll('[role="alertdialog"][aria-modal="true"] button')].find((el) => texts.includes(el.textContent?.trim()))
    button?.click()
    return Boolean(button)
  }, labels)
  if (!clicked) throw new Error(`确认框里没有「${labels.join(' / ')}」那颗钮:${body}`)
  await waitFor('确认框收起(或换成下一段)', () => page.evaluate((text) => document.querySelector('[role="alertdialog"][aria-modal="true"]')?.textContent !== text, body), 5_000, 20)
  return body
}

/** 收起一块面(焦点送进它里面、按 Esc —— 浮窗认 Esc 是「关自己」;CDP 键盘,只进这扇窗)。截图时一块压一块看不清。 */
async function closePanel(page, selector) {
  for (let i = 0; i < 4 && (await exists(page, selector)); i++) {
    await page.evaluate((sel) => {
      const root = document.querySelector(sel)
      const target = root?.querySelector('button, [tabindex], input, textarea') ?? root
      if (target instanceof HTMLElement) target.focus()
    }, selector)
    await page.keyboard.press('Escape')
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  if (await exists(page, selector)) throw new Error(`收不起来:${selector}`)
}

/** 截图前把那一处滚进视野(面自己滚,不动窗)。 */
const reveal = (page, selector) => page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'center' }), selector)

async function openSettingsPage(page, id) {
  if (!(await exists(page, '[data-testid="settings-panel"]'))) {
    await clickTestId(page, 'dock-tile-settings')
    await waitFor('设置开出来', () => exists(page, '[data-testid="settings-panel"]'), 10_000, 20)
  }
  await clickTestId(page, `settings-nav-${id}`)
  await waitFor(`设置页「${id}」上屏`, () => exists(page, `[data-testid="settings-page-${id}"]`), 10_000, 20)
}

async function openExtension(page, id) {
  await openSettingsPage(page, 'extensions')
  if (await exists(page, '[data-testid="extension-back"]')) await clickTestId(page, 'extension-back')
  await waitFor('扩展列表画出来', () => exists(page, `[data-testid="extension-row"][data-extension-id="${id}"]`), 15_000, 20)
  await clickIn(page, `[data-testid="extension-row"][data-extension-id="${id}"] [data-testid="extension-open"]`, `「${id}」那一行`)
  await waitFor(`「${id}」详情上屏`, () => page.evaluate((target) => document.querySelector('[data-testid="extension-detail"]')?.getAttribute('data-extension-id') === target, id), 10_000, 20)
}

async function sendInSession(page, sessionId, text) {
  await ensureOverview(page, `session-row-${sessionId}`)
  await clickTestId(page, `session-row-${sessionId}`)
  await waitFor('输入框就位', () => exists(page, '[data-testid="composer-input"]'), 10_000, 20)
  const before = (await readPaneMessages(page)).filter((m) => m.role === 'assistant').length
  await typeIntoComposer(page, text)
  await clickComposerSend(page)
  return waitFor(`「${text}」的回答上屏`, async () => {
    const replies = (await readPaneMessages(page)).filter((m) => m.role === 'assistant')
    return replies.length > before && (await composerMode(page)) === 'send' ? replies.at(-1).text : undefined
  }, 20_000, 50)
}

async function openTasksPanel(page) {
  if (!(await exists(page, '[data-testid="tasks-panel"]'))) {
    await clickTestId(page, 'dock-tile-tasks')
    await waitFor('任务面开出来', () => exists(page, '[data-testid="tasks-panel"]'), 10_000, 20)
  }
  if (await exists(page, '[data-testid="tasks-back"]')) await clickTestId(page, 'tasks-back')
}

async function startTranslateReview(page, text) {
  await openTasksPanel(page)
  await waitFor('「新建」那颗钮在', () => exists(page, '[data-testid="tasks-new"]'), 10_000, 20)
  await clickTestId(page, 'tasks-new')
  await waitFor('新建菜单里有「翻译审校」', () => exists(page, '[data-testid="tasks-new-translate-review"]'), 5_000, 20)
  await clickTestId(page, 'tasks-new-translate-review')
  await waitFor('新建表上屏', () => exists(page, '[data-testid="translate-review-form"]'), 5_000, 20)
  await waitFor('「译成」填上了缺省值', async () => (await page.evaluate(() => document.querySelector('[data-testid="translate-review-target"]')?.value ?? '')) !== '', 10_000, 20)
  await fill(page, '[data-testid="translate-review-text"]', text)
  await clickTestId(page, 'translate-review-start')
  return waitFor('翻到新任务的详情', () => page.evaluate(() => document.querySelector('[data-testid="task-detail"]')?.getAttribute('data-task-id') ?? null), 10_000, 20)
}

const detailState = (page) => page.evaluate(() => {
  const el = document.querySelector('[data-testid="task-detail"]')
  return el ? { id: el.getAttribute('data-task-id'), status: el.getAttribute('data-task-status'), waiting: el.getAttribute('data-task-waiting') } : null
})

const tileDot = (page) => exists(page, '[data-testid="dock-tile-tasks"] [data-testid="dock-unread"]')

async function main() {
  const run = createGateRun()
  const ilink = await startFakeIlink()
  try {
    process.stdout.write('\n[1/9] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n  假 iLink:${ilink.base}\n`)

    const nextStore = await run.tempDir('next-manage-gate-next-store-')
    const shellStore = await run.tempDir('next-manage-gate-shell-store-')
    const userDataDir = await run.tempDir('next-manage-gate-udd-')
    const fakeHome = realpathSync(await run.tempDir('next-manage-gate-home-'))
    const env = { ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }), HOME: fakeHome, ONETHING_NEXT_WECHAT_ILINK_BASE: ilink.base }

    process.stdout.write('\n[2/9] 预建:一份规则文件、一条聊天会话(独立起一台新后端)\n')
    const rulesDir = path.join(nextStore, 'ext', 'agent', 'truth')
    mkdirSync(rulesDir, { recursive: true })
    writeFileSync(path.join(rulesDir, `${RULE_NAME}.md`), `---\nname: ${RULE_NAME}\nkind: chat\n---\n门规:回答前先说 ${MARKER}。\n`)
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const { id: chatId } = await nextCall(seeder.record, 'session', 'create', { title: '门规会话' })
    check(Boolean(chatId), `建了一条聊天会话 ${chatId}`)
    await seeder.stop()

    process.stdout.write('\n[3/9] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    const call = (contract, name, body = {}) => nextCall(readNextDiscovery(nextStore), contract, name, body)
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())
      win.setSize(1360, 900)
    })
    await waitFor('Dock 上的「设置」瓦就位', () => exists(page, '[data-testid="dock-tile-settings"]'), 20_000)
    check(await hasTestId(page, 'dock-tile-workspace'), 'Dock 上「工作区」瓦在(新后端下不再藏)')
    check(await hasTestId(page, 'dock-tile-tasks'), 'Dock 上「任务」瓦在')

    process.stdout.write('\n[4/9] ① 对话规则:换一条启用后,下一轮用它的话\n')
    const beforeReply = await sendInSession(page, chatId, '!system')
    check(!beforeReply.includes(MARKER), '换之前:「!system」答回来的 system 里没有记号', beforeReply.slice(0, 80))
    await openExtension(page, 'agent')
    await waitFor('规则详情画出来', () => exists(page, '[data-testid="agent-rules"]'), 10_000, 20)
    await waitFor('规则文件里列着 gate-rule', () => exists(page, `[data-testid="agent-rule"][data-rule="${RULE_NAME}"]`), 10_000, 20)
    const kinds = await page.evaluate(() => [...document.querySelectorAll('[data-testid="agent-rule-kind"]')].map((el) => el.getAttribute('data-kind')))
    check(JSON.stringify(kinds) === JSON.stringify(['chat', 'coding', 'project', 'thread', 'channel']), '五种会话各一行', kinds.join(' / '))
    const chatLabel = msg('agentRules.kind.chat')
    const comboName = await page.evaluate((labels) => [...document.querySelectorAll('[data-testid="agent-rule-kind"][data-kind="chat"] [role="combobox"]')].map((el) => el.getAttribute('aria-label')).find((name) => labels.includes(name)), chatLabel)
    check(Boolean(comboName), '「聊天」那一行的下拉叫「聊天」')
    await reveal(page, `[data-testid="agent-rule"][data-rule="${RULE_NAME}"]`)
    await shot(page, '01-agent-rules')
    await axeOn(page, '[data-testid="settings-panel"]', '对话规则')
    await pickOption(page, '[data-testid="agent-rule-kind"][data-kind="chat"]', comboName, RULE_NAME)
    await waitFor('后端 active.chat → gate-rule', async () => (await call('agent', 'list', {})).active.chat === RULE_NAME, 10_000)
    check(true, '在下拉里换成 gate-rule → 后端 agent.active.chat 是它')
    const afterReply = await sendInSession(page, chatId, '!system')
    check(afterReply.includes(MARKER), '换之后:下一轮「!system」答回来的 system 带着那条规则的话', afterReply.slice(0, 80))
    await shot(page, '02-agent-rule-applied')
    await closePanel(page, '[data-testid="settings-panel"]')
    // 后面几屏的截图垫一条空会话当底(浮窗是玻璃面,底下那一长段 system 会透上来)。
    await ensureOverview(page, 'expose-new-session')
    await clickTestId(page, 'expose-new-session')
    await waitFor('聊天区换成空会话', async () => (await readPaneMessages(page)).length === 0, 10_000, 20)

    process.stdout.write('\n[5/9] ② 工作区:建(照搬设置)、改名、删(连会话)\n')
    await clickTestId(page, 'dock-tile-workspace')
    await waitFor('工作区总览开出来', () => exists(page, '[data-testid="workspace-overview"]'), 10_000, 20)
    check(!(await exists(page, '[data-testid="workspace-recolor-default"]')), '新后端没有颜色这一格:不画「换色」')
    const spacesBefore = (await call('spaces', 'list', {})).map((card) => card.id)
    await clickTestId(page, 'workspace-create')
    await waitFor('新建卡收名字、有「复制设置」', () => exists(page, '[data-testid="workspace-copy-from"]'), 5_000, 20)
    const copyCombo = await page.evaluate(() => document.querySelector('[data-testid="workspace-copy-from"] [role="combobox"]')?.getAttribute('aria-label'))
    check(msg('workspace.copyFrom').includes(copyCombo), `「复制设置」那只下拉叫「${copyCombo}」`)
    const defaultName = (await call('spaces', 'list', {}))[0].name
    await pickOption(page, '[data-testid="workspace-copy-from"]', copyCombo, msg('workspace.copyFromOne').map((template) => template.replace('{name}', defaultName)))
    await fill(page, '[data-testid="workspace-name-input"]', '门工作区')
    await page.evaluate(() => document.querySelector('[data-testid="workspace-name-input"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    const created = await waitFor('后端清单多了一个', async () => (await call('spaces', 'list', {})).find((card) => !spacesBefore.includes(card.id)), 10_000)
    check(created.name === '门工作区' && created.copiedFrom === 'default', `建出来了:${created.id}「${created.name}」,照搬自 ${created.copiedFrom}`)
    await waitFor('新卡上屏', () => exists(page, `[data-testid="workspace-card-${created.id}"]`), 10_000, 20)
    await shot(page, '03-workspace-created')
    await axeOn(page, '[data-testid="workspace-overview"]', '工作区总览')
    await clickTestId(page, `workspace-rename-${created.id}`)
    await fill(page, '[data-testid="workspace-name-input"]', '门工作区·改')
    await page.evaluate(() => document.querySelector('[data-testid="workspace-name-input"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await waitFor('后端名字变了', async () => (await call('spaces', 'list', {})).find((card) => card.id === created.id)?.name === '门工作区·改', 10_000)
    check(true, '改名 → 后端名字是「门工作区·改」')
    await clickTestId(page, 'workspace-switch-default')
    await waitFor('切回缺省工作区、那张卡有「删除…」', () => exists(page, `[data-testid="workspace-remove-${created.id}"]`), 10_000, 20)
    await clickTestId(page, `workspace-remove-${created.id}`)
    const firstAsk = await answerConfirm(page, 'workspace.removeNext')
    check(anyOf(firstAsk, 'workspace.removeConsequenceSessions'), '第一段确认说清会连同会话一起删', firstAsk)
    await answerConfirm(page, 'workspace.removeFinal')
    await waitFor('后端清单里没了', async () => !(await call('spaces', 'list', {})).some((card) => card.id === created.id), 15_000)
    await waitFor('那张卡从屏上没了', async () => !(await exists(page, `[data-testid="workspace-card-${created.id}"]`)), 5_000, 20)
    check(true, '两段确认后删掉 → 后端清单里没了、卡也没了')
    await closePanel(page, '[data-testid="workspace-overview"]')

    process.stdout.write('\n[6/9] ③ 用量:合计与后端逐字一致、分项按服务商 / 模型\n')
    await openSettingsPage(page, 'usage')
    const usage = await call('cost', 'usage', { by: 'day' })
    await waitFor('合计画出来', () => exists(page, '[data-testid="usage-totals"]'), 10_000, 20)
    await waitFor('合计的请求数对上后端', async () => (await textOf(page, '[data-testid="usage-total-requests"]')) === String(usage.total.requests), 10_000, 20)
    check(usage.total.requests > 0 && usage.total.inputTokens + usage.total.outputTokens > 0, `后端说这 30 天有 ${usage.total.requests} 次请求、${usage.total.inputTokens + usage.total.outputTokens} 个 token;屏上请求数一致`)
    const dayBars = await page.evaluate(() => document.querySelectorAll('[data-testid="usage-chart"] [data-day]').length)
    check(dayBars === 30, `每天一根柱子:${dayBars} 根`)
    const providerRows = await page.evaluate(() => [...document.querySelectorAll('[data-testid="usage-row"]')].map((el) => el.getAttribute('data-usage-key')))
    check(providerRows.includes('fake'), '按服务商:有假服务商那一行', providerRows.join(' / '))
    await shot(page, '04-usage')
    await axeOn(page, '[data-testid="settings-panel"]', '用量')
    await page.evaluate(() => [...document.querySelectorAll('[data-testid="usage-by"] [role="radio"]')][1]?.click())
    await waitFor('切到按模型', () => page.evaluate(() => [...document.querySelectorAll('[data-testid="usage-row"]')].some((el) => el.getAttribute('data-usage-key') === 'fake/fake-1')), 5_000, 20)
    check(true, '按模型:有 fake/fake-1 那一行')

    process.stdout.write('\n[7/9] ④ 微信:扫码登录(假 iLink)、在线、白名单、退出\n')
    await openExtension(page, 'wechat')
    await waitFor('微信详情画出来、未登录', () => page.evaluate(() => document.querySelector('[data-testid="wechat-panel"]')?.getAttribute('data-logged-in') === 'false'), 10_000, 20)
    await clickTestId(page, 'wechat-login')
    await waitFor('一张码上屏', () => exists(page, '[data-testid="wechat-qr-code"]'), 15_000, 20)
    const left = await textOf(page, '[data-testid="wechat-qr-left"]')
    check(/\d+:\d\d/.test(left ?? ''), `码带倒数:${left}`)
    check(ilink.state.requests.includes('/ilink/bot/get_bot_qrcode'), '取码打的是假 iLink')
    await shot(page, '05-wechat-qr')
    await axeOn(page, '[data-testid="settings-panel"]', '微信扫码')
    ilink.confirm()
    await waitFor('屏上已登录', () => page.evaluate(() => document.querySelector('[data-testid="wechat-panel"]')?.getAttribute('data-logged-in') === 'true'), 20_000, 50)
    const account = await textOf(page, '[data-testid="wechat-account-name"]')
    check(account?.includes('owner-1'), `已登录 · ${account}`)
    check(!(await exists(page, '[data-testid="wechat-qr-code"]')), '登录成了,码收起来')
    await waitFor('白名单里有 owner-1', () => exists(page, '[data-testid="wechat-contact"][data-contact="owner-1"]'), 10_000, 20)
    check((await call('wechat', 'status', {})).loggedIn === true, '后端 wechat.status.loggedIn')
    const receive = msg('wechat.receive')
    await page.evaluate((labels) => [...document.querySelectorAll('[data-testid="wechat-panel"] [role="switch"]')].find((el) => labels.includes(el.getAttribute('aria-label')))?.click(), receive)
    await waitFor('后端开始收消息', async () => {
      const status = await call('wechat', 'status', {})
      return status.enabled && status.polling
    }, 15_000)
    await waitFor('屏上「正在收消息」', async () => anyOf((await textOf(page, '[data-testid="wechat-state"]')) ?? '', 'wechat.stateOn'), 10_000, 50)
    check(true, '打开「接收微信消息」→ 后端 polling、屏上「正在收消息」')
    await shot(page, '06-wechat-online')
    await axeOn(page, '[data-testid="settings-panel"]', '微信在线')
    await clickTestId(page, 'wechat-logout')
    await answerConfirm(page, 'wechat.signOut')
    await waitFor('屏上未登录', () => page.evaluate(() => document.querySelector('[data-testid="wechat-panel"]')?.getAttribute('data-logged-in') === 'false'), 15_000, 50)
    check((await call('wechat', 'status', {})).loggedIn === false, '退出登录 → 后端 loggedIn false、屏上未登录')

    process.stdout.write('\n[8/9] ⑤ 定时器:设置里加一条,任务面看得到下次几点\n')
    await openExtension(page, 'timer')
    await waitFor('定时器详情画出来', () => exists(page, '[data-testid="timer-panel"]'), 10_000, 20)
    await clickTestId(page, 'timer-add')
    await fill(page, '[data-testid="timer-form-name"]', TIMER_NAME)
    await fill(page, '[data-testid="timer-form-when"]', '0 9 * * *')
    await clickTestId(page, 'timer-save')
    const timer = await waitFor('后端 timer.list 有它、下次到点有数', async () => (await call('timer', 'list', {})).timers.find((one) => one.id === TIMER_NAME && one.nextAt !== null), 10_000)
    await waitFor('那一行上屏', () => exists(page, `[data-testid="timer-entry"][data-timer-id="${TIMER_NAME}"]`), 10_000, 20)
    check(true, `加了一条「${TIMER_NAME}」:下次 ${new Date(timer.nextAt).toLocaleString('zh-CN')}`)
    await shot(page, '07-timer')
    await axeOn(page, '[data-testid="settings-panel"]', '定时器')
    await closePanel(page, '[data-testid="settings-panel"]')
    await openTasksPanel(page)
    await waitFor('任务面「定时」一节列着它', () => page.evaluate((id) => document.querySelector(`[data-testid="timer-row"][data-timer-id="${id}"]`)?.getAttribute('data-next-at') ?? null, TIMER_NAME), 10_000, 20)
    check(true, '任务面「定时」一节列着它,带下次到点')
    await clickTestId(page, 'tasks-manage-timers')
    await waitFor('「管理定时」深链到设置里定时器的详情', () => page.evaluate(() => document.querySelector('[data-testid="extension-detail"]')?.getAttribute('data-extension-id') === 'timer'), 10_000, 20)
    check(true, '「管理定时」→ 设置里「定时器」那只扩展的详情')
    await closePanel(page, '[data-testid="settings-panel"]')
    await openTasksPanel(page)

    process.stdout.write('\n[9/9] ⑤⑥ 流程:翻译审校起一个 → 等你确认 → 确认 → 完成;再起一个 → 暂停 / 继续 / 取消\n')
    check(!(await tileDot(page)), '起之前「任务」瓦上没有点')
    await shot(page, '08-tasks-list-empty')
    await clickTestId(page, 'tasks-new')
    await waitFor('新建菜单', () => exists(page, '[data-testid="tasks-new-translate-review"]'), 5_000, 20)
    await clickTestId(page, 'tasks-new-translate-review')
    await waitFor('新建表上屏', () => exists(page, '[data-testid="translate-review-form"]'), 5_000, 20)
    await shot(page, '09-translate-review-form')
    await axeOn(page, '[data-testid="tasks-panel"]', '翻译审校新建表')
    await clickTestId(page, 'tasks-back')
    const firstJob = await startTranslateReview(page, SOURCE_TEXT)
    check(Boolean(firstJob), `起了一个任务 ${firstJob}`)
    await waitFor('走到「等你确认」', async () => (await detailState(page))?.waiting === 'confirm', 20_000, 50)
    check(await exists(page, '[data-testid="task-confirm-block"]'), '详情里「等你确认」那一块在')
    await waitFor('译文出来了', () => page.evaluate(() => document.querySelector('[data-testid="translate-review-translation"]')?.getAttribute('data-ready') === 'true'), 10_000, 20)
    const translation = await textOf(page, '[data-testid="translate-review-translation"]')
    check(translation.includes(SOURCE_TEXT), '译文那一块有字(假服务商回显了原文)')
    await waitFor('「任务」瓦亮点', () => tileDot(page), 10_000, 20)
    const jobTitle = (await call('job', 'get', { jobId: firstJob, limit: 1 })).job.title
    await waitFor('弹了一条「在等你确认」', async () => anyOf(await page.evaluate(() => document.body.textContent ?? ''), 'tasks.waitingNotice', { title: jobTitle }), 10_000, 50)
    check(true, `弹了一条「${jobTitle}」在等你确认`)
    await shot(page, '10-task-waiting-confirm')
    await axeOn(page, '[data-testid="tasks-panel"]', '等你确认的详情')
    await fill(page, '[data-testid="task-note"]', NOTE)
    await clickIn(page, '[data-testid="task-confirm-block"] [data-testid="task-confirm"]', '确认')
    await waitFor('接着走到完成', async () => (await detailState(page))?.status === 'completed', 20_000, 50)
    await waitFor('终稿出来了', () => page.evaluate(() => document.querySelector('[data-testid="translate-review-final"]')?.getAttribute('data-ready') === 'true'), 10_000, 20)
    const result = await call('translateReview', 'get', { jobId: firstJob })
    const finalText = await page.evaluate(() => document.querySelector('[data-testid="translate-review-final"] div')?.textContent ?? '')
    check(result.status === 'completed' && result.final === finalText, '确认后接着走完:后端 completed,终稿与 translateReview.get 逐字相等')
    check(finalText.includes(NOTE), '终稿那一步拿到了备注', finalText.slice(0, 120))
    check(await exists(page, '[data-testid="translate-review-source"]'), '原文、译文、终稿三块都画出来')
    await waitFor('「任务」瓦上的点灭了', async () => !(await tileDot(page)), 10_000, 20)
    await reveal(page, '[data-testid="translate-review-result"]')
    await shot(page, '11-task-completed')

    await clickTestId(page, 'tasks-back')
    const secondJob = await startTranslateReview(page, '第二句')
    await waitFor('第二个也走到「等你确认」', async () => (await detailState(page))?.waiting === 'confirm', 20_000, 50)
    await clickTestId(page, 'task-pause')
    await waitFor('后端 paused', async () => (await call('job', 'get', { jobId: secondJob, limit: 1 })).job.status === 'paused', 10_000)
    await waitFor('屏上 paused', async () => (await detailState(page))?.status === 'paused', 10_000, 20)
    check(true, '暂停 → 后端与屏上都是 paused')
    await clickTestId(page, 'task-resume')
    await waitFor('继续 → 回到等你确认', async () => (await call('job', 'get', { jobId: secondJob, limit: 1 })).job.status === 'waiting', 10_000)
    await waitFor('屏上回到等你确认', async () => (await detailState(page))?.waiting === 'confirm', 10_000, 20)
    check(true, '继续 → 后端与屏上回到「等你确认」')
    await clickIn(page, '[data-testid="task-cancel"]', '取消任务')
    await answerConfirm(page, 'tasks.cancel')
    await waitFor('后端 cancelled', async () => (await call('job', 'get', { jobId: secondJob, limit: 1 })).job.status === 'cancelled', 10_000)
    await waitFor('屏上 cancelled', async () => (await detailState(page))?.status === 'cancelled', 10_000, 20)
    check(true, '取消(先问一句)→ 后端与屏上都是 cancelled')
    await waitFor('没有任务在等你,瓦上的点灭了', async () => !(await tileDot(page)), 10_000, 20)
    const history = await page.evaluate(() => [...document.querySelectorAll('[data-testid="task-history"] [data-event]')].map((el) => el.getAttribute('data-event')))
    check(['created', 'waiting', 'paused', 'resumed', 'cancelled'].every((kind) => history.includes(kind)), `过程里记着开始、等确认、暂停、继续、取消(${history.join(' → ')})`)
    await clickTestId(page, 'tasks-back')
    await waitFor('列表两节:进行中没有、已结束有两个', () => page.evaluate(() => document.querySelectorAll('[data-testid="tasks-group-ended"] [data-testid="task-row"]').length === 2), 10_000, 20)
    await shot(page, '12-tasks-list')
    await axeOn(page, '[data-testid="tasks-panel"]', '任务列表')

    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-manage] ok —— ${results.length} 条断言:对话规则换了下一轮就用、工作区建改删、用量有数、微信扫码与在线与退出(假 iLink)、流程等确认后接着走与暂停继续取消、翻译审校出结果\n`)
  } finally {
    await run.closeAll()
    await ilink.close().catch(() => undefined)
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-manage] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
