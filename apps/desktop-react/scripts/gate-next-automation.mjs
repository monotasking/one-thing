#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickComposerSend,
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
const COMMA = '\uFF0C'
const WHAT = '总结昨天的提交'
const SENTENCE = `每个工作日早上 9 点${COMMA}${WHAT}`
const PLAIN = '看看有没有该升的依赖'
const STAGE_KEY = 'onething.stage'

const zh = readFileSync(path.join(appRoot, 'src/i18n/zh.ts'), 'utf-8')
const msg = (key) => {
  const found = new RegExp(`'${key.replace(/\./g, '\\.')}':\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(zh)
  if (!found) throw new Error(`字典里读不到 ${key}`)
  return found[1].replace(/\\'/g, "'")
}

const results = []
function check(ok, label, detail = '') {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label}${detail ? ` —— ${detail}` : ''}`)
}

let shots = 0
async function shot(page, name) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.waitForTimeout(250)
  shots += 1
  await page.screenshot({ path: path.join(shotsDir, `${String(shots).padStart(2, '0')}-${name}.png`) })
}

const LIVE = (selector) =>
  [...document.querySelectorAll(selector)].find((el) => !el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])') && el.getBoundingClientRect().width > 0)

const inPage = (page, body, arg) => page.evaluate(`(${body})(${LIVE.toString()}, ${JSON.stringify(arg ?? null)})`)
const shown = (page, testId) => inPage(page, '(live, id) => Boolean(live(`[data-testid="${id}"]`))', testId)
const textOf = (page, testId) => inPage(page, '(live, id) => live(`[data-testid="${id}"]`)?.textContent ?? null', testId)
const until = (label, predicate) => waitFor(label, predicate, 10_000, 30)
const untilShown = (page, testId) => until(`${testId} 上屏`, () => shown(page, testId))
const untilGone = (page, testId) => until(`${testId} 收起`, async () => !(await shown(page, testId)))

async function press(page, testId) {
  await untilShown(page, testId)
  await until(`${testId} 点得动`, () => inPage(page, '(live, id) => { const el = live(`[data-testid="${id}"]`); if (!el || el.disabled || el.getAttribute("aria-disabled") === "true") return false; el.click(); return true }', testId))
}

async function type(page, testId, value) {
  await untilShown(page, testId)
  await inPage(page, `(live, [id, value]) => {
    const el = live(\`[data-testid="\${id}"]\`)
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }`, [testId, value])
}

