#!/usr/bin/env node
/**
 * `gate:next-model-lists` —— 设置 ·「模型服务」那三件补齐的离屏真机门:型号表从厂商那边现拉(扩展 model-list)、服务地址能改
 * (扩展 provider-options)、自定义端点只填名字 / 地址 / 钥匙(扩展 openai-compatible)、按工作区启用停用(provider-options)。
 * 开关 `ONETHING_BACKEND_NEXT=1`,桌面自己拉起新后端;门在 127.0.0.1 上起一台**假的厂商**,两组路径:
 * `/relay/v1/{models,chat/completions}`(当 DeepSeek 的中转站)与 `/custom/v1/{models,chat/completions}`(当自定义端点)。
 *
 *  ① 服务地址:DeepSeek 那一家「服务地址」填假厂商的 /relay/v1 → 存上(后端 providerOptions.list 也是它);
 *  ② 型号表来自厂商:再加一把钥匙 → 假厂商收到一次 GET /relay/v1/models(带这把钥匙)→ 型号表里出现资料表没有的
 *     deepseek-v9-gate,卡头那一句说「从 DeepSeek 拉的」;厂商加一型 → 点「刷新」→ deepseek-v10-gate 出现;
 *  ③ 新模型能选、能对话:deepseek-v10-gate「设为默认」、去掉 deepseek-v9-gate 的勾 → 行不挪位;新会话就是默认那一型 → 发一句 → 假厂商收到 POST /relay/v1/chat/completions
 *     (model 是它、钥匙是那一把)→ 回答上屏;请求打到填的地址,从没去过官方地址;
 *     模型抽屉里 DeepSeek 只有勾上的两型,没钥匙的那些家不出现;
 *  ④ 自定义端点:左栏「＋ 自定义端点」→ 名字 / 地址 / 钥匙三格 → 左栏多一行、型号从 /custom/v1/models 自己拉回来(嵌入那一型
 *     滤掉);
 *  ⑤ 按工作区停用:另建一个工作区 work;在当前工作区(default)关掉 DeepSeek 头上那只「启用」(读屏名「在这个工作区启用 DeepSeek」)→ default 的模型列表与模型
 *     抽屉里都没有 DeepSeek,work 的照旧有;再打开 → 回来;
 *  ⑥ 本机 Ollama(地址指到假厂商):装的模型换了,打开它的设置页、打开模型选择器时各自重读到新的;云端那几家一次都不重拉;
 *  全程页面零报错;假厂商只收到这几样请求。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(`--build-dir=`)、屏外档、临时 `--user-data-dir`、新旧 store 全是临时目录、
 * `file` 档钥匙、假服务商;**不连任何真外网**:门的环境里摘掉一切 `ONETHING_NEXT_*_KEY` 与 `ONETHING_NEXT_DEEPSEEK_BASE`
 * (没钥匙的服务商不拉列表),DeepSeek 先填地址再给钥匙;输入走 `page.evaluate`(不动真光标);`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-model-lists [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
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
  listProviderFamily,
  openEndpointDialog,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-model-lists'))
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

async function shot(page, name) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
}

/* ── 假厂商:两组路径,记下每一发 ─────────────────────────────────────────── */

function startFakeVendor() {
  const seen = []
  const models = { ollama: ['gate-old:1b'], relay: ['deepseek-flash', 'deepseek-v9-gate'], custom: ['gate-local-1', 'bge-m3', ...Array.from({ length: 24 }, (_one, index) => `gate-bulk-${index + 1}`)] }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += String(chunk) })
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const body = raw ? (() => { try { return JSON.parse(raw) } catch { return null } })() : null
      seen.push({ method: req.method, path: url.pathname, authorization: req.headers.authorization ?? null, model: body?.model ?? null })
      if (url.pathname === '/api/tags' || url.pathname === '/api/show') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(url.pathname === '/api/tags' ? { models: models.ollama.map((name) => ({ name })) } : { capabilities: ['completion'], model_info: { 'general.architecture': 'gate', 'gate.context_length': 32_768 } }))
        return
      }
      const group = url.pathname.startsWith('/relay/v1/') ? 'relay' : url.pathname.startsWith('/custom/v1/') ? 'custom' : null
      if (group && req.method === 'GET' && url.pathname.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: models[group].map((id) => ({ id, object: 'model', owned_by: 'gate' })) }))
        return
      }
      if (group && req.method === 'POST' && url.pathname.endsWith('/chat/completions')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: `中转站答:${body?.model ?? ''}` } }] })}\n\ndata: [DONE]\n\n`)
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    origin: `http://127.0.0.1:${server.address().port}`,
    seen,
    models,
    close: () => new Promise((done) => server.close(() => done())),
  })))
}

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

