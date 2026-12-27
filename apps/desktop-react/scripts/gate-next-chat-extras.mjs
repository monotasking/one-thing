#!/usr/bin/env node
/**
 * `gate:next-chat-extras` —— 新后端档聊天区的五件事(10-26)的离屏真机门:回答被截断时的提示、自动翻译的译文、
 * 改了再发、会话目录已移除、换几个模型对比。开关 `ONETHING_BACKEND_NEXT=1`,桌面自己拉起新后端,服务商是假服务商
 * (`!cutoff <字数>` 吐那么多字后以输出达到上限收场,`!cutoff thinking` 只吐思考就收场;别的话回显),不连真外网。
 *
 *  ① 截断:发「!cutoff 2400」→ 回答下有一行「输出达到上限,回复被截断」;发「!cutoff thinking」→ 那一轮只有思考,
 *     提示是「思考还没结束就被截断,没有生成回复」;账本里两轮最后一次请求的 finish 都是 length;这时一段译文都没有;
 *  ② 译文:打开扩展「自动翻译」→ 下一轮回答下面出现译文(内容是假服务商把回答又回显一遍),缺省展开;点头那一行收起、
 *     正文藏起,再点展开;账本里记着 ext/translate/result;
 *  ③ 会话目录:rail 与键都不在聊天区里(目录已退役);
 *  ④ 改了再发:第三句「编辑」→ 气泡原地变编辑框 → 改字发出去 → 账本多一条从上一条回答开的分支、新分支上第一句是改过的话、
 *     回答是它的回显;那一句下面是「2 / 2」→ 点上一个 → 原来那句回来、「1 / 2」;
 *  ⑤ 换几个模型对比:在原来那句上点「对比模型」→ 浮层里勾 fake-1 与 fake-counted → 开始 → 那一句下面出现对比卡,
 *     两家各答完、写出对比、卡说「已完成」并展开对比结果;那一句的版本数变成 4;点卡上 fake-counted 那一行 → 换到那条分支、
 *     那一行标「正在看」;账本里 ext/model-compare/started / forked / ended 三条齐全;
 *  译文、编辑框、选模型浮层、对比卡与用户消息下那一排站在屏上时各扫一遍 axe;全程页面零报错。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(`--build-dir=`)、屏外档、临时 `--user-data-dir`、新旧 store 全是临时目录、
 * `file` 档钥匙、假服务商、不连 5175;输入走 `page.evaluate`(不动真光标);`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-chat-extras [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickComposerSend,
  clickTestId,
  composerMode,
  createGateRun,
  delay,
  ensureOverview,
  gateArgs,
  nextCall,
  nextGateEnv,
  prepareArtifacts,
  readNextDiscovery,
  typeIntoComposer,
  waitFor,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-chat-extras'))
const shotsDir = args.get('shots') ? path.resolve(args.get('shots')) : null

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

/** 截一张图给人看(只在给了 `--shots=` 时)。先等进场动效走完 —— 截到半透明的浮层不说明任何事。 */
async function shot(page, name) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await delay(400)
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
}

/**
 * 一块新面站在屏上时扫一遍 axe(与 `gate:next-chat` 的权限卡、`gate:browser` ⑪ 同一套标签、同一个 legacy 模式;这几块面只在新后端下
 * 有,`gate:a11y` 起的旧宿主等不到它们,所以 axe 长在这道门上)。
 */
async function axeScan(page, selectors, label) {
  // 先让过渡走完(钮从禁灰翻成可点、浮层淡入):扫到半截的透明度,量出来的对比度不是这一态的。
  await delay(400)
  let builder = new AxeBuilder({ page }).setLegacyMode(true).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'])
  for (const selector of selectors) builder = builder.include(selector)
  const axe = await builder.analyze()
  for (const violation of axe.violations) {
    process.stdout.write(`      [${violation.impact}] ${violation.id} —— ${violation.help}\n`)
    for (const node of violation.nodes.slice(0, 4)) process.stdout.write(`        ${node.target.join(' ')}\n`)
  }
  check(axe.violations.length === 0, `${label} axe 零违例(过了 ${axe.passes.length} 条规则)`)
}

/* ── 页面里的几只手(一律 page.evaluate)────────────────────────────────── */

