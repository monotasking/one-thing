#!/usr/bin/env node
/**
 * `gate:next-key-pool` —— 新后端的钥匙池:一把钥匙出错自动换下一把,以及在「模型服务」页上换钥匙的值、改备注、上下移
 * (后端 `packages/backend-next/extension/extension-key-failover.ts` + 契约 `credentials.update / move / credentials.changed`;
 * 壳 `src/data/next/provider-settings-next.ts`、`src/providers/components/CredentialPool.tsx`)的离屏真机门。开关
 * `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端;服务商是测试名册里的假钥匙服务商 fake-keyed —— OpenAI Chat 协议,
 * 请求在后端进程里由一只假 fetch 按钥匙作答(钥匙里含 `-quota-` 答 429 insufficient_quota,别的答「钥匙 <末四位> 答:<那句话>」),
 * **不连任何网络**。
 *
 *  ① 预建(经后端):fake-keyed 两把钥匙 —— 第一把 `…-quota-0001`(会被判额度用完)、第二把 `…-ok-0002`;一条用 fake-keyed 的会话;
 *    「模型服务」页上第一把标「正在用」;
 *  ② 在那条会话里打一句「你好」发出去 → 这一轮照样答出来,答的是第二把(「钥匙 0002 答:你好」);后端那边第一把记着
 *    「额度用完」与时刻、`inUse` 挪到第二把;页上第一把那一行写「额度用完 · 刚刚」、「正在用」挪到第二把;
 *  ③ 页上「换一把密钥」给第一把换成 `…-ok-0003` → 后端那一把末四位 0003、出错记录清掉、「正在用」回到它;再发一句 →
 *    答的是新值(「钥匙 0003 答:…」);
 *  ④ 页上「改备注名」给第二把起名「备用」→ 后端那一把的备注是「备用」;
 *  ⑤ 页上第一把「下移」→ 后端与页上的顺序都是第二把在前、「正在用」跟着到第二把;再发一句 → 第二把答的;
 *    再「上移」回来 → 「正在用」回到第一把;
 *  ⑥ axe 扫一遍这一页;全程页面零报错。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(`--build-dir=`)、屏外档、临时 `--user-data-dir`、新旧 store 全是临时目录、
 * `file` 档钥匙(不碰真钥匙串)、测试扩展(`ONETHING_NEXT_TEST_EXTENSIONS=1`);输入走 `page.evaluate`(不动真光标);
 * `finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-key-pool [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickComposerSend,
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
  typeIntoComposer,
  waitFor,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-key-pool'))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null

const PROVIDER = 'fake-keyed'
const MODEL = 'fake-keyed-1'
const answerOf = (last4, question) => `钥匙 ${last4} 答:${question}`

const DICTS = ['zh', 'en'].map((lang) => readFileSync(path.join(appRoot, `src/i18n/${lang}.ts`), 'utf-8'))
function msg(key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const values = DICTS.map((src) => new RegExp(`'${escaped}':\\s*['"]((?:[^'"\\\\]|\\\\.)*)['"]`).exec(src)?.[1]).filter(Boolean)
  if (values.length !== 2) throw new Error(`字典里读不到 ${key}`)
  return values.map((value) => value.replace(/\\'/g, "'"))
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
  // 浮窗开合有一段淡入,截图等它停稳(只在要截图时等,不进任何断言的时间)。
  await delay(600)
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
}

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const axeDetail = (result) => result.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', ')

/* ── 页面里的几只手 ──────────────────────────────────────────────────────── */

async function typeInto(page, selector, value) {
  const ok = await page.evaluate(({ target, text }) => {
    const input = document.querySelector(target)
    if (!(input instanceof HTMLInputElement)) return false
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  }, { target: selector, text: value })
  if (!ok) throw new Error(`没有输入框:${selector}`)
}

async function clickButtonText(page, scope, texts) {
  const ok = await page.evaluate(({ selector, labels }) => {
    const button = [...(document.querySelector(selector)?.querySelectorAll('button') ?? [])].find((el) => labels.includes((el.textContent ?? '').trim()) && !el.disabled)
    if (!(button instanceof HTMLElement)) return false
    button.click()
    return true
  }, { selector: scope, labels: texts })
  if (!ok) throw new Error(`${scope} 里点不到「${texts.join(' / ')}」`)
}