async function commitInput(page, selector) {
  await page.evaluate((target) => document.querySelector(target)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })), selector)
}

async function clickAria(page, labels) {
  const ok = await page.evaluate((names) => {
    const target = [...document.querySelectorAll('[aria-label]')].find((el) => names.includes(el.getAttribute('aria-label') ?? '') && !el.disabled)
    if (!(target instanceof HTMLElement)) return false
    target.click()
    return true
  }, labels)
  if (!ok) throw new Error(`点不到「${labels.join(' / ')}」`)
}

const railRows = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid^="provider-row-"]')].map((el) => el.getAttribute('data-testid').slice('provider-row-'.length)))

async function selectFamily(page, id) {
  await listProviderFamily(page, id)
  await clickTestId(page, `provider-row-${id}`)
  await waitFor(`详情换成 ${id}`, () => page.evaluate((want) => {
    const row = document.querySelector(`[data-testid="provider-row-${want}"]`)
    return row?.getAttribute('aria-current') === 'true' || row?.getAttribute('aria-selected') === 'true'
  }, id), 10_000, 20)
}

async function openSettingsPage(page, id) {
  if (!(await hasTestId(page, 'settings-panel'))) {
    await waitFor('Dock 上的「设置」瓦就位', () => hasTestId(page, 'entry-settings'), 20_000)
    await clickTestId(page, 'entry-settings')
    await waitFor('设置开了', () => hasTestId(page, 'settings-panel'), 10_000)
  }
  await clickTestId(page, `settings-nav-${id}`)
  await waitFor(`设置停在 ${id} 那一页`, () => hasTestId(page, `settings-page-${id}`), 10_000)
}

async function closeSettings(page) {
  if (!(await hasTestId(page, 'settings-panel'))) return
  await clickTestId(page, 'entry-settings')
  await waitFor('设置收起', async () => !(await hasTestId(page, 'settings-panel')), 10_000)
}

/**
 * 读某一块里那枚「?」(`ui/HelpTip`)的说明:在它身上派一次 mouseover(React 的 onMouseEnter 由它合成;不动真光标),
 * 等 `role="tooltip"` 浮出、读字,再派 mouseout 收起。
 */
async function readHelpTip(page, scope) {
  const labels = msg('common.help')
  await waitFor(`${scope} 里有「?」`, () => page.evaluate(({ sel, names }) => {
    const tip = [...document.querySelectorAll(`${sel} button[aria-label]`)].find((el) => names.includes(el.getAttribute('aria-label')))
    if (!(tip instanceof HTMLElement)) return false
    tip.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    return true
  }, { sel: scope, names: labels }), 10_000, 20)
  const text = await waitFor('「?」的说明浮出来', () => page.evaluate(() => document.querySelector('[role="tooltip"]')?.textContent || undefined), 5_000, 20)
  await page.evaluate(({ sel, names }) => {
    const tip = [...document.querySelectorAll(`${sel} button[aria-label]`)].find((el) => names.includes(el.getAttribute('aria-label')))
    tip?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
  }, { sel: scope, names: labels })
  return text
}

const modelRows = (page, providerId) => page.evaluate((id) => [...document.querySelectorAll(`[data-testid^="service-model-${id}-"]`)].map((el) => el.getAttribute('data-testid').slice(`service-model-${id}-`.length)), providerId)

const testIdsAfter = (page, prefix) => page.evaluate((head) => [...document.querySelectorAll(`[data-testid^="${head}"]`)].map((el) => el.getAttribute('data-testid').slice(head.length)), prefix)
const pickerModels = (page) => testIdsAfter(page, 'model-row-')