/** 活动那一层的消息行:id、角色、正文、行里那几格的读数。 */
function readRows(page) {
  return page.evaluate(() => [...document.querySelectorAll('[data-pane-on] article[data-message-id]')].map((el) => ({
    id: el.getAttribute('data-message-id'),
    role: el.getAttribute('data-role'),
    text: el.textContent ?? '',
    stop: el.querySelector('[data-testid="chat-stop-notice"]')?.textContent ?? null,
    translation: el.querySelector('[data-testid="chat-translation"]') ? {
      expanded: el.querySelector('[data-testid="chat-translation"] [role="button"]')?.getAttribute('aria-expanded'),
      bodyHidden: Boolean(el.querySelector('[data-testid="chat-translation-body"]')?.hidden),
      body: el.querySelector('[data-testid="chat-translation-body"]')?.textContent ?? '',
    } : null,
    branch: el.querySelector('[data-branch-switch]')?.getAttribute('data-branch-switch') ?? null,
    compare: [...el.querySelectorAll('[data-testid="chat-compare-card"]')].map((card) => ({
      status: card.getAttribute('data-compare-status'),
      entries: [...card.querySelectorAll('[data-compare-entry]')].map((row) => ({ model: row.getAttribute('data-compare-entry'), status: row.getAttribute('data-compare-entry-status'), current: row.getAttribute('aria-current') === 'true' })),
      verdict: card.querySelector('[data-testid="chat-compare-verdict"]')?.textContent ?? null,
    })),
  })))
}

function readOldVersion(page) {
  return page.evaluate(() => {
    const pane = document.querySelector('[data-pane-on]:has([data-testid="composer-dock"])')
    return {
      bar: pane?.querySelector('[data-testid="old-version-bar"]')?.textContent ?? null,
      composer: Boolean(pane?.querySelector('[data-testid="composer-capsule"]')),
      editable: Boolean(pane?.querySelector('[data-testid="chat-action-edit"], [data-testid="chat-action-compare"]')),
      retryable: Boolean(pane?.querySelector('[data-testid="chat-action-retry"]')),
    }
  })
}

function clickInBar(page, index) {
  return page.evaluate((at) => {
    const buttons = [...document.querySelectorAll('[data-pane-on] [data-testid="old-version-bar"] [data-old-version-actions] button')]
    buttons[at]?.click()
  }, index)
}

const userRow = (rows, text) => rows.find((row) => row.role === 'user' && row.text.includes(text))
const assistantRows = (rows) => rows.filter((row) => row.role === 'assistant')

async function sendAndSettle(page, text, label) {
  await typeIntoComposer(page, text)
  await clickComposerSend(page)
  await waitFor(`「${label}」发出去了(发送键翻成停止或已经收场)`, async () => (await readRows(page)).some((row) => row.role === 'user' && row.text.includes(text)), 15_000, 20)
  await waitFor(`「${label}」那一轮收场`, async () => (await composerMode(page)) === 'send', 30_000, 20)
}

/** 在某条用户消息那一行里点一个 testid(按正文认行)。 */
async function clickInRow(page, text, testId) {
  const ok = await page.evaluate(({ needle, id }) => {
    const row = [...document.querySelectorAll('[data-pane-on] article[data-role="user"]')].find((el) => (el.textContent ?? '').includes(needle))
    const target = row?.querySelector(`[data-testid="${id}"]`)
    if (!(target instanceof HTMLElement)) return false
    target.click()
    return true
  }, { needle: text, id: testId })
  if (!ok) throw new Error(`「${text}」那一行里点不到 ${testId}`)
}

/** 悬停在某一句上(CDP 鼠标事件只进这扇窗,不动真光标):动作那一排浮现,等淡入走完。 */
async function hoverUserRow(page, text) {
  const point = await page.evaluate((needle) => {
    const row = [...document.querySelectorAll('[data-pane-on] article[data-role="user"]')].find((el) => (el.textContent ?? '').includes(needle))
    row?.scrollIntoView({ block: 'center' })
    const rect = row?.getBoundingClientRect()
    return rect ? { x: rect.right - 40, y: rect.top + Math.min(24, rect.height / 2) } : null
  }, text)
  if (!point) throw new Error(`找不到「${text}」那一句`)
  await page.mouse.move(point.x, point.y)
  await delay(300)
}