/** 开那一行的 ⋯ 菜单,点名字是 `labels` 之一的那一项。 */
async function rowMenu(page, credentialId, labels, shotName = null) {
  await clickTestId(page, `pool-row-menu-${credentialId}`)
  await waitFor('⋯ 菜单开了', () => page.evaluate(() => document.querySelectorAll('[role="menuitem"]').length > 0), 5_000, 20)
  if (shotName) await shot(page, shotName)
  const ok = await page.evaluate((names) => {
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((el) => names.includes((el.textContent ?? '').trim()))
    if (!(item instanceof HTMLElement) || item.getAttribute('aria-disabled') === 'true') return false
    item.click()
    return true
  }, labels)
  if (!ok) throw new Error(`菜单里点不到「${labels.join(' / ')}」`)
}

/** 页上这一家钥匙池的行:按 DOM 序的 id、谁标「正在用」、出错那一句。 */
const poolRows = (page) => page.evaluate(() => [...document.querySelectorAll('[role="listitem"][data-testid^="pool-row-"]')].map((el) => {
  const id = el.getAttribute('data-testid').slice('pool-row-'.length)
  return { id, inUse: el.getAttribute('data-in-use') === 'true', failure: el.querySelector(`[data-testid="pool-row-failure-${id}"]`)?.textContent ?? null }
}))

const backendKeys = async (record) => (await nextCall(record, 'credentials', 'list', {})).filter((card) => card.kind === 'apiKey' && card.providerId === PROVIDER)

async function openSettingsPage(page, id) {
  if (!(await hasTestId(page, 'settings-panel'))) {
    await waitFor('Dock 上的「设置」瓦就位', () => hasTestId(page, 'entry-settings'), 20_000)
    await clickTestId(page, 'entry-settings')
    await waitFor('设置开了', () => hasTestId(page, 'settings-panel'), 10_000)
  }
  await waitFor(`导航里有 ${id} 那一页`, () => hasTestId(page, `settings-nav-${id}`), 10_000)
  await clickTestId(page, `settings-nav-${id}`)
  await waitFor(`设置停在 ${id} 那一页`, () => hasTestId(page, `settings-page-${id}`), 10_000)
}

async function openKeyPool(page) {
  await openSettingsPage(page, 'models')
  await waitFor('模型服务的新面画出来', () => page.evaluate(() => document.querySelector('[data-testid="providers-panel"]')?.getAttribute('data-backend-shape') === 'services'), 20_000)
  await clickTestId(page, `provider-row-${PROVIDER}`)
  await waitFor('详情换成假钥匙服务商、钥匙池画出来', () => page.evaluate(() => document.querySelectorAll('[role="listitem"][data-testid^="pool-row-"]').length > 0), 10_000)
}

async function closeSettings(page) {
  if (!(await hasTestId(page, 'settings-panel'))) return
  await clickTestId(page, 'entry-settings')
  await waitFor('设置收起(让出聊天区)', async () => !(await hasTestId(page, 'settings-panel')), 10_000)
}

async function settledReply(page) {
  const read = async () => (await readPaneMessages(page)).filter((one) => one.role === 'assistant').at(-1)?.text ?? ''
  let last = await read()
  let since = Date.now()
  return waitFor('回答播完(半秒多没再长)', async () => {
    const now = await read()
    if (now !== last) {
      last = now
      since = Date.now()
      return undefined
    }
    return Date.now() - since >= 600 ? now : undefined
  }, 20_000, 100)
}

/** 在那条会话里打一句发出去,等助手那一条答完;答的是哪一句交回来。 */
async function chat(page, sessionId, text) {
  await closeSettings(page)
  await ensureOverview(page, `session-row-${sessionId}`)
  await clickTestId(page, `session-row-${sessionId}`)
  await waitFor('那一条的输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))), 15_000, 20)
  const before = (await readPaneMessages(page)).filter((one) => one.role === 'assistant').length
  await typeIntoComposer(page, text)
  await clickComposerSend(page)
  await waitFor(`「${text}」那一轮答完`, async () => {
    const assistants = (await readPaneMessages(page)).filter((one) => one.role === 'assistant')
    const mode = await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="composer-send"]')?.getAttribute('data-mode') ?? null)
    return assistants.length > before && mode !== 'stop' && assistants.at(-1).text.includes('答:') ? assistants.at(-1).text : undefined
  }, 20_000)
  return settledReply(page)
}

