#!/usr/bin/env node
/**
 * `gate:next-models` —— 设置 ·「模型服务」与「工作区」两页接新后端(S4-c;数据层接缝 `src/data/provider-settings.ts`、
 * `src/data/credentials-port.ts`,新会话用哪一型 `src/data/next/model-defaults-next.ts`)的离屏真机门。开关
 * `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端(假服务商、`file` 档钥匙、门自己起的假授权服务器)。
 *
 * 预建:独立起一台新后端,给 DeepSeek 存一把钥匙(池子就此按主密钥封好)、建一条聊天会话;停掉它,**把主密钥文件挪开** ——
 * 桌面拉起的那台后端一读池子就是「已锁定」。然后:
 *  ⑧ 锁定横幅:顶部那一排通知里亮「凭证已锁定」+「重试」;把钥匙文件放回 → 点「重试」→ 横幅收掉;
 *  ⓪ 新后端下设置里画得出「模型服务」页(新那一块面),左栏**只有一行 OpenAI**(没有单独一行 ChatGPT 订阅),点进去
 *    分段器两格:API 密钥、ChatGPT 订阅;axe 扫一遍这一页;
 *  ① 钥匙:DeepSeek 那一家列着预建的那把、标「正在用」→ 界面上加一把 → 出现(后端列表里也有)→ 停用第一把 → 那一行
 *    变淡(透明度读出来)、「正在用」挪到第二把 → 删掉加的那把 → 消失(后端列表里也没了);
 *  ② 订阅登录(假 OAuth):点「登录」→ 主进程收到「打开授权页」(门截住,不开真浏览器)→ 门替浏览器打一遍授权地址
 *    (302 到本机回调)→ 账号那一行出现 → 退出登录 → 那一行标「要重新登录」→ 重新登录走另一条路:不打回调,
 *    把回调地址贴进框里提交 → 那一行回来 → 删除这个账号 → 那一行没了;
 *  ③ 思考档:假服务商 fake-counted 那一行选「高」→ `models.list` 里那一型的 configured 是 high;
 *  ④ 档位:Kimi 那一家「钥匙是在哪开的」切到编程套餐 → 设置里 kimi.endpoint = coding,型号表换成套餐那几只(k3);
 *  ⑤ 模型选择器:加了钥匙的 OpenAI 只有一个组头,没登录的 ChatGPT 订阅不出现;在抽屉里挑 fake-counted → 点「新会话」→
 *    新会话的环境就是 fake/fake-counted(`session.create` 带上了);
 *  ⑥ 导出导入:「工作区」页导出(对话框里有「订阅登录不在里面」那一句;下载落到门自己的临时目录)→ 经后端删掉那把钥匙 →
 *    导入刚才那份 → 那把钥匙回来(同一个 id);
 *  全程页面零报错。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(`--build-dir=`)、屏外档、临时 `--user-data-dir`、新旧 store 全是临时
 * 目录、`file` 档钥匙(不碰真钥匙串)、假服务商;「打开授权页」在主进程里截住(不开真浏览器),下载落门的临时目录
 * (不碰 ~/Downloads);输入走 `page.evaluate` / Playwright 的 `setInputFiles`(不动真光标);`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-models [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import {
  appRoot,
  clickTestId,
  createGateRun,
  delay,
  ensureOverview,
  gateArgs,
  clickComposerSend,
  hasTestId,
  typeIntoComposer,
  nextCall,
  nextGateEnv,
  prepareArtifacts,
  readNextDiscovery,
  readPaneMessages,
  waitFor,
  listProviderFamily,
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
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
}

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
const axeDetail = (result) => result.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', ')

/* ── 假授权服务器(与 next:smoke ⑭ 那一台同一套口:/authorize 302 到回调、/token 发令牌、/revoke)──────────────── */