async function connected(page) {
  await waitFor('渲染层连上新后端', async () => {
    const value = await page.evaluate(() => window.__d0 ?? null)
    return value && (value.rpcOk || value.error) ? value : undefined
  }, 40_000)
}

async function main() {
  const run = createGateRun()
  try {
    process.stdout.write('\n[1/8] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)
    const nextStore = await run.tempDir('next-extras-gate-next-store-')
    const shellStore = await run.tempDir('next-extras-gate-shell-store-')
    const userDataDir = await run.tempDir('next-extras-gate-udd-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })

    process.stdout.write('\n[2/8] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1),建一条聊天会话并打开\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await connected(page)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())?.setSize(1440, 900))
    await nextCall(record, 'settings', 'patch', { id: 'auto-title', patch: { enabled: false } })
    const { id: sessionId } = await nextCall(record, 'session', 'create', { title: '五件事' })
    await ensureOverview(page, `session-row-${sessionId}`)
    await clickTestId(page, `session-row-${sessionId}`)
    await waitFor('那一条的输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))), 15_000, 20)
    check(true, `会话 ${sessionId} 打开了`)

    process.stdout.write('\n[3/8] ① 截断:!cutoff 2400 → 被截断的那一句;!cutoff thinking → 思考还没结束那一句\n')
    await sendAndSettle(page, '!cutoff 2400', '!cutoff 2400')
    const cutRow = await waitFor('回答下面出现收场提示', async () => assistantRows(await readRows(page)).find((row) => row.stop !== null), 15_000, 20)
    check(msg('chat.stopOutputLimitNoLimit').includes(cutRow.stop), `正文写了一半被截断:「${cutRow.stop}」`)
    check(cutRow.text.includes('0123456789'), '截断那一轮的正文照样在屏上')
    await sendAndSettle(page, '!cutoff thinking', '!cutoff thinking')
    const thoughtRow = await waitFor('第二轮也出收场提示', async () => {
      const rows = assistantRows(await readRows(page))
      return rows.length === 2 && rows[1].stop !== null ? rows[1] : undefined
    }, 15_000, 20)
    check(msg('chat.stopOutputLimitThinkingNoLimit').includes(thoughtRow.stop), `思考把上限花光了:「${thoughtRow.stop}」`)
    const foldAfterCut = await nextCall(record, 'session', 'get', { sessionId })
    check(foldAfterCut.messages.filter((m) => m.role === 'assistant').every((m) => m.finish === 'length' && m.status === 'completed'), '账本里两轮正常收场、最后一次请求的 finish 都是 length')
    check((await readRows(page)).every((row) => row.translation === null), '自动翻译没开:一段译文都没有')
    await shot(page, '01-cutoff')

    process.stdout.write('\n[4/8] ② 译文:打开「自动翻译」→ 下一轮回答下面出现译文;点头那一行收起 / 展开\n')
    await nextCall(record, 'settings', 'patch', { id: 'translate', patch: { enabled: true, target: 'English' } })
    await sendAndSettle(page, 'hello translate', 'hello translate')
    const translated = await waitFor('那一轮回答下面出现译文', async () => assistantRows(await readRows(page)).at(-1)?.translation ?? undefined, 20_000, 50)
    check(translated.expanded === 'true' && !translated.bodyHidden, '译文缺省展开')
    check(translated.body.includes('hello translate'), `译文是假服务商把回答又回显一遍:「${translated.body.slice(0, 80)}」`)
    const toggleTranslation = () => page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-pane-on] article[data-role="assistant"]')]
      const head = rows.at(-1)?.querySelector('[data-testid="chat-translation"] [role="button"]')
      if (head instanceof HTMLElement) head.click()
    })
    await toggleTranslation()
    const collapsed = await waitFor('点头那一行:收起', async () => {
      const value = assistantRows(await readRows(page)).at(-1)?.translation
      return value?.expanded === 'false' ? value : undefined
    }, 5_000, 20)
    check(collapsed.bodyHidden, '收起之后正文藏起,只剩那一行')
    await toggleTranslation()
    await waitFor('再点:展开', async () => assistantRows(await readRows(page)).at(-1)?.translation?.expanded === 'true', 5_000, 20)
    check(true, '再点一下展开回来')
    const ledger = await nextCall(record, 'session', 'ledger', { sessionId })
    const resultRecords = ledger.records.filter((r) => r.type === 'ext/translate/result')
    check(resultRecords.length === 1, `账本里一条 ext/translate/result(target ${resultRecords[0]?.data?.target})`)
    await axeScan(page, ['[data-pane-on] [data-testid="chat-translation"]'], '译文')
    await shot(page, '02-translation')
    await nextCall(record, 'settings', 'patch', { id: 'translate', patch: { enabled: false } })

    process.stdout.write('\n[5/8] ③ 会话目录:rail 已从聊天里移除\n')
    const outlines = await page.evaluate(() => ({
      rails: document.querySelectorAll('[data-pane-on] [data-testid="toc-rail"]').length,
      keys: document.querySelectorAll('[data-pane-on] [data-testid^="toc-key-"]').length,
    }))
    check(outlines.rails === 0 && outlines.keys === 0, 'rail 与键都不在聊天区里', JSON.stringify(outlines))
    await shot(page, '03-no-outline')

    process.stdout.write('\n[6/8] ④ 改了再发:第三句「编辑」→ 改字发出去 → 新的一版「2 / 2」→ 翻回原来那句「1 / 2」只能看 → 恢复这一版\n')
    const actionsShown = await page.evaluate(() => {
      const row = [...document.querySelectorAll('[data-pane-on] article[data-role="user"]')].find((el) => (el.textContent ?? '').includes('hello translate'))
      row?.scrollIntoView({ block: 'center' })
      return [...(row?.querySelectorAll('[data-testid="chat-user-actions"] button') ?? [])].map((el) => el.getAttribute('data-testid'))
    })
    check(JSON.stringify(actionsShown) === JSON.stringify(['chat-action-edit', 'chat-action-compare', 'chat-action-repeat']), `用户消息下那一排:${actionsShown.join(' / ')}`)
    await hoverUserRow(page, 'hello translate')
    await shot(page, '04-user-actions-hover')
    await clickInRow(page, 'hello translate', 'chat-action-edit')
    await waitFor('气泡原地变成编辑框', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="chat-edit-box"] textarea'))), 5_000, 20)
    await axeScan(page, ['[data-pane-on] [data-testid="chat-edit-box"]'], '编辑框')
    await shot(page, '04b-edit-box')
    await page.evaluate((value) => {
      const area = document.querySelector('[data-pane-on] [data-testid="chat-edit-box"] textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, value)
      area.dispatchEvent(new Event('input', { bubbles: true }))
    }, 'hello edited')
    await clickTestId(page, 'chat-edit-send')
    const edited = await waitFor('新分支上是改过的那句与它的回答', async () => {
      const rows = await readRows(page)
      const user = userRow(rows, 'hello edited')
      const answer = assistantRows(rows).at(-1)
      return user && user.branch === '2/2' && answer?.text.includes('echo(3): hello edited') && !userRow(rows, 'hello translate') ? { user, answer } : undefined
    }, 20_000, 50)
    check(true, `那一句下面是「${edited.user.branch}」,回答「${edited.answer.text.slice(0, 40)}」`)
    const foldAfterEdit = await nextCall(record, 'session', 'get', { sessionId })
    const secondAnswer = foldAfterEdit.messages.filter((m) => m.role === 'assistant' && m.branchId === 'main')[1]
    const editBranch = Object.values(foldAfterEdit.branches).find((branch) => branch.id !== 'main')
    check(editBranch?.fromMessageId === secondAnswer?.id && editBranch?.parentBranchId === 'main', '账本:新分支从上一条回答开(根分支是父分支)')
    check(foldAfterEdit.messages.some((m) => m.role === 'user' && m.branchId === editBranch?.id && m.content === 'hello edited'), '账本:新分支上第一句是改过的话')
    await shot(page, '05-edited')
    await clickInRow(page, 'hello edited', 'chat-action-edit')
    await waitFor('编辑框又开了', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="chat-edit-box"] textarea'))), 5_000, 20)
    await page.keyboard.press('Escape')
    await waitFor('Esc:编辑框收起、气泡回来', async () => !(await page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="chat-edit-box"]')))) && Boolean(userRow(await readRows(page), 'hello edited')), 5_000, 20)
    check(true, 'Esc 取消编辑:气泡原样回来,没有开新分支')
    const switchedBack = await page.evaluate(() => {
      const row = [...document.querySelectorAll('[data-pane-on] article[data-role="user"]')].find((el) => (el.textContent ?? '').includes('hello edited'))
      const prev = row?.querySelector('[data-branch-step="prev"]')
      if (!(prev instanceof HTMLElement)) return false
      prev.click()
      return true
    })
    check(switchedBack, '点「上一个分支」')
    const original = await waitFor('原来那句回来了', async () => {
      const row = userRow(await readRows(page), 'hello translate')
      return row?.branch === '1/2' ? row : undefined
    }, 10_000, 20)
    check(!userRow(await readRows(page), 'hello edited'), `原来那句「hello translate」回来了、下面是「${original.branch}」`)
    const reading = await readOldVersion(page)
    check(reading.bar !== null && !reading.composer, `旧版本只能看:输入框换成了「${reading.bar}」`)
    check(!reading.editable && !reading.retryable, '旧版本上没有编辑、对比、重试')
    await axeScan(page, ['[data-pane-on] [data-testid="old-version-bar"]'], '旧版本那一行')
    await shot(page, '05b-old-version')
    await clickInBar(page, 1)
    await waitFor('回到当前:改过的那句回来、输入框回来', async () => Boolean(userRow(await readRows(page), 'hello edited')) && (await readOldVersion(page)).composer, 10_000, 20)
    check(true, '「回到当前」:改过的那句与输入框都回来了')
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-branch-step="prev"]:not(:disabled)')?.click())
    await waitFor('又翻到旧版本', async () => (await readOldVersion(page)).bar !== null, 10_000, 20)
    await clickInBar(page, 0)
    await waitFor('恢复这一版:原来那句留着、输入框回来', async () => Boolean(userRow(await readRows(page), 'hello translate')) && (await readOldVersion(page)).composer, 10_000, 20)
    const restoredFold = await nextCall(record, 'session', 'get', { sessionId })
    check(restoredFold.currentBranchId === 'main' && Object.keys(restoredFold.branches).length === 2, '「恢复这一版」:账本里当前对话是原来那一版,改过的那一版还在')

    process.stdout.write('\n[7/8] ⑤ 换几个模型对比:原来那句「对比模型」→ 勾两家 → 开始 → 对比卡跑完、写出对比;点一家只是看,点「用这个」才接着聊\n')
    await clickInRow(page, 'hello translate', 'chat-action-compare')
    await waitFor('选模型的浮层开了', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="chat-compare-picker"] [data-compare-model]'))), 10_000, 20)
    const listed = await page.evaluate(() => [...document.querySelectorAll('[data-testid="chat-compare-picker"] [data-compare-model]')].map((el) => el.getAttribute('data-compare-model')))
    check(listed.includes('fake/fake-1') && listed.includes('fake/fake-counted'), `浮层里列出了假服务商的两型:${listed.join(', ')}`)
    await page.evaluate(() => {
      for (const model of ['fake/fake-1', 'fake/fake-counted']) {
        const box = document.querySelector(`[data-testid="chat-compare-picker"] [data-compare-model="${model}"] input`)
        if (box instanceof HTMLInputElement && !box.checked) box.click()
      }
    })
    await waitFor('开始钮能点了', () => page.evaluate(() => document.querySelector('[data-testid="chat-compare-start"]')?.disabled === false), 5_000, 20)
    await axeScan(page, ['[data-testid="chat-compare-picker"]'], '选模型浮层')
    await shot(page, '06-compare-picker')
    await clickTestId(page, 'chat-compare-start')
    await waitFor('浮层收起', () => page.evaluate(() => !document.querySelector('[data-testid="chat-compare-picker"]')), 10_000, 20)
    const card = await waitFor('对比卡跑完、写出对比', async () => {
      const row = userRow(await readRows(page), 'hello translate')
      const found = row?.compare[0]
      return found && found.status === 'completed' && found.verdict ? { row, card: found } : undefined
    }, 30_000, 50)
    check(card.card.entries.map((entry) => entry.model).join(',') === 'fake/fake-1,fake/fake-counted' && card.card.entries.every((entry) => entry.status === 'completed'), `两家都答完:${JSON.stringify(card.card.entries)}`)
    check(card.card.verdict.length > 0, `写出了对比:「${card.card.verdict.slice(0, 60)}」`)
    check(card.row.branch === '1/4', `那一句现在有 4 个版本(原来、改过、两家):「${card.row.branch}」`)
    // 动作那一排平时是透明的(悬停才浮现):扫它要扫浮现那一态 —— 悬停在那一句上、等淡入走完再扫。
    await hoverUserRow(page, 'hello translate')
    await axeScan(page, ['[data-pane-on] [data-testid="chat-compare-card"]', '[data-pane-on] [data-testid="chat-user-actions"]'], '对比卡与用户消息下那一排')
    await shot(page, '07-compare-card')
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('[data-pane-on] article[data-role="user"]')].find((el) => (el.textContent ?? '').includes('hello translate'))
      row?.querySelector('[data-compare-entry="fake/fake-counted"]')?.click()
    })
    const viewing = await waitFor('换到 fake-counted 那条分支', async () => {
      const rows = await readRows(page)
      const row = userRow(rows, 'hello translate')
      const entry = row?.compare[0]?.entries.find((one) => one.model === 'fake/fake-counted')
      return row?.branch === '4/4' && entry?.current ? { row, answer: assistantRows(rows).at(-1) } : undefined
    }, 10_000, 20)
    check(viewing.answer?.text.includes('hello translate'), `看的是那一家的回答,卡上那一行标「正在看」:${viewing.row.branch}`)
    const stillMain = await nextCall(record, 'session', 'get', { sessionId })
    check(stillMain.currentBranchId === 'main' && (await readOldVersion(page)).bar !== null, '对比跑完、点开看都不动当前对话')
    const compareLedger = await nextCall(record, 'session', 'ledger', { sessionId })
    const compareTypes = compareLedger.records.map((r) => r.type).filter((type) => type.startsWith('ext/model-compare/'))
    check(JSON.stringify(compareTypes) === JSON.stringify(['ext/model-compare/started', 'ext/model-compare/forked', 'ext/model-compare/ended']), `账本里三条齐全:${compareTypes.join(' → ')}`)
    await shot(page, '08-compare-switched')
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-compare-use="fake/fake-counted"]')?.click())
    await waitFor('用这个:输入框回来', async () => (await readOldVersion(page)).composer, 10_000, 20)
    await sendAndSettle(page, 'after choosing', '选中之后接着聊')
    const chosen = await nextCall(record, 'session', 'get', { sessionId })
    const spoken = chosen.messages.find((m) => m.role === 'user' && m.content === 'after choosing')
    check(chosen.branches[chosen.currentBranchId]?.title === 'fake/fake-counted' && spoken?.branchId === chosen.currentBranchId, '「用这个」:那一家的回答成了当前对话,接着聊的话落在上面')
    await shot(page, '09-compare-chosen')
    await typeIntoComposer(page, '!stream 300 20')
    await clickComposerSend(page)
    await waitFor('当前对话跑起来了', async () => (await composerMode(page)) === 'stop', 10_000, 10)
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-compare-entry="fake/fake-1"]')?.click())
    const running = await waitFor('翻到旧版本', () => page.evaluate(() => {
      const bar = document.querySelector('[data-pane-on] [data-testid="old-version-bar"]')
      const buttons = [...(bar?.querySelectorAll('[data-old-version-actions] button') ?? [])]
      return bar ? { text: bar.textContent, disabled: buttons.map((button) => button.disabled) } : null
    }), 10_000, 10)
    check(running.text.includes('running') && running.disabled.join() === 'true,false', `当前对话在跑:说出来、恢复灰着、回到当前能点:「${running.text}」`)
    await shot(page, '10-old-while-running')

    process.stdout.write('\n[8/8] 收尾:全程页面零报错\n')
    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-chat-extras] ok —— ${results.length} 条断言:截断提示两种说法、译文出现与收起、会话目录已移除、改了再发开新分支且能切回、换几个模型对比跑完写出对比且能切到某一家\n`)
  } finally {
    await run.closeAll()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-chat-extras] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