async function openPicker(page) {
  await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="composer-model-pill"]')?.click())
  await waitFor('模型选择器开了', () => hasTestId(page, 'model-picker-menu'), 15_000, 20)
}

async function pickerProviders(page) {
  await clickTestId(page, 'model-more-providers')
  await waitFor('「更多服务商」展开了', () => hasTestId(page, 'providers-pop'), 5_000, 20)
  return testIdsAfter(page, 'provider-option-')
}

async function main() {
  const run = createGateRun()
  const vendor = await startFakeVendor()
  try {
    process.stdout.write('\n[1/7] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n  假厂商:${vendor.origin}\n`)

    const nextStore = await run.tempDir('next-model-lists-gate-next-store-')
    const shellStore = await run.tempDir('next-model-lists-gate-shell-store-')
    const userDataDir = await run.tempDir('next-model-lists-gate-udd-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })
    for (const key of Object.keys(env)) if (/^ONETHING_NEXT_[A-Z_]*_KEY$/.test(key) || key === 'ONETHING_NEXT_DEEPSEEK_BASE') delete env[key]
    env.ONETHING_NEXT_MODEL_LISTS = ''
    check(!Object.keys(env).some((key) => /^ONETHING_NEXT_[A-Z_]*_KEY$/.test(key)), '门的环境里没有任何真钥匙(没钥匙的服务商不去拉列表,不出真外网)')

    process.stdout.write('\n[2/7] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())?.setSize(1440, 900))
    const contracts = (await nextCall(record, 'backend', 'status', {})).contracts
    check(['modelList', 'providerOptions', 'openaiCompatible'].every((id) => contracts.includes(id)), '后端挂着 modelList / providerOptions / openaiCompatible 三份契约', contracts.join(','))

    process.stdout.write('\n[3/7] ① DeepSeek 填服务地址(假厂商的 /relay/v1;界面先切到中文,截图给人看)\n')
    await openSettingsPage(page, 'general')
    await page.evaluate((labels) => [...document.querySelectorAll('[role="radio"]')].find((el) => labels.includes((el.textContent ?? '').trim()))?.click(), msg('settings.localeZh'))
    await waitFor('界面换成中文', () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="settings-nav-"]')].some((el) => (el.textContent ?? '').includes('通用'))), 5_000, 20)
    await openSettingsPage(page, 'models')
    await waitFor('模型服务的新面画出来', () => page.evaluate(() => document.querySelector('[data-testid="providers-panel"]')?.getAttribute('data-backend-shape') === 'services' && document.querySelectorAll('[data-testid^="provider-row-"]').length > 0), 20_000)
    await selectFamily(page, 'deepseek')
    await waitFor('「服务地址」那一格', () => hasTestId(page, 'service-address-deepseek'), 10_000)
    const relay = `${vendor.origin}/relay/v1`
    await typeInto(page, '[data-testid="service-address-deepseek"] input', `${relay}/`)
    await commitInput(page, '[data-testid="service-address-deepseek"] input')
    const saved = await waitFor('后端记下了这个地址', async () => {
      const row = (await nextCall(record, 'providerOptions', 'list', {})).providers.find((one) => one.providerId === 'deepseek')
      return row?.baseUrl?.value === relay ? row : undefined
    }, 10_000)
    check(saved.baseUrl.fallback === 'https://api.deepseek.com', `存上了:${saved.baseUrl.value}(官方地址 ${saved.baseUrl.fallback} 作占位)`)
    check(vendor.seen.length === 0, '没有钥匙之前一发都没去拉')

    process.stdout.write('\n[4/7] ② 加钥匙 → 型号表从 /relay/v1/models 拉回来;厂商加一型 → 点「刷新」\n')
    await clickTestId(page, 'service-key-add')
    await waitFor('添加密钥的对话框开了', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="service-key-form"] input[type="password"]'))), 5_000, 20)
    await typeInto(page, '[data-testid="service-key-form"] input[type="password"]', 'sk-gate-relay-0001')
    await clickTestId(page, 'service-key-save')
    await waitFor('型号表里出现资料表没有的 deepseek-v9-gate', async () => (await modelRows(page, 'deepseek')).includes('deepseek-v9-gate'), 20_000)
    const listed = vendor.seen.filter((one) => one.path === '/relay/v1/models')
    check(listed.length >= 1 && listed.every((one) => one.authorization === 'Bearer sk-gate-relay-0001'), `列表来自假厂商:GET /relay/v1/models ${listed.length} 次,带的是刚加的那把钥匙`)
    const fromVendor = msg('modelServices.listFromVendor').map((template) => template.split('{name}')[0])
    const cardText = await page.evaluate(() => document.querySelector('[data-testid="service-models-deepseek"]')?.textContent ?? '')
    check(!fromVendor.some((head) => cardText.includes(head)), '「从 DeepSeek 获取」那一句不摆在卡上(10-26 文案规矩:收进「?」)', cardText.slice(0, 120))
    const tip = await readHelpTip(page, '[data-testid="service-models-deepseek"]')
    check(fromVendor.some((head) => tip.includes(head)) && tip.includes('DeepSeek'), '卡标题旁的「?」里说模型是从 DeepSeek 获取的', tip.slice(0, 120))
    const status = (await nextCall(record, 'modelList', 'status', {})).providers.find((one) => one.providerId === 'deepseek')
    check(status?.source === 'vendor' && status.problem === null, `后端 modelList.status:source ${status?.source}`)
    await shot(page, '01-deepseek-relay-listed')
    vendor.models.relay = ['deepseek-flash', 'deepseek-v9-gate', 'deepseek-v10-gate']
    const before = vendor.seen.filter((one) => one.path === '/relay/v1/models').length
    await clickTestId(page, 'service-models-refresh-deepseek')
    await waitFor('点了刷新:deepseek-v10-gate 出现', async () => (await modelRows(page, 'deepseek')).includes('deepseek-v10-gate'), 15_000)
    check(vendor.seen.filter((one) => one.path === '/relay/v1/models').length === before + 1, '「刷新」又拉了一次')
    const v10 = (await nextCall(record, 'models', 'list', { providerId: 'deepseek' })).models.find((one) => one.id === 'deepseek-v10-gate')
    check(v10?.estimated.length === 3 && v10.contextWindow === 128_000, `资料表没有的型号用稳妥缺省(estimated ${v10?.estimated.join(',')})`)
    await shot(page, '02-deepseek-refreshed')

    process.stdout.write('\n[5/7] ③ 新模型能选、能对话:deepseek-v10-gate 设为默认 → 发一句 → 请求打到中转站\n')
    const rowsBefore = await modelRows(page, 'deepseek')
    const rowHeights = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="service-model-deepseek-"]')].map((el) => Math.round(el.getBoundingClientRect().height)))
    const heightsBefore = await rowHeights()
    await clickTestId(page, 'service-model-more-deepseek-v10-gate')
    await waitFor('⋯ 菜单里有「设为默认」', () => hasTestId(page, 'service-model-set-default-deepseek-v10-gate'), 5_000, 20)
    await clickTestId(page, 'service-model-set-default-deepseek-v10-gate')
    await clickAria(page, msg('modelServices.showModelFor').map((template) => template.replace('{model}', 'deepseek-v9-gate')))
    const option = await waitFor('后端记下勾选与默认', async () => {
      const row = (await nextCall(record, 'providerOptions', 'list', {})).providers.find((one) => one.providerId === 'deepseek')
      return row?.defaultModel === 'deepseek-v10-gate' && !row.models.includes('deepseek-v9-gate') ? row : undefined
    }, 10_000)
    check(option.models.length === 2, `勾上的是 ${option.models.join('、')},默认 ${option.defaultModel}`)
    check(JSON.stringify(await modelRows(page, 'deepseek')) === JSON.stringify(rowsBefore), '去勾之后行没挪位', rowsBefore.join(','))
    const heights = await rowHeights()
    check(JSON.stringify(heights) === JSON.stringify(heightsBefore), '去勾、换默认都不改行高(不把下面的行顶开)', `${heightsBefore.join(',')} → ${heights.join(',')}`)
    await page.evaluate(() => document.querySelector('[data-testid="service-models-deepseek"]')?.scrollIntoView({ block: 'start' }))
    await shot(page, '02b-checked-and-default')
    await closeSettings(page)
    const sessionsBefore = (await nextCall(record, 'session', 'list', {})).items.map((card) => card.id)
    await ensureOverview(page, 'expose-new-session')
    await clickTestId(page, 'expose-new-session')
    await waitFor('输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))), 15_000, 20)
    await typeIntoComposer(page, '经中转站问一句')
    await clickComposerSend(page)
    const createdId = await waitFor('首次发送之后新后端多出一条会话', async () => {
      const fresh = (await nextCall(record, 'session', 'list', {})).items.filter((card) => !sessionsBefore.includes(card.id))
      return fresh.length === 1 ? fresh[0].id : undefined
    }, 15_000)
    const { settings } = await nextCall(record, 'task', 'describe', { id: createdId })
    check(settings.providerId === 'deepseek' && settings.modelId === 'deepseek-v10-gate', `新会话就是它:${settings.providerId}/${settings.modelId}`)
    await waitFor('回答上屏', async () => (await readPaneMessages(page)).some((one) => one.role === 'assistant' && one.text.includes('中转站答:deepseek-v10-gate')), 20_000)
    // 自动标题那只扩展也会用这一型再问一次(起标题),所以这里数的是「至少一次、每一次都对」。
    const chats = vendor.seen.filter((one) => one.path === '/relay/v1/chat/completions')
    check(chats.length >= 1 && chats.every((one) => one.model === 'deepseek-v10-gate' && one.authorization === 'Bearer sk-gate-relay-0001'), `假厂商收到 POST /relay/v1/chat/completions ${chats.length} 次,model 都是新型号、钥匙都是那一把`)
    await shot(page, '03-chat-through-relay')
    await openPicker(page)
    const picker = { deepseek: await pickerModels(page), groups: await pickerProviders(page) }
    check(JSON.stringify(picker.deepseek.slice().sort()) === JSON.stringify(['deepseek-flash', 'deepseek-v10-gate']), '选择器里 DeepSeek 只有勾上的两型', picker.deepseek.join(','))
    check(picker.groups.slice().sort().join(',') === 'deepseek,fake', '没钥匙的那些家不出现', picker.groups.join(','))
    await shot(page, '03b-picker-checked-only')
    await page.keyboard.press('Escape')

    process.stdout.write('\n[6/7] ④ 自定义端点:名字、地址、钥匙三格 → 型号自己拉回来\n')
    await openSettingsPage(page, 'models')
    const railBefore = await railRows(page)
    await openEndpointDialog(page)
    await waitFor('自定义端点对话框开了', () => hasTestId(page, 'custom-provider-name'), 5_000, 20)
    check(!(await hasTestId(page, 'custom-provider-advanced')) && !(await hasTestId(page, 'custom-provider-probe')), '对话框只有名字、地址、钥匙三格(没有接口类型 / 自动识别 / 高级)')
    await typeInto(page, '[data-testid="custom-provider-name"]', '门的本机端点')
    await typeInto(page, '[data-testid="custom-provider-base-url"]', `${vendor.origin}/custom/v1`)
    await typeInto(page, '[data-testid="custom-provider-key"]', 'sk-gate-custom-0002')
    await shot(page, '04-endpoint-dialog')
    await clickTestId(page, 'custom-provider-submit')
    const endpointId = await waitFor('左栏多一行自定义端点', async () => (await railRows(page)).find((id) => !railBefore.includes(id) && id.startsWith('custom-')), 15_000)
    await waitFor('它的型号从 /custom/v1/models 拉回来', async () => (await modelRows(page, endpointId)).includes('gate-local-1'), 20_000)
    check(!(await modelRows(page, endpointId)).includes('bge-m3'), '嵌入那一型(bge-m3)滤掉了')
    check(vendor.seen.some((one) => one.path === '/custom/v1/models' && one.authorization === 'Bearer sk-gate-custom-0002'), '假厂商收到 GET /custom/v1/models,带端点那把钥匙')
    const endpoints = (await nextCall(record, 'openaiCompatible', 'endpoints', {})).endpoints
    check(endpoints.some((one) => one.id === endpointId && one.name === '门的本机端点' && one.baseUrl === `${vendor.origin}/custom/v1`), `后端里有这条端点(${endpointId})`)
    await typeInto(page, `[data-testid="service-models-search-${endpointId}"]`, 'bulk-24')
    await waitFor('搜索只留下那一型', async () => (await modelRows(page, endpointId)).join(',') === 'gate-bulk-24', 5_000, 20)
    await page.evaluate((id) => document.querySelector(`[data-testid="service-models-${id}"]`)?.scrollIntoView({ block: 'start' }), endpointId)
    await shot(page, '05b-model-search')
    await typeInto(page, `[data-testid="service-models-search-${endpointId}"]`, '')
    await shot(page, '05-custom-endpoint')

    const railNow = await railRows(page)
    check(!railNow.includes('kimi') && !railNow.includes('ollama') && railNow.includes('deepseek'), '左栏只列添加过的:没有 Kimi、Ollama', railNow.join(','))
    await clickTestId(page, 'provider-add-custom')
    await waitFor('「添加」里列出没配置的', () => hasTestId(page, 'add-provider-row-kimi'), 10_000, 20)
    check(!(await hasTestId(page, 'add-provider-row-deepseek')), '「添加」里不重复列已经配好的 DeepSeek')
    await delay(400)
    await shot(page, '09-add-provider')
    await typeInto(page, '[data-testid="add-provider-search"]', 'ollama')
    await waitFor('搜索只留下 Ollama', async () => !(await hasTestId(page, 'add-provider-row-kimi')) && await hasTestId(page, 'add-provider-row-ollama'), 5_000, 20)
    await typeInto(page, '[data-testid="add-provider-search"]', '')
    await waitFor('清空搜索', () => hasTestId(page, 'add-provider-row-kimi'), 5_000, 20)
    check((await nextCall(record, 'providerOptions', 'list', {})).providers.find((one) => one.providerId === 'kimi')?.enabled === false, '没配置的 Kimi 缺省关着')
    await clickTestId(page, 'add-provider-row-kimi')
    await waitFor('挑中的 Kimi 进左栏、选中', () => page.evaluate(() => document.querySelector('[data-testid="provider-row-kimi"]')?.getAttribute('aria-current') === 'true'), 10_000, 20)
    await waitFor('Kimi 打开了', async () => (await nextCall(record, 'providerOptions', 'list', {})).providers.find((one) => one.providerId === 'kimi')?.enabled === true, 10_000)
    check(await page.evaluate(() => {
      const add = document.querySelector('[data-testid="service-key-add"]')
      const panel = document.querySelector('[data-testid="providers-panel"]')?.getBoundingClientRect()
      const box = add?.getBoundingClientRect()
      return Boolean(box && panel && box.top >= panel.top && box.bottom <= panel.bottom)
    }), '「添加密钥」一进来就看得见')
    await shot(page, '10-added-kimi')
    await clickTestId(page, 'provider-add-custom')
    await waitFor('「添加」里有 OpenCode', () => hasTestId(page, 'add-provider-row-opencode'), 10_000, 20)
    await clickTestId(page, 'add-provider-row-opencode')
    await waitFor('OpenCode 的型号画出来', async () => (await modelRows(page, 'opencode')).length > 0, 10_000)
    const opencodeTip = await readHelpTip(page, '[data-testid="service-models-opencode"]')
    check(msg('modelServices.opencodeFreeNote').some((text) => opencodeTip.includes(text)), 'OpenCode 的「?」里写明免费模型为什么不列', opencodeTip.slice(0, 160))
    await shot(page, '11-opencode-note')
    await closeSettings(page)
    await openSettingsPage(page, 'models')
    await waitFor('重开之后左栏画出来', () => hasTestId(page, 'provider-row-deepseek'), 10_000)
    check(await hasTestId(page, 'provider-row-kimi'), '没填钥匙就走:下次打开 Kimi 还在左栏')
    const kimiRow = async () => (await nextCall(record, 'providerOptions', 'list', {})).providers.find((one) => one.providerId === 'kimi')
    await selectFamily(page, 'kimi')
    await clickAria(page, msg('modelServices.enableInSpaceFor').map((template) => template.replace('{name}', 'Kimi')))
    await waitFor('Kimi 关掉了', async () => (await kimiRow())?.enabled === false, 10_000)
    await closeSettings(page)
    await openSettingsPage(page, 'models')
    await waitFor('重开之后左栏画出来', () => hasTestId(page, 'provider-row-deepseek'), 10_000)
    check(await hasTestId(page, 'provider-row-kimi'), '没填钥匙又关掉:下次打开 Kimi 还在左栏')
    const kept = await nextCall(record, 'credentials', 'add', { providerId: 'kimi', secret: 'sk-gate-kimi-0004' })
    await selectFamily(page, 'kimi')
    await shot(page, '12-kimi-off')
    await clickTestId(page, 'provider-more')
    await waitFor('⋯ 菜单里有「从列表移除」', () => hasTestId(page, 'provider-remove'), 5_000, 20)
    await clickTestId(page, 'provider-remove')
    await waitFor('移除之后 Kimi 不在左栏', async () => !(await hasTestId(page, 'provider-row-kimi')), 10_000, 20)
    await waitFor('后端记下移除', async () => (await kimiRow())?.listed === false, 10_000)
    check((await nextCall(record, 'credentials', 'list', {})).some((one) => one.id === kept.id), '移除 Kimi 之后它的钥匙还在')
    await closeSettings(page)
    await openSettingsPage(page, 'models')
    await waitFor('重开之后左栏画出来', () => hasTestId(page, 'provider-row-deepseek'), 10_000)
    check(!(await hasTestId(page, 'provider-row-kimi')), '移除了的下次打开也不在左栏')
    await clickTestId(page, 'provider-add-custom')
    await waitFor('「添加」里的 Kimi 标着已有密钥', () => hasTestId(page, 'add-provider-key-kimi'), 10_000, 20)
    check(await page.evaluate(() => document.querySelector('[data-testid^="add-provider-row-"]')?.getAttribute('data-testid')) === 'add-provider-row-kimi', '「添加」里有钥匙的排最前')
    await delay(400)
    await shot(page, '13-add-has-key')
    await page.keyboard.press('Escape')

    process.stdout.write('\n[7/7] ⑤ 按工作区停用:default 关掉 DeepSeek,work 照旧\n')
    await nextCall(record, 'spaces', 'create', { id: 'gate-work', name: '门的工作' })
    await nextCall(record, 'credentials', 'add', { spaceId: 'gate-work', providerId: 'deepseek', secret: 'sk-gate-work-0003' })
    await selectFamily(page, 'deepseek')
    const orderAtOpen = await railRows(page)
    const switchLabels = msg('modelServices.enableInSpaceFor').map((template) => template.replace('{name}', 'DeepSeek'))
    await clickAria(page, switchLabels)
    await waitFor('default 里 DeepSeek 停用了', async () => (await nextCall(record, 'providerOptions', 'list', {})).providers.find((one) => one.providerId === 'deepseek')?.enabled === false, 10_000)
    const defaultList = (await nextCall(record, 'models', 'list', {})).providers.map((one) => one.id)
    const workList = (await nextCall(record, 'models', 'list', { spaceId: 'gate-work' })).providers.map((one) => one.id)
    check(!defaultList.includes('deepseek') && workList.includes('deepseek'), 'default 的模型列表没有 DeepSeek,gate-work 的照旧有', `default: ${defaultList.join(',')} / work: ${workList.join(',')}`)
    const railText = await page.evaluate(() => document.querySelector('[data-testid="provider-row-deepseek"]')?.textContent ?? '')
    check(msg('extensions.off').some((text) => railText.includes(text)), '左栏那一行写「已关闭」', railText)
    check(JSON.stringify(await railRows(page)) === JSON.stringify(orderAtOpen), '关掉之后左栏顺序不动')
    await shot(page, '06-deepseek-disabled')
    await closeSettings(page)
    await ensureOverview(page, `session-row-${createdId}`)
    await clickTestId(page, `session-row-${createdId}`)
    await waitFor('那一条的输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-model-pill"]'))), 15_000, 20)
    await openPicker(page)
    check(!(await pickerProviders(page)).includes('deepseek'), '模型选择器里也没有 DeepSeek 那一家')
    await shot(page, '07-picker-without-deepseek')
    await page.keyboard.press('Escape')
    await openSettingsPage(page, 'models')
    await waitFor('左栏画出来', async () => (await railRows(page)).length === orderAtOpen.length, 10_000)
    const reopened = await railRows(page)
    const lastCloud = reopened.filter((id) => !id.startsWith('custom-')).at(-1)
    check(lastCloud === 'deepseek', '下次打开设置:停用的 DeepSeek 排到最后', reopened.join(','))
    await shot(page, '08-disabled-last')
    await selectFamily(page, 'deepseek')
    await clickAria(page, switchLabels)
    await waitFor('再打开:DeepSeek 回到 default 的列表', async () => (await nextCall(record, 'models', 'list', {})).providers.some((one) => one.id === 'deepseek'), 10_000)
    check(true, '再打开之后 DeepSeek 回来了')
    check(JSON.stringify(await railRows(page)) === JSON.stringify(reopened), '重新启用之后左栏顺序也不动')

    process.stdout.write('\n[+] ⑥ 本机 Ollama:装了、删了模型,打开设置页与模型选择器时自己跟上,云端那几家不重拉\n')
    await nextCall(record, 'providerOptions', 'setBaseUrl', { providerId: 'ollama', baseUrl: vendor.origin })
    await nextCall(record, 'providerOptions', 'setEnabled', { providerId: 'ollama', enabled: true })
    const ollamaModels = async () => (await nextCall(record, 'models', 'list', { providerId: 'ollama' })).models.map((one) => one.id).join(',')
    await waitFor('Ollama 的列表读回来', async () => (await ollamaModels()) === 'gate-old:1b', 10_000)
    const cloudReads = () => vendor.seen.filter((one) => one.path.endsWith('/v1/models')).length
    const cloudBefore = cloudReads()
    vendor.models.ollama = ['gate-second:2b']
    await delay(300)
    check((await ollamaModels()) === 'gate-old:1b', '没打开什么的时候不去读,列表还是旧的')
    await selectFamily(page, 'ollama')
    await waitFor('打开 Ollama 的设置页:换成现在装着的', async () => (await modelRows(page, 'ollama')).join(',') === 'gate-second:2b', 10_000, 20)
    await shot(page, '14-ollama-settings')
    vendor.models.ollama = ['gate-third:3b']
    await closeSettings(page)
    await openPicker(page)
    await waitFor('打开模型选择器:后端换成现在装着的', async () => (await ollamaModels()) === 'gate-third:3b', 10_000, 20)
    await pickerProviders(page)
    await clickTestId(page, 'provider-option-ollama')
    await waitFor('选择器里 Ollama 列的也是它', async () => (await pickerModels(page)).join(',') === 'gate-third:3b', 10_000, 20)
    await shot(page, '15-ollama-picker')
    await page.keyboard.press('Escape')
    check(cloudReads() === cloudBefore, '云端那几家一次都没重拉')

    const stray = vendor.seen.filter((one) => !['/relay/v1/models', '/relay/v1/chat/completions', '/custom/v1/models', '/api/tags', '/api/show'].includes(one.path))
    check(stray.length === 0, '假厂商只收到这几样请求', JSON.stringify(stray))
    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-model-lists] ok —— ${results.length} 条断言:服务地址存上并生效、型号表从假厂商现拉与刷新、资料表没有的新型号能选能对话、自定义端点三格加上且型号自己拉回来、按工作区停用(另一个工作区照旧)\n`)
  } finally {
    await run.closeAll()
    await vendor.close()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-model-lists] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