function startIssuer() {
  const state = { issued: 0 }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (req.method === 'GET' && url.pathname === '/authorize') {
        const target = new URL(url.searchParams.get('redirect_uri') ?? '')
        target.searchParams.set('code', `code-${state.issued + 1}`)
        target.searchParams.set('state', url.searchParams.get('state') ?? '')
        res.writeHead(302, { location: target.toString() })
        res.end()
        return
      }
      const form = Object.fromEntries(new URLSearchParams(body))
      if (req.method === 'POST' && url.pathname === '/token') {
        state.issued += 1
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ access_token: `gate-at-${state.issued}`, refresh_token: `gate-rt-${state.issued}`, expires_in: 3600, sub: 'gate-user', email: 'gate@example.test', grant: form.grant_type }))
        return
      }
      if (req.method === 'POST' && url.pathname === '/revoke') {
        res.writeHead(200)
        res.end('{}')
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(() => done())) })))
}

/* ── 页面里的几只手 ──────────────────────────────────────────────────────── */

/** 点一个按钮(在某个容器里、按字典里那两句认)。 */
async function clickButtonText(page, scope, texts) {
  const ok = await page.evaluate(({ selector, labels }) => {
    const root = document.querySelector(selector)
    const button = [...(root?.querySelectorAll('button') ?? [])].find((el) => labels.includes((el.textContent ?? '').trim()) && !el.disabled)
    if (!(button instanceof HTMLElement)) return false
    button.click()
    return true
  }, { selector: scope, labels: texts })
  if (!ok) throw new Error(`${scope} 里点不到「${texts.join(' / ')}」`)
}

/** 给一只输入框换值(原生 setter + input 事件,与 gate-next-files 同一手)。 */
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

async function confirmRemoval(page) {
  await waitFor('确认框开出来', () => page.evaluate(() => Boolean(document.querySelector('[role="alertdialog"][aria-modal="true"]'))), 5_000, 20)
  await clickButtonText(page, '[role="alertdialog"][aria-modal="true"]', msg('providers.keyDelete'))
}

const menuOpen = (page) => page.evaluate(() => document.querySelectorAll('[role="menuitem"]').length > 0)

/** 当前空间(新后端的缺省空间)那一池的凭证卡。 */
const poolCards = (record) => nextCall(record, 'credentials', 'list', {})

/** 左栏那几行:id 与行上的名字。 */
const railRows = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid^="provider-row-"]')].map((el) => ({
  id: el.getAttribute('data-testid').slice('provider-row-'.length),
  text: (el.textContent ?? '').trim(),
})))

async function selectFamily(page, id) {
  await listProviderFamily(page, id)
  await clickTestId(page, `provider-row-${id}`)
  await waitFor(`详情换成 ${id}`, () => page.evaluate((want) => document.querySelector(`[data-testid="provider-row-${want}"]`)?.getAttribute('aria-current') === 'true' || document.querySelector(`[data-testid="provider-row-${want}"]`)?.getAttribute('aria-selected') === 'true', id), 10_000, 20)
}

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