async function axeOn(page, selector, label) {
  const result = await new AxeBuilder({ page }).setLegacyMode(true).include(selector).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).disableRules(['color-contrast']).analyze()
  check(result.violations.length === 0, `axe:${label}零违例`, result.violations.map((v) => `${v.id}:${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', '))
}

async function main() {
  const run = createGateRun()
  let live
  try {
    process.stdout.write('\n[1/6] 产物与临时目录\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    const nextStore = await run.tempDir('next-automation-gate-next-store-')
    const shellStore = await run.tempDir('next-automation-gate-shell-store-')
    const userDataDir = await run.tempDir('next-automation-gate-udd-')
    const workdir = realpathSync(await run.tempDir('next-automation-gate-work-'))
    const home = realpathSync(await run.tempDir('next-automation-gate-home-'))
    const env = { ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }), HOME: home }
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    await nextCall(seeder.record, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    const other = (await nextCall(seeder.record, 'session', 'create', { title: '花园' })).id
    const chat = (await nextCall(seeder.record, 'session', 'create', { title: '随便聊聊' })).id
    await nextCall(seeder.record, 'session', 'create', { title: '修登录', workdir })
    await seeder.stop()

    const { app, page, cdp } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    live = page
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    const connected = () => waitFor('渲染层连上新后端', () => page.evaluate(() => (window.__d0?.rpcOk ? true : null)), 40_000)
    await connected()
    await page.evaluate((key) => {
      const prev = JSON.parse(window.localStorage.getItem(key) ?? '{"state":{}}')
      window.localStorage.setItem(key, JSON.stringify({ ...prev, state: { ...prev.state, locale: 'zh' } }))
    }, STAGE_KEY)
    await page.reload()
    await page.waitForLoadState('domcontentloaded')
    await connected()
    const resize = (width, height) => app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows().find((one) => !one.isDestroyed()).setSize(...size), [width, height])
    await resize(1280, 820)
    const record = await waitFor('发现文件', () => readNextDiscovery(nextStore))
    const list = async () => (await nextCall(record, 'timer', 'list', { spaceId: 'default' })).timers
    const session = (sessionId) => nextCall(record, 'session', 'get', { sessionId })
    const settled = (sessionId, turns) => waitFor(`${sessionId} 第 ${turns} 轮收场`, async () => {
      const fold = await session(sessionId)
      const replies = fold.messages.filter((one) => one.role === 'assistant')
      return replies.length >= turns && replies.every((one) => one.status !== 'streaming') ? fold : undefined
    }, 30_000, 50)

    process.stdout.write('\n[2/6] 左栏:一条都没有时有「新建自动化」;点它开新建页,光标在框里\n')
    await openSidebar(page)
    await untilShown(page, 'session-sidebar-automations')
    check((await textOf(page, 'automation-new'))?.trim() === msg('automation.new'), '左栏最上面一行是「新建自动化」')
    await shot(page, 'sidebar-empty')
    await press(page, 'automation-new')
    await untilShown(page, 'new-automation')
    await until('光标在输入框里', () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'automation-sentence'))
    check(true, '新建页打开,光标在输入框里')
    await until('窗口标题写「新建自动化」', () => page.evaluate((text) => document.body.textContent.includes(text), msg('automation.new')))
    await shot(page, 'new-empty')
    await axeOn(page, '[data-testid="new-automation"]', '新建页')

    process.stdout.write('\n[3/6] 写一句话 → 时间认出来 → 创建;没写时间按回车先让选\n')
    await type(page, 'automation-sentence', PLAIN)
    await page.keyboard.press('Enter')
    await untilShown(page, 'automation-when-popover')
    check((await list()).length === 0, '没写时间按回车:弹出选时间,什么都没建')
    await shot(page, 'new-when-unset')
    await axeOn(page, '[data-testid="automation-when-popover"]', '选时间')
    await page.keyboard.press('Escape')
    await untilGone(page, 'automation-when-popover')
    await type(page, 'automation-sentence', SENTENCE)
    await until('时间那一截标出来', async () => (await textOf(page, 'automation-phrase')) === '每个工作日早上 9 点')
    check((await textOf(page, 'automation-when'))?.trim() === '工作日 09:00', '「每个工作日早上 9 点」认成「工作日 09:00」')
    await press(page, 'automation-when')
    await untilShown(page, 'automation-upcoming')
    await shot(page, 'new-when-open')
    await page.keyboard.press('Escape')
    await untilGone(page, 'automation-when-popover')
    await page.evaluate(() => document.querySelector('[data-testid="automation-sentence"]').focus())
    await page.keyboard.press('Enter')
    const made = await until('后端多了一条', async () => (await list())[0])
    const mine = made.message.sessionId
    check(made.cron === '0 9 * * 1-5' && made.message.text === WHAT, `建成:${made.cron}「${made.message.text}」`)
    await untilShown(page, 'automation-first')
    await untilShown(page, 'session-schedule')
    await until('左栏自动化里有它', () => inPage(page, '(live, id) => Boolean(live(`[data-testid="session-sidebar-automations"] [data-testid="session-row-${id}"]`))', mine))
    const copies = await page.evaluate((id) => document.querySelectorAll(`[data-testid^="session-sidebar-list-"][data-shown] [data-testid="session-row-${id}"]`).length, mine)
    check(copies === 1, '会话打开了,左栏只在自动化里出现一次', `${copies}`)
    check((await textOf(page, 'session-schedule'))?.trim() === '工作日 09:00', '标题栏右上写着「工作日 09:00」')
    await until('标题栏写着它的名字', () => page.evaluate((what) => document.querySelector('[data-testid="topbar-tabs"]').innerText.includes(what), WHAT))
    check(true, '标题栏写着它的名字')
    const rowTime = await inPage(page, '(live, id) => { const span = [...live(`[data-testid="session-row-${id}"]`).querySelectorAll("span")].at(-1); return { text: span?.innerText ?? "", width: span?.getBoundingClientRect().width ?? 0, row: live(`[data-testid="session-row-${id}"]`).innerText } }', mine)
    check(/明天|\d\d:\d\d|周/.test(rowTime.row), '左栏行尾看得见下次什么时候', JSON.stringify(rowTime))
    await shot(page, 'created')

    process.stdout.write('\n[4/6] 现在试一次 → 再跑一次:两条时间线,同一句话只画一次;改时间、暂停\n')
    await press(page, 'automation-try-now')
    await settled(mine, 1)
    await untilGone(page, 'automation-first')
    await press(page, 'session-schedule')
    await untilShown(page, 'session-schedule-popover')
    await shot(page, 'schedule-open')
    await axeOn(page, '[data-testid="session-schedule-popover"]', '改自动化')
    await press(page, 'automation-run-now')
    await settled(mine, 2)
    const runs = await until('两条运行时间线', () => page.evaluate((what) => {
      const pane = document.querySelector('[data-pane-on]:has([data-testid="composer-input"])')
      const seams = pane.querySelectorAll('[data-testid="automation-run"]').length
      const bubbles = [...pane.querySelectorAll('[data-testid="sent-message"][data-writer="timer"]')].filter((el) => el.textContent.includes(what)).length
      return seams === 2 ? { seams, bubbles } : null
    }, WHAT))
    check(runs.bubbles === 1, '两次运行两条时间线,那句话只画一次', JSON.stringify(runs))
    await shot(page, 'ran-twice')
    await press(page, 'session-schedule')
    await untilShown(page, 'automation-form')
    await page.evaluate((label) => [...document.querySelectorAll('[data-testid="automation-form"] [role="radio"], [data-testid="automation-form"] [role="tab"]')].find((el) => el.textContent.trim() === label).click(), msg('automation.repeat.weekly'))
    await press(page, 'automation-day-4')
    await type(page, 'automation-time', '18:30')
    await shot(page, 'schedule-weekly')
    await press(page, 'automation-form-submit')
    await until('后端改成每周一、四 18:30', async () => (await list())[0].cron === '30 18 * * 1,4')
    await untilGone(page, 'automation-form')
    check((await textOf(page, 'session-schedule'))?.trim() === '每周一、四 18:30', '改完标题栏跟着变')
    await press(page, 'session-schedule')
    await press(page, 'automation-pause')
    await until('后端暂停了', async () => (await list())[0].paused)
    await until('左栏写「已暂停」', () => inPage(page, '(live, [id, text]) => live(`[data-testid="session-row-${id}"]`)?.innerText.includes(text)', [mine, msg('automation.paused')]))
    check(true, '暂停之后左栏写「已暂停」')
    await shot(page, 'paused')
    await page.keyboard.press('Escape')
    await untilGone(page, 'session-schedule-popover')

    process.stdout.write('\n[5/6] 做过的事设成定时;聊天里摆出来的卡片:创建、不用了\n')
    await ensureOverview(page, `session-row-${chat}`)
    await press(page, `session-row-${chat}`)
    await until('聊天会话的输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))))
    await until('换到聊天会话', async () => !(await shown(page, 'session-schedule')))
    const openChat = async (sessionId) => {
      await press(page, `session-row-${sessionId}`)
      await until(`换到 ${sessionId}`, () => inPage(page, '(live, id) => live(`[data-testid="session-row-${id}"]`)?.getAttribute("aria-selected") === "true"', sessionId))
      await until('输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))))
    }
    const propose = async (sessionId, text) => {
      await typeIntoComposer(page, `!tool automation_propose ${JSON.stringify({ text, cron: '0 18 * * 5' })}`)
      await clickComposerSend(page)
      await settled(sessionId, 1)
    }
    await propose(chat, '把这周的会话整理成周报')
    await untilShown(page, 'automation-proposal-create')
    await shot(page, 'proposal')
    await axeOn(page, '[data-testid="automation-proposal"]', '自动化卡片')
    await press(page, 'automation-proposal-create')
    await until('后端多了周报那一条', async () => (await list()).some((one) => one.message.text === '把这周的会话整理成周报' && one.proposal?.sessionId === chat))
    await untilShown(page, 'automation-open')
    check(true, '卡片点「创建」→ 建成,卡片换成「已创建」和「打开」')
    await openChat(other)
    await propose(other, '提醒我浇花')
    await until('那张卡片上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-proposal-state="asking"]'))))
    await press(page, 'automation-proposal-decline')
    await until('卡片写「没有创建」', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-proposal-state="declined"]'))))
    check((await list()).length === 2, '「不用了」→ 卡片写「没有创建」,后端没多')
    await shot(page, 'proposal-settled')
    await openChat(chat)
    await typeIntoComposer(page, PLAIN)
    await clickComposerSend(page)
    await settled(chat, 2)
    await page.evaluate(() => [...document.querySelectorAll('[data-pane-on] [data-testid="chat-action-repeat"]')].at(-1).click())
    await untilShown(page, 'chat-repeat-popover')
    check((await inPage(page, '(live) => live(\'[data-testid="automation-form-text"]\')?.value')) === PLAIN, '「定时重复」带着原话')
    await shot(page, 'repeat-turn')
    await press(page, 'automation-form-submit')
    await until('这个会话自己成了自动化', async () => (await list()).some((one) => one.message.sessionId === chat))
    await until('它在左栏自动化里', () => inPage(page, '(live, id) => Boolean(live(`[data-testid="session-sidebar-automations"] [data-testid="session-row-${id}"]`))', chat))
    check(true, '「定时重复」→ 这个会话移到左栏自动化里')
    await shot(page, 'repeat-made')

    process.stdout.write('\n[6/6] 取消定时:会话留着,回到原来的分组;暗色与窄窗各看一眼\n')
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await press(page, 'session-schedule')
    await untilShown(page, 'session-schedule-popover')
    await shot(page, 'dark-schedule')
    await press(page, 'automation-remove')
    await until('确认框', () => page.evaluate(() => Boolean(document.querySelector('[role="alertdialog"][aria-modal="true"]'))))
    await shot(page, 'dark-remove')
    await page.evaluate((text) => [...document.querySelectorAll('[role="alertdialog"][aria-modal="true"] button')].find((el) => el.textContent.trim() === text).click(), msg('automation.remove'))
    await until('后端没了这一条', async () => !(await list()).some((one) => one.message.sessionId === chat))
    await until('左栏自动化里没了、别处还在', () => page.evaluate((id) => {
      const rows = [...document.querySelectorAll(`[data-testid="session-row-${id}"]`)]
      return rows.length > 0 && rows.every((el) => !el.closest('[data-testid="session-sidebar-automations"]'))
    }, chat))
    check((await session(chat)).messages.length >= 4, '取消定时:会话和里面的内容都在')
    await press(page, 'automation-new')
    await untilShown(page, 'new-automation')
    await type(page, 'automation-sentence', SENTENCE)
    await shot(page, 'dark-new')
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] })
    await resize(620, 720)
    await shot(page, 'narrow-new')
    const overflow = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="new-automation"]')
      return root.scrollWidth - root.clientWidth
    })
    check(overflow <= 0, '窄窗新建页不横向溢出', `${overflow}`)
    check(pageErrors.length === 0, '整程零页面错误', pageErrors.join('\n'))
    process.stdout.write(`\n[gate:next-automation] ok —— ${results.length} 项\n`)
  } catch (error) {
    if (live) await shot(live, 'failed').catch(() => undefined)
    throw error
  } finally {
    await run.closeAll()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-automation] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