async function main() {
  const run = createGateRun()
  try {
    process.stdout.write('\n[1/7] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)
    const nextStore = await run.tempDir('next-key-pool-gate-next-store-')
    const shellStore = await run.tempDir('next-key-pool-gate-shell-store-')
    const userDataDir = await run.tempDir('next-key-pool-gate-udd-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })

    process.stdout.write('\n[2/7] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1);预建两把钥匙与一条会话\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())?.setSize(1440, 900)
    })
    const first = await nextCall(record, 'credentials', 'add', { providerId: PROVIDER, secret: 'sk-gate-quota-0001', label: '第一把' })
    const second = await nextCall(record, 'credentials', 'add', { providerId: PROVIDER, secret: 'sk-gate-ok-0002' })
    const sessionId = (await nextCall(record, 'session', 'create', { title: '钥匙池门', settings: { model: { providerId: PROVIDER, modelId: MODEL } } })).id
    check(first.inUse === true && second.inUse === false, '后端:第一把是「正在用」', JSON.stringify([first, second]))

    process.stdout.write('\n[3/7] ①「模型服务」页:两把钥匙、第一把标「正在用」(界面先切到中文,截图给人看)\n')
    await openSettingsPage(page, 'general')
    await page.evaluate((labels) => [...document.querySelectorAll('[role="radio"]')].find((el) => labels.includes((el.textContent ?? '').trim()))?.click(), msg('settings.localeZh'))
    await waitFor('界面换成中文', () => page.evaluate(() => document.documentElement.lang?.startsWith('zh') || [...document.querySelectorAll('[data-testid^="settings-nav-"]')].some((el) => (el.textContent ?? '').includes('通用'))), 5_000, 20)
    await openKeyPool(page)
    const initial = await waitFor('两行都在', async () => {
      const rows = await poolRows(page)
      return rows.length === 2 ? rows : undefined
    }, 10_000)
    check(initial[0].id === first.id && initial[0].inUse && !initial[1].inUse && initial.every((row) => row.failure === null), '页上第一把在前、标「正在用」,没有出错那一句', JSON.stringify(initial))
    await shot(page, '01-two-keys')

    process.stdout.write('\n[4/7] ② 第一把额度用完:一次对话照样答出来,出错那一句写上、「正在用」挪到第二把\n')
    const reply = await chat(page, sessionId, '你好')
    check(reply.includes(answerOf('0002', '你好')), '这一轮答出来了,答的是第二把', reply)
    await shot(page, '02-chat-answered')
    const afterFailover = await backendKeys(record)
    check(afterFailover[0].failure?.fault === 'quota' && afterFailover[0].inUse === false && afterFailover[1].inUse === true, '后端:第一把记着额度用完、「正在用」是第二把', JSON.stringify(afterFailover))
    await openKeyPool(page)
    const reason = msg('modelServices.keyFailQuota')
    const failedRows = await waitFor('页上第一把写「额度用完」、「正在用」挪到第二把', async () => {
      const rows = await poolRows(page)
      return rows.length === 2 && rows[0].failure && reason.some((text) => rows[0].failure.includes(text)) && !rows[0].inUse && rows[1].inUse ? rows : undefined
    }, 10_000)
    const justNow = msg('modelServices.keyFailedJustNow').map((template) => template.replace('{reason}', '').trim())
    check(justNow.some((text) => failedRows[0].failure.includes(text)), `那一句说的是原因与时刻:「${failedRows[0].failure.replace(/^ · /, '')}」`)
    await shot(page, '03-failure-noted')

    process.stdout.write('\n[5/7] ③ 页上给第一把换一把密钥 → 后端是新值、出错记录清掉、「正在用」回到它;再发一句用的是新值\n')
    await rowMenu(page, first.id, msg('providers.keyMenuReplace'))
    await waitFor('换密钥的对话框开了', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="service-key-form"] input[type="password"]'))), 5_000, 20)
    await typeInto(page, '[data-testid="service-key-form"] input[type="password"]', 'sk-gate-ok-0003')
    await shot(page, '04-replace-strip')
    await clickTestId(page, 'service-key-save')
    const replaced = await waitFor('后端那一把换成新值', async () => {
      const keys = await backendKeys(record)
      return keys[0]?.last4 === '0003' ? keys : undefined
    }, 10_000)
    check(replaced[0].id === first.id && replaced[0].failure === undefined && replaced[0].inUse === true, '后端:同一条、末四位 0003、出错记录清掉、「正在用」回到它', JSON.stringify(replaced))
    const afterReplace = await waitFor('页上那一行跟上', async () => {
      const rows = await poolRows(page)
      return rows[0]?.inUse && rows[0].failure === null && !(await hasTestId(page, 'service-key-form')) ? rows : undefined
    }, 10_000)
    check(afterReplace[0].inUse && !afterReplace[1].inUse, '页上:出错那一句没了、「正在用」回到第一把、对话框收起')
    check(await page.evaluate((id) => (document.querySelector(`[data-testid="pool-row-${id}"]`)?.textContent ?? '').includes('0003'), first.id), '页上那一行的尾号是 0003')
    const replyNew = await chat(page, sessionId, '换了值')
    check(replyNew.includes(answerOf('0003', '换了值')), '再发一句,用的是新值', replyNew)

    process.stdout.write('\n[6/7] ④ 改备注名;⑤ 下移 / 上移:顺序与「正在用」跟着变\n')
    await openKeyPool(page)
    await rowMenu(page, second.id, msg('modelServices.keyRename'))
    await waitFor('改备注的对话框开了', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="service-key-form"] input'))), 5_000, 20)
    await typeInto(page, '[data-testid="service-key-form"] input', '备用')
    await clickTestId(page, 'service-key-save')
    await waitFor('后端那一把的备注是「备用」', async () => (await backendKeys(record)).find((card) => card.id === second.id)?.label === '备用', 10_000)
    check(await waitFor('页上那一行写着「备用」', () => page.evaluate((id) => (document.querySelector(`[data-testid="pool-row-${id}"]`)?.textContent ?? '').includes('备用'), second.id), 10_000), '改备注:后端与页上都是「备用」')

    await rowMenu(page, first.id, msg('providers.keyMoveDown'), '05-row-menu')
    const movedDown = await waitFor('后端顺序变成第二把在前', async () => {
      const keys = await backendKeys(record)
      return keys[0]?.id === second.id ? keys : undefined
    }, 10_000)
    check(movedDown[0].inUse === true && movedDown[1].inUse === false, '后端:下移之后「正在用」是排到前面的第二把', JSON.stringify(movedDown.map((card) => [card.last4, card.inUse])))
    const rowsDown = await waitFor('页上顺序与「正在用」跟着变', async () => {
      const rows = await poolRows(page)
      return rows[0]?.id === second.id && rows[0].inUse && !rows[1].inUse ? rows : undefined
    }, 10_000)
    check(rowsDown[1].id === first.id, '页上:第二把在前、标「正在用」')
    await shot(page, '06-moved-down')
    const replyMoved = await chat(page, sessionId, '挪了')
    check(replyMoved.includes(answerOf('0002', '挪了')), '下移之后再发一句,第二把答的', replyMoved)
    await openKeyPool(page)
    await rowMenu(page, first.id, msg('providers.keyMoveUp'))
    const rowsUp = await waitFor('上移回来:第一把在前、标「正在用」', async () => {
      const rows = await poolRows(page)
      return rows[0]?.id === first.id && rows[0].inUse && !rows[1].inUse ? rows : undefined
    }, 10_000)
    check((await backendKeys(record))[0].id === first.id && rowsUp.length === 2, '上移:后端与页上都回到第一把在前、「正在用」跟着回来')
    await shot(page, '07-moved-up')

    process.stdout.write('\n[7/7] ⑥ axe 扫这一页;全程页面零报错\n')
    const axe = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-testid="settings-panel"]').withTags(axeTags).analyze()
    check(axe.violations.length === 0, 'axe:钥匙池这一页零违例', axeDetail(axe))
    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-key-pool] ok —— ${results.length} 条断言:第一把额度用完时一次对话照样由第二把答出来、出错原因与时刻写在那一行、「正在用」跟着挪;换值后用的是新值;改备注;下移上移后顺序与「正在用」跟着变;不连网\n`)
  } finally {
    await run.closeAll()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-key-pool] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