async function main() {
  const run = createGateRun()
  const issuer = await startIssuer()
  try {
    process.stdout.write('\n[1/10] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    const nextStore = await run.tempDir('next-models-gate-next-store-')
    const shellStore = await run.tempDir('next-models-gate-shell-store-')
    const userDataDir = await run.tempDir('next-models-gate-udd-')
    const downloads = await run.tempDir('next-models-gate-downloads-')
    const env = { ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }), ONETHING_NEXT_FAKE_OAUTH_ISSUER: issuer.url }

    process.stdout.write('\n[2/10] 预建(独立起一台新后端):DeepSeek 一把钥匙、一条聊天会话;停掉它,把主密钥文件挪开\n')
    const seeder = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
    const seededKey = await nextCall(seeder.record, 'credentials', 'add', { providerId: 'deepseek', secret: 'sk-gate-seeded-0001', label: '预建' })
    const chatId = (await nextCall(seeder.record, 'session', 'create', { title: '模型门 · 聊天' })).id
    await seeder.stop()
    const keyFile = path.join(nextStore, 'credentials-master.key')
    check(existsSync(keyFile), '预建之后 store 里有那把主密钥文件(file 档)', keyFile)
    const keyAside = `${keyFile}.gate-aside`
    renameSync(keyFile, keyAside)

    process.stdout.write('\n[3/10] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1);截住「打开外链」与下载\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await app.evaluate(({ shell, session }, dir) => {
      globalThis.__gateOpened = []
      shell.openExternal = async (url) => { globalThis.__gateOpened.push(url) }
      session.defaultSession.on('will-download', (_event, item) => { item.setSavePath(`${dir}/${item.getFilename()}`) })
    }, downloads)
    const opened = () => app.evaluate(() => globalThis.__gateOpened.slice())
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())
      win.setSize(1440, 900)
    })

    process.stdout.write('\n[4/10] ⑧ 锁定横幅:主密钥读不到 → 顶部横幅 +「重试」;放回钥匙 → 点重试 → 横幅收掉\n')
    const bannerTitles = msg('credentials.lockedBanner')
    const banner = () => page.evaluate((titles) => [...document.querySelectorAll('[data-testid="toast-row"]')].find((el) => titles.some((title) => (el.textContent ?? '').includes(title)))?.textContent ?? null, bannerTitles)
    const bannerText = await waitFor('「凭证已锁定」横幅亮起', banner, 20_000, 50)
    check(msg('credentials.retry').some((label) => bannerText.includes(label)), '横幅上有「重试」', bannerText)
    check((await nextCall(record, 'credentials', 'status', {})).state === 'locked', '后端此刻答 locked')
    await shot(page, '01-locked-banner')
    renameSync(keyAside, keyFile)
    const retried = await page.evaluate(({ titles, labels }) => {
      const row = [...document.querySelectorAll('[data-testid="toast-row"]')].find((el) => titles.some((title) => (el.textContent ?? '').includes(title)))
      const button = [...(row?.querySelectorAll('button') ?? [])].find((el) => labels.includes((el.textContent ?? '').trim()))
      if (!(button instanceof HTMLElement)) return false
      button.click()
      return true
    }, { titles: bannerTitles, labels: msg('credentials.retry') })
    check(retried, '点了横幅上的「重试」')
    await waitFor('横幅收掉', async () => (await banner()) === null, 15_000, 50)
    check((await nextCall(record, 'credentials', 'status', {})).state === 'ready', '钥匙放回之后重试:横幅收掉、后端答 ready')

    process.stdout.write('\n[5/10] ⓪ 设置里画得出「模型服务」(新那一块面);左栏只有一行 OpenAI,点进去两种接法\n')
    await openSettingsPage(page, 'models')
    await waitFor('模型服务的新面画出来(名册到了)', () => page.evaluate(() => document.querySelector('[data-testid="providers-panel"]')?.getAttribute('data-backend-shape') === 'services' && document.querySelectorAll('[data-testid^="provider-row-"]').length > 0), 20_000)
    check(!(await railRows(page)).some((row) => row.id === 'openai'), '没配置的 OpenAI 不在左栏')
    await selectFamily(page, 'openai')
    const rows = await railRows(page)
    const openaiRows = rows.filter((row) => /OpenAI/.test(row.text))
    check(openaiRows.length === 1 && openaiRows[0].id === 'openai', '左栏只有一行 OpenAI', rows.map((row) => `${row.id}「${row.text}」`).join(' / '))
    check(!rows.some((row) => row.id === 'chatgpt'), '没有单独一行 ChatGPT 订阅')
    check(!rows.some((row) => row.id === 'kimi-code' || /编程套餐|Coding/.test(row.text)), '编程套餐不另成一家')
    const modes = await waitFor('OpenAI 详情里的接法分段器', () => page.evaluate(() => {
      const radios = [...document.querySelectorAll('[data-testid="providers-panel"] [role="radiogroup"] [role="radio"]')].map((el) => (el.textContent ?? '').trim())
      return radios.length > 0 ? radios : undefined
    }), 10_000)
    check(modes.length === 2 && msg('providers.modeApi').some((label) => modes[0].startsWith(label)) && modes[1].startsWith('ChatGPT 订阅'), 'OpenAI 里两种接法:API 密钥、ChatGPT 订阅', modes.join(' | '))
    await shot(page, '02-openai-family')
    await waitFor('面板里的过渡都走完', () => page.evaluate(() => (document.querySelector('[data-testid="settings-panel"]')?.getAnimations({ subtree: true }) ?? []).every((one) => one.playState !== 'running' || one.effect?.getComputedTiming().endTime === Infinity)), 5_000, 50)
    const axe = await new AxeBuilder({ page }).setLegacyMode(true).include('[data-testid="settings-panel"]').withTags(axeTags).analyze()
    check(axe.violations.length === 0, 'axe:新后端下的模型服务页零违例', axeDetail(axe))

    process.stdout.write('\n[6/10] ① 钥匙:列出、加、停用(变淡、「正在用」换人)、删\n')
    await selectFamily(page, 'deepseek')
    await waitFor('预建那把钥匙在列表里、标「正在用」', () => page.evaluate((id) => document.querySelector(`[data-testid="pool-row-${id}"]`)?.getAttribute('data-in-use') === 'true', seededKey.id), 10_000)
    check(true, `预建那把(${seededKey.id},尾号 ${seededKey.last4})列着、标「正在用」`)
    await clickTestId(page, 'service-key-add')
    await waitFor('添加密钥的对话框开了', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="service-key-form"] input[type="password"]'))), 5_000, 20)
    await typeInto(page, '[data-testid="service-key-form"] input[type="password"]', 'sk-gate-added-0002')
    await clickTestId(page, 'service-key-save')
    const added = await waitFor('后端列表里多了一把', async () => (await poolCards(record)).find((card) => card.kind === 'apiKey' && card.providerId === 'deepseek' && card.last4 === '0002'), 10_000)
    await waitFor('界面上多了那一行', () => hasTestId(page, `pool-row-${added.id}`), 10_000)
    check((await page.evaluate((id) => document.querySelector(`[data-testid="pool-row-${id}"]`)?.getAttribute('data-in-use'), added.id)) === null, '加的那一把排在后面、不是「正在用」')
    await clickTestId(page, `pool-row-menu-${seededKey.id}`)
    await waitFor('第一把的 ⋯ 菜单开了', () => menuOpen(page), 5_000, 20)
    await clickTestId(page, `pool-row-toggle-${seededKey.id}`)
    await waitFor('第一把停用:那一行标停用、「正在用」挪到第二把', () => page.evaluate(({ first, second }) =>
      document.querySelector(`[data-testid="pool-row-${first}"]`)?.getAttribute('data-disabled') === 'true'
      && document.querySelector(`[data-testid="pool-row-${second}"]`)?.getAttribute('data-in-use') === 'true', { first: seededKey.id, second: added.id }), 10_000)
    const disabledText = await page.evaluate((id) => document.querySelector(`[data-testid="pool-row-${id}"]`)?.textContent ?? '', seededKey.id)
    check(msg('modelServices.keyDisabled').some((text) => disabledText.includes(text)), '停用的那一行写着「已停用」', disabledText)
    await waitFor('后端那边这一把停用了', async () => (await poolCards(record)).find((card) => card.id === seededKey.id)?.disabled === true, 10_000)
    check(true, '后端那边这一把是停用的')
    await shot(page, '03-keys-disabled')
    await clickTestId(page, `pool-row-menu-${added.id}`)
    await waitFor('第二把的 ⋯ 菜单开了', () => menuOpen(page), 5_000, 20)
    await clickTestId(page, `pool-row-delete-${added.id}`)
    await confirmRemoval(page)
    await waitFor('删掉的那一行没了', async () => !(await hasTestId(page, `pool-row-${added.id}`)), 10_000)
    check(!(await poolCards(record)).some((card) => card.id === added.id), '删掉的那一把后端列表里也没了')
    await clickTestId(page, `pool-row-menu-${seededKey.id}`)
    await waitFor('第一把的 ⋯ 菜单开了', () => menuOpen(page), 5_000, 20)
    await clickTestId(page, `pool-row-toggle-${seededKey.id}`)
    await waitFor('第一把重新启用', () => page.evaluate((id) => document.querySelector(`[data-testid="pool-row-${id}"]`)?.getAttribute('data-in-use') === 'true', seededKey.id), 10_000)
    check(true, '重新启用之后第一把又是「正在用」')

    process.stdout.write('\n[7/10] ② 订阅登录(假 OAuth):浏览器回调一遍、退出登录、贴回调地址重新登录、删除这个账号\n')
    await selectFamily(page, 'fake-oauth')
    await clickTestId(page, 'service-account-sign-in')
    const authorizeUrl = await waitFor('主进程收到「打开授权页」(门截住)', async () => (await opened()).find((url) => url.startsWith(`${issuer.url}/authorize?`)), 15_000, 50)
    check(await hasTestId(page, 'auth-flow-callback-input'), '登录那一屏有「贴回调地址」那一格')
    await shot(page, '04-signin-flow')
    const callback = await fetch(authorizeUrl)
    check(callback.ok, `门替浏览器打了一遍授权地址,回调落到本机(${callback.status})`)
    const account = await waitFor('账号那一行出现', async () => {
      const card = (await poolCards(record)).find((one) => one.kind === 'oauth' && one.providerId === 'fake-oauth')
      return card && (await hasTestId(page, `oauth-account-${card.id}`)) ? card : undefined
    }, 15_000)
    check(account.account === 'gate@example.test', `账号是 ${account.account}`)
    await page.evaluate((id) => document.querySelector(`[data-testid="oauth-account-${id}"] button[aria-haspopup="menu"]`)?.click(), account.id)
    await waitFor('账号的 ⋯ 菜单开了', () => menuOpen(page), 5_000, 20)
    check(await hasTestId(page, `oauth-account-logout-${account.id}`) && await hasTestId(page, `oauth-account-remove-${account.id}`), '菜单里「退出登录」与「删除这个账号」是两项')
    await clickTestId(page, `oauth-account-logout-${account.id}`)
    await waitFor('退出登录:那一行标「要重新登录」', () => page.evaluate((id) => document.querySelector(`[data-testid="oauth-account-${id}"]`)?.getAttribute('data-needs-login') === 'true', account.id), 10_000)
    check((await poolCards(record)).find((one) => one.id === account.id)?.needsLogin === true, '后端那边这一条留着、要重新登录')
    await shot(page, '05-needs-login')
    const before = (await opened()).length
    await clickTestId(page, `oauth-account-relogin-${account.id}`)
    const reloginUrl = await waitFor('重新登录:又一次「打开授权页」', async () => (await opened()).slice(before).find((url) => url.startsWith(`${issuer.url}/authorize?`)), 15_000, 50)
    const redirect = await fetch(reloginUrl, { redirect: 'manual' })
    const pasted = redirect.headers.get('location')
    check(Boolean(pasted) && pasted.startsWith('http://127.0.0.1:'), '这一次不打回调:拿到回调地址', pasted ?? '')
    await waitFor('贴地址那一格在', () => hasTestId(page, 'auth-flow-callback-input'), 5_000, 20)
    await typeInto(page, '[data-testid="auth-flow-callback-input"]', pasted)
    await clickTestId(page, 'auth-flow-callback-submit')
    await waitFor('贴进去的回调地址登成了:那一行不再要重新登录', () => page.evaluate((id) => {
      const row = document.querySelector(`[data-testid="oauth-account-${id}"]`)
      return Boolean(row) && row.getAttribute('data-needs-login') === null
    }, account.id), 15_000)
    check((await poolCards(record)).find((one) => one.id === account.id)?.needsLogin === false, '后端那边这一条登着')
    await page.evaluate((id) => document.querySelector(`[data-testid="oauth-account-${id}"] button[aria-haspopup="menu"]`)?.click(), account.id)
    await waitFor('账号的 ⋯ 菜单开了', () => menuOpen(page), 5_000, 20)
    await clickTestId(page, `oauth-account-remove-${account.id}`)
    await confirmRemoval(page)
    await waitFor('删除这个账号:那一行没了', async () => !(await hasTestId(page, `oauth-account-${account.id}`)), 10_000)
    check(!(await poolCards(record)).some((one) => one.id === account.id), '后端列表里这一条也没了')

    process.stdout.write('\n[8/10] ③ 思考档:fake-counted 选「高」;④ 档位:Kimi 切到编程套餐\n')
    await selectFamily(page, 'fake')
    const trigger = '[data-testid="service-model-fake-fake-counted"] [role="combobox"]'
    await waitFor('fake-counted 那一行的思考档', () => page.evaluate((selector) => Boolean(document.querySelector(selector)), trigger), 10_000)
    await page.evaluate((selector) => document.querySelector(selector)?.click(), trigger)
    await waitFor('思考档的下拉开了', () => page.evaluate(() => document.querySelectorAll('[role="option"]').length > 0), 5_000, 20)
    const picked = await page.evaluate((labels) => {
      const option = [...document.querySelectorAll('[role="option"]')].find((el) => labels.includes((el.textContent ?? '').trim()))
      if (!(option instanceof HTMLElement)) return false
      option.click()
      return true
    }, msg('modelServices.thinkingAt').map((template, at) => template.replace('{level}', msg('composer.thinkHigh')[at])))
    check(picked, '点了「高」')
    const configured = await waitFor('models.list 里 fake-counted 配成了 high', async () => {
      const list = await nextCall(record, 'models', 'list', {})
      const card = list.models.find((model) => model.providerId === 'fake' && model.id === 'fake-counted')
      return card?.thinking.configured === 'high' ? card.thinking.configured : undefined
    }, 10_000)
    check(configured === 'high', '思考档改了生效(按工作区、按型号记)')
    await selectFamily(page, 'kimi')
    await waitFor('Kimi 那一家的档位卡', () => hasTestId(page, 'service-tier-kimi'), 10_000)
    await page.evaluate(() => document.querySelector('[data-testid="service-tier-kimi"] [role="combobox"]')?.click())
    await waitFor('档位的下拉开了', () => page.evaluate(() => document.querySelectorAll('[role="option"]').length > 0), 5_000, 20)
    const clickedTier = await page.evaluate(() => {
      const option = [...document.querySelectorAll('[role="option"]')].find((el) => (el.textContent ?? '').includes('编程套餐'))
      if (!(option instanceof HTMLElement)) return false
      option.click()
      return true
    })
    check(clickedTier, '点了「Kimi Code 编程套餐」')
    const tier = await waitFor('设置里 kimi.endpoint = coding', async () => {
      const section = await nextCall(record, 'settings', 'get', { id: 'kimi' })
      return section.value.endpoint === 'coding' ? section.value.endpoint : undefined
    }, 10_000)
    check(tier === 'coding', '档位写进了那一节设置')
    await waitFor('型号表换成编程套餐那几只(k3)', () => hasTestId(page, 'service-model-kimi-k3'), 15_000)
    check(true, '型号表跟着档位换了(k3 出现)')
    await shot(page, '06-kimi-tier')

    process.stdout.write('\n[9/10] ⑤ 模型选择器:OpenAI 一个组头;挑 fake-counted → 新会话就是它\n')
    await clickTestId(page, 'entry-settings')
    await waitFor('设置收起(让出聊天区)', async () => !(await hasTestId(page, 'settings-panel')), 10_000)
    await ensureOverview(page, `session-row-${chatId}`)
    await clickTestId(page, `session-row-${chatId}`)
    await waitFor('那一条的输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))), 15_000, 20)
    const openaiKey = await nextCall(record, 'credentials', 'add', { providerId: 'openai', secret: 'sk-gate-openai-0001' })
    await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="composer-model-pill"]')?.click())
    await waitFor('模型选择器开了', () => hasTestId(page, 'model-picker-menu'), 15_000, 20)
    await clickTestId(page, 'model-more-providers')
    await waitFor('加了钥匙的 OpenAI 进了选择器', () => hasTestId(page, 'provider-option-openai'), 15_000, 20)
    const names = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="provider-option-"]')].map((el) => el.textContent ?? ''))
    check(names.filter((name) => name.includes('OpenAI')).length === 1, '选择器里 OpenAI 只有一行', names.join(','))
    check(!(await hasTestId(page, 'provider-option-chatgpt')), '没登录的 ChatGPT 订阅不进选择器')
    await shot(page, '07-picker-openai')
    await nextCall(record, 'credentials', 'remove', { id: openaiKey.id })
    await clickTestId(page, 'provider-option-fake')
    await waitFor('选择器列出假服务商的模型', () => hasTestId(page, 'model-row-fake-counted'), 5_000, 20)
    await clickTestId(page, 'model-row-fake-counted')
    await waitFor('这条会话换成了 fake-counted', async () => (await nextCall(record, 'task', 'describe', { id: chatId })).settings.modelId === 'fake-counted', 15_000)
    const sessionsBefore = (await nextCall(record, 'session', 'list', {})).items.map((card) => card.id)
    await ensureOverview(page, 'expose-new-session')
    await clickTestId(page, 'expose-new-session')
    await waitFor('聊天区进了新会话(空的)', async () => (await readPaneMessages(page)).length === 0, 10_000)
    await waitFor('输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))), 15_000, 20)
    await typeIntoComposer(page, '用挑过的那一型说一句')
    await clickComposerSend(page)
    const createdId = await waitFor('首次发送之后新后端多出一条会话', async () => {
      const fresh = (await nextCall(record, 'session', 'list', {})).items.filter((card) => !sessionsBefore.includes(card.id))
      return fresh.length === 1 ? fresh[0].id : undefined
    }, 15_000)
    const { settings: createdSettings } = await nextCall(record, 'task', 'describe', { id: createdId })
    check(createdSettings.providerId === 'fake' && createdSettings.modelId === 'fake-counted', `新会话就是挑过的那一型:${createdSettings.providerId}/${createdSettings.modelId}`)
    const createdRecords = (await nextCall(record, 'session', 'ledger', { sessionId: createdId })).records
    const createdRecord = createdRecords[createdRecords.findIndex((one) => one.type === 'session/created') + 1]
    check(createdRecord?.type === 'session/configured' && createdRecord.data.set?.model?.providerId === 'fake' && createdRecord.data.set.model.modelId === 'fake-counted', '建会话那一刻就带上了(紧跟着 session/created 的 session/configured 记着 fake/fake-counted)', JSON.stringify(createdRecord?.data ?? null))

    process.stdout.write('\n[10/10] ⑥「通用」页导出 → 删掉那把钥匙 → 导入 → 回来\n')
    await openSettingsPage(page, 'general')
    await clickTestId(page, 'credentials-export')
    await waitFor('导出对话框开了', () => hasTestId(page, 'credentials-passphrase'), 5_000, 20)
    check(await page.evaluate((texts) => texts.some((text) => (document.querySelector('[data-testid="credentials-export-note"]')?.textContent ?? '').includes(text)), msg('credentials.exportOmitsLogins')), '导出对话框里说了「订阅登录不在里面,换电脑后要重新登录」')
    await typeInto(page, '[data-testid="credentials-passphrase"]', 'gate passphrase')
    await delay(400)
    await shot(page, '08-export-dialog')
    await clickTestId(page, 'credentials-confirm')
    // 文件先出现、后写完:等到它非空且整份能解析成 JSON 再读,否则会读到半截(10-26 两次偶发红在下一句)。
    const exported = await waitFor('导出文件落进门的临时目录并写完', () => {
      const files = readdirSync(downloads).filter((name) => name.endsWith('.json'))
      if (files.length !== 1) return undefined
      const file = path.join(downloads, files[0])
      try {
        JSON.parse(readFileSync(file, 'utf8'))
        return file
      } catch {
        return undefined
      }
    }, 15_000)
    check(readFileSync(exported, 'utf8').length > 0 && !readFileSync(exported, 'utf8').includes('sk-gate-seeded'), '导出的是封好的密文(原文不在里面)')
    await nextCall(record, 'credentials', 'remove', { id: seededKey.id })
    check(!(await poolCards(record)).some((card) => card.id === seededKey.id), '经后端删掉那把钥匙')
    await page.setInputFiles('[data-testid="credentials-import-file"]', exported)
    await waitFor('导入对话框开了', () => hasTestId(page, 'credentials-passphrase'), 5_000, 20)
    await typeInto(page, '[data-testid="credentials-passphrase"]', 'gate passphrase')
    await clickTestId(page, 'credentials-confirm')
    const restored = await waitFor('导入之后那把钥匙回来了', async () => (await poolCards(record)).find((card) => card.id === seededKey.id), 15_000)
    check(restored.last4 === seededKey.last4 && restored.providerId === 'deepseek', `同一个 id、同一个尾号(${restored.last4})`)

    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-models] ok —— ${results.length} 条断言:锁定横幅与重试、OpenAI 一家两种接法、钥匙的加 / 停用 / 删、订阅登录(回调与贴地址两条路、退出登录与删除分开)、思考档、档位、新会话用挑过的型号、导出导入,全走新后端\n`)
  } finally {
    await run.closeAll()
    await issuer.close()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-models] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
