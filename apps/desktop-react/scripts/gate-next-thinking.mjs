#!/usr/bin/env node
/**
 * `gate:next-thinking` —— 新后端档「模型的思考」整条路的离屏真机门:选档 → 发参数 → 聊天里显示。
 * 开关 `ONETHING_BACKEND_NEXT=1`,桌面自己拉起新后端;门在 127.0.0.1 上起一台**假的厂商**,三组路径:
 * `/ds/v1/{models,chat/completions}`(当 DeepSeek 的中转站)、`/custom/v1/{models,chat/completions}`(当自定义端点)、
 * `/models-dev/api.json`(当 models.dev,由 `ONETHING_NEXT_MODELS_DEV` 指过去)。聊天那一路先一个字一个字吐
 * `reasoning_content`(隔 150ms 一段),再吐正文(最后一条用户消息带「工具问」的那一发吐完思考改吐一次 `read` 工具调用);
 * 每一发的请求体都记下来。DeepSeek 那一组照真接口查:思考开着、带工具的请求里,有带工具调用的助手消息没带
 * `reasoning_content`,就答官方那句 400「The `reasoning_content` in the thinking mode must be passed back to the API.」。
 *
 *  ① 每个模型有对的思考档:DeepSeek 填服务地址、加钥匙 → 型号表从假厂商拉回来;
 *     · 资料表里的 deepseek-v4-pro:关 / 低 / 高 / 最大四档,缺省高;
 *     · 厂商接口没说、资料表也没有、models.dev 收了的 deepseek-v9-dev:档位、上下文、单价都是 models.dev 给的(关 / 低 / 高 / 最大);
 *     · 厂商接口没说、资料表与 models.dev 都没有的 deepseek-v8-rule:按 DeepSeek 自己声明的家族规则认出关 / 低 / 高 / 最大;
 *     · 型号表上两只新型号都有「思考」那一格;
 *  ② 选档与发参数:deepseek-v4-pro 的会话里点药丸 → 抽屉右栏的思考阶梯是关 / 低 / 高 / 最大 → 点「最大」→ 后端记成 max →
 *     发一句 → 假厂商收到 thinking { type: enabled } + reasoning_effort max;
 *  ③ 聊天里看得到思考:这一轮在想的时候,思考那一行在长(收起态、带 data-live);想完收起成一行、不再 live;点开看得到全文;
 *     在想的时候把档改成「低」→ 这一轮的请求体照旧是 max,下一句才是 low;
 *  ④ 重开:整页重载后再点开这条会话,两段思考都还在、点开有全文;
 *  ⑤ 线程里同样显示:一个项目里开一个线程(同一型),往线程里发一句 → 线程那一发也是 low(同一张表)→ 打开项目、抽屉翻到这个线程,
 *     线程的流里有思考那一行、点开有全文;
 *  ⑥ 思考 → 调工具 → 再请求:编程会话(同一型、YOLO)里发一句「工具问」→ 想完调 read → 工具结果回来后的那一发把这一轮的
 *     reasoning_content 带回去(假厂商一次 400 都没答)→ 这一轮收场 completed → 打开会话,思考上屏、没有错误卡;
 *  ⑦ 自定义端点能开思考:「＋ 自定义端点」对话框里「思考参数」选「千问式」→ 端点现拉回来的型号有开 / 关两档 → 型号表上选「开」→
 *     发一句 → 假厂商收到 enable_thinking true;
 *  全程页面零报错;假厂商只收到这几样请求;门的环境里没有任何真钥匙,models.dev 指的是本机假文件。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(`--build-dir=`)、屏外档、临时 `--user-data-dir`、新旧 store 全是临时目录、
 * `file` 档钥匙、假服务商;**不连任何真外网**;输入走 `page.evaluate`(不动真光标);`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-thinking [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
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
  typeIntoComposer,
  waitFor,
  listProviderFamily,
  openEndpointDialog,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-thinking'))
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

/* ── 假厂商:三组路径,记下每一发 ─────────────────────────────────────────── */

const REASONING = ['先把问题拆开,', '看看已知条件,', '再一步一步推,', '核对一遍边界,', '最后整理成答案。']
const REASONING_TEXT = REASONING.join('')
const PIECE_MS = 150
const TOOL_MARKER = '工具问'
const TOOL_FILE = 'gate-tool.txt'
const REASONING_NOT_PASSED_BACK = 'The `reasoning_content` in the thinking mode must be passed back to the API.'

const lastUserText = (body) => {
  const last = (body?.messages ?? []).filter((m) => m.role === 'user').at(-1)
  return typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '')
}
const toolCallMessages = (body) => (body?.messages ?? []).filter((m) => m.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0)

const MODELS_DEV = {
  deepseek: {
    id: 'deepseek',
    models: {
      'deepseek-v9-dev': {
        id: 'deepseek-v9-dev', reasoning: true,
        reasoning_options: [{ type: 'toggle' }, { type: 'effort', values: ['low', 'high', 'max'] }],
        limit: { context: 777_000, output: 99_000 }, cost: { input: 0.33, output: 1.1 },
        modalities: { input: ['text'], output: ['text'] },
      },
    },
  },
  'not-ours': { id: 'not-ours', models: { x: { id: 'x', reasoning: false } } },
}

function startFakeVendor() {
  const seen = []
  const rejected = []
  let toolCalls = 0
  const models = { ds: ['deepseek-v4-pro', 'deepseek-v9-dev', 'deepseek-v8-rule'], custom: ['gate-hybrid-1'] }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += String(chunk) })
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const body = raw ? (() => { try { return JSON.parse(raw) } catch { return null } })() : null
      seen.push({ method: req.method, path: url.pathname, authorization: req.headers.authorization ?? null, body })
      if (req.method === 'GET' && url.pathname === '/models-dev/api.json') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(MODELS_DEV))
        return
      }
      const group = url.pathname.startsWith('/ds/v1/') ? 'ds' : url.pathname.startsWith('/custom/v1/') ? 'custom' : null
      if (group && req.method === 'GET' && url.pathname.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: models[group].map((id) => ({ id, object: 'model', owned_by: 'gate' })) }))
        return
      }
      if (group && req.method === 'POST' && url.pathname.endsWith('/chat/completions')) {
        const thinks = body?.thinking?.type !== 'disabled'
        const unpaired = toolCallMessages(body).some((m) => typeof m.reasoning_content !== 'string')
        if (group === 'ds' && thinks && (body?.tools?.length ?? 0) > 0 && unpaired) {
          rejected.push({ path: url.pathname, model: body?.model ?? null })
          res.writeHead(400, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: REASONING_NOT_PASSED_BACK, type: 'invalid_request_error', param: null, code: 'invalid_request_error' } }))
          return
        }
        const callsTool = group === 'ds' && body?.messages?.at(-1)?.role === 'user' && lastUserText(body).includes(TOOL_MARKER)
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const frame = (delta, finish = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
        let index = 0
        const next = () => {
          if (res.destroyed) return
          if (index < REASONING.length) {
            res.write(frame({ reasoning_content: REASONING[index] }))
            index += 1
            setTimeout(next, PIECE_MS)
            return
          }
          if (callsTool) {
            toolCalls += 1
            res.write(frame({ tool_calls: [{ index: 0, id: `call_gate_${toolCalls}`, type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: TOOL_FILE }) } }] }))
            res.write(frame({}, 'tool_calls'))
            res.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 40, completion_tokens_details: { reasoning_tokens: 30 } } })}\n\ndata: [DONE]\n\n`)
            return
          }
          res.write(frame({ content: `答:${body?.model ?? ''}` }))
          res.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 40, completion_tokens_details: { reasoning_tokens: 30 } } })}\n\ndata: [DONE]\n\n`)
        }
        next()
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    origin: `http://127.0.0.1:${server.address().port}`,
    seen,
    rejected,
    close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()) }),
  })))
}

/** 最后一条用户消息里带 `marker` 的那一发聊天请求。 */
function chatWith(vendor, marker) {
  return vendor.seen.filter((one) => one.method === 'POST' && one.path.endsWith('/chat/completions')).find((one) => {
    const users = (one.body?.messages ?? []).filter((m) => m.role === 'user')
    const last = users[users.length - 1]
    const text = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '')
    return text.includes(marker)
  })
}

const thinkingFieldsOf = (body) => ({ thinking: body?.thinking, reasoning_effort: body?.reasoning_effort, enable_thinking: body?.enable_thinking })

/* ── 页面里的几只手 ──────────────────────────────────────────────────────── */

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

/** 开着的下拉里点一项(按选项的字)。 */
async function pickOption(page, labels) {
  await waitFor('下拉开了', () => page.evaluate(() => document.querySelectorAll('[role="option"]').length > 0), 5_000, 20)
  const ok = await page.evaluate((names) => {
    const option = [...document.querySelectorAll('[role="option"]')].find((el) => names.includes((el.textContent ?? '').trim()))
    if (!(option instanceof HTMLElement)) return false
    option.click()
    return true
  }, labels)
  if (!ok) throw new Error(`下拉里点不到「${labels.join(' / ')}」`)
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

const modelRows = (page, providerId) => page.evaluate((id) => [...document.querySelectorAll(`[data-testid^="service-model-${id}-"]`)].map((el) => el.getAttribute('data-testid').slice(`service-model-${id}-`.length)), providerId)

const rowHasThinking = (page, providerId, modelId) => page.evaluate(({ p, m }) => Boolean(document.querySelector(`[data-testid="service-model-${p}-${m}"] [role="combobox"]`)), { p: providerId, m: modelId })

/** 打开这条会话(总览里点那一行),等输入框上屏。 */
async function openSession(page, sessionId) {
  await closeSettings(page)
  await ensureOverview(page, `session-row-${sessionId}`)
  await clickTestId(page, `session-row-${sessionId}`)
  await waitFor('那一条的输入框上屏', () => page.evaluate(() => Boolean(document.querySelector('[data-pane-on] [data-testid="composer-input"]'))), 15_000, 20)
}

/** 药丸 → 抽屉右栏的思考阶梯:答它画了哪几根(radio 的 value)。 */
async function openThinkingLadder(page) {
  await page.evaluate(() => document.querySelector('[data-pane-on] [data-testid="composer-model-pill"]')?.click())
  return waitFor('模型抽屉右栏的思考阶梯', () => page.evaluate(() => {
    const card = document.querySelector('[data-pane-on] [data-testid="model-detail-card"]') ?? document.querySelector('[data-testid="model-detail-card"]')
    const radios = [...(card?.querySelectorAll('input[type="radio"]') ?? [])]
    return radios.length > 0 ? radios.map((el) => el.value) : undefined
  }), 15_000, 20)
}

async function pickRung(page, rung) {
  const ok = await page.evaluate((value) => {
    const card = document.querySelector('[data-pane-on] [data-testid="model-detail-card"]') ?? document.querySelector('[data-testid="model-detail-card"]')
    const radio = card?.querySelector(`input[type="radio"][value="${value}"]`)
    if (!(radio instanceof HTMLElement)) return false
    radio.click()
    return true
  }, rung)
  if (!ok) throw new Error(`阶梯上点不到 ${rung}`)
}

async function closeDrawer(page) {
  await page.keyboard.press('Escape')
  await waitFor('模型抽屉收起', () => page.evaluate(() => !document.querySelector('[data-pane-on] [data-testid="model-detail-card"]')), 5_000, 20)
}

/** 某一片(缺省是活动那一层)里的思考行:收起时那一行的字、带不带 data-live、展开没有、展开后的全文。 */
function readThoughts(page, scope = '[data-pane-on]') {
  return page.evaluate((selector) => [...document.querySelectorAll(`${selector} [data-testid="chat-thought"]`)].map((el) => ({
    live: Boolean(el.querySelector('[data-live]')),
    collapsed: el.getAttribute('aria-expanded') !== 'true',
    line: el.textContent ?? '',
    text: el.textContent ?? '',
  })), scope)
}

async function expandThought(page, scope, index) {
  const ok = await page.evaluate(({ selector, at }) => {
    const el = document.querySelectorAll(`${selector} [data-testid="chat-thought"]`)[at]
    if (!(el instanceof HTMLElement)) return false
    el.click()
    return true
  }, { selector: scope, at: index })
  if (!ok) throw new Error(`点不开第 ${index + 1} 段思考`)
}

async function connected(page) {
  await waitFor('渲染层连上新后端', async () => {
    const value = await page.evaluate(() => window.__d0 ?? null)
    return value && (value.rpcOk || value.error) ? value : undefined
  }, 40_000)
}

async function main() {
  const run = createGateRun()
  const vendor = await startFakeVendor()
  try {
    process.stdout.write('\n[1/10] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n  假厂商:${vendor.origin}\n`)

    const nextStore = await run.tempDir('next-thinking-gate-next-store-')
    const shellStore = await run.tempDir('next-thinking-gate-shell-store-')
    const userDataDir = await run.tempDir('next-thinking-gate-udd-')
    const workdir = await run.tempDir('next-thinking-gate-work-')
    const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })
    for (const key of Object.keys(env)) if (/^ONETHING_NEXT_[A-Z_]*_KEY$/.test(key) || key === 'ONETHING_NEXT_DEEPSEEK_BASE') delete env[key]
    env.ONETHING_NEXT_MODEL_LISTS = ''
    env.ONETHING_NEXT_MODELS_DEV = `${vendor.origin}/models-dev/api.json`
    check(!Object.keys(env).some((key) => /^ONETHING_NEXT_[A-Z_]*_KEY$/.test(key)), '门的环境里没有任何真钥匙,models.dev 指的是本机假文件', env.ONETHING_NEXT_MODELS_DEV)

    process.stdout.write('\n[2/10] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1)\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await connected(page)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())?.setSize(1440, 900))
    await nextCall(record, 'settings', 'patch', { id: 'auto-title', patch: { enabled: false } })
    await waitFor('后端起来就在后台拉了一次 models.dev(本机假文件)', () => vendor.seen.some((one) => one.path === '/models-dev/api.json'), 20_000)
    check(true, '后端起来就在后台拉了一次 models.dev(本机假文件)')

    process.stdout.write('\n[3/10] ① 每个模型有对的思考档:DeepSeek 填服务地址 + 加钥匙 → 型号从假厂商拉回来\n')
    await openSettingsPage(page, 'general')
    await page.evaluate((labels) => [...document.querySelectorAll('[role="radio"]')].find((el) => labels.includes((el.textContent ?? '').trim()))?.click(), msg('settings.localeZh'))
    await waitFor('界面换成中文', () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="settings-nav-"]')].some((el) => (el.textContent ?? '').includes('通用'))), 5_000, 20)
    await openSettingsPage(page, 'models')
    await waitFor('模型服务的新面画出来', () => page.evaluate(() => document.querySelector('[data-testid="providers-panel"]')?.getAttribute('data-backend-shape') === 'services' && document.querySelectorAll('[data-testid^="provider-row-"]').length > 0), 20_000)
    await selectFamily(page, 'deepseek')
    await waitFor('「服务地址」那一格', () => hasTestId(page, 'service-address-deepseek'), 10_000)
    await typeInto(page, '[data-testid="service-address-deepseek"] input', `${vendor.origin}/ds/v1`)
    await commitInput(page, '[data-testid="service-address-deepseek"] input')
    await waitFor('后端记下了这个地址', async () => (await nextCall(record, 'providerOptions', 'list', {})).providers.find((one) => one.providerId === 'deepseek')?.baseUrl?.value === `${vendor.origin}/ds/v1`, 10_000)
    await clickTestId(page, 'service-key-add')
    await waitFor('添加密钥的对话框开了', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="service-key-form"] input[type="password"]'))), 5_000, 20)
    await typeInto(page, '[data-testid="service-key-form"] input[type="password"]', 'sk-gate-thinking-0001')
    await clickTestId(page, 'service-key-save')
    await waitFor('型号表里出现 deepseek-v9-dev 与 deepseek-v8-rule', async () => {
      const rows = await modelRows(page, 'deepseek')
      return rows.includes('deepseek-v9-dev') && rows.includes('deepseek-v8-rule')
    }, 20_000)
    const cardsOf = async () => new Map((await nextCall(record, 'models', 'list', { providerId: 'deepseek' })).models.map((one) => [one.id, one]))
    const cards = await cardsOf()
    const pro = cards.get('deepseek-v4-pro')
    check(JSON.stringify(pro?.thinking.levels) === JSON.stringify(['off', 'low', 'high', 'max']) && pro.thinking.default === 'high', `资料表里的 deepseek-v4-pro:关 / 低 / 高 / 最大,缺省高`, JSON.stringify(pro?.thinking))
    const viaDev = cards.get('deepseek-v9-dev')
    check(
      JSON.stringify(viaDev?.thinking.levels) === JSON.stringify(['off', 'low', 'high', 'max']) && viaDev.contextWindow === 777_000 && viaDev.maxOutputTokens === 99_000
        && viaDev.pricePerMillionTokens.input === 0.33 && viaDev.pricePerMillionTokens.output === 1.1 && viaDev.estimated.length === 0,
      '接口没说、资料表也没有的 deepseek-v9-dev:档位(关 / 低 / 高 / 最大)、上下文 777000、输出 99000、单价 0.33 / 1.1 都来自 models.dev,没有一格是估的',
      JSON.stringify(viaDev),
    )
    const viaRule = cards.get('deepseek-v8-rule')
    check(
      JSON.stringify(viaRule?.thinking.levels) === JSON.stringify(['off', 'low', 'high', 'max']) && viaRule.thinking.default === 'high' && viaRule.estimated.includes('contextWindow'),
      '接口、资料表、models.dev 都没有的 deepseek-v8-rule:按 DeepSeek 声明的家族规则认出关 / 低 / 高 / 最大(缺省高),上下文是估的',
      JSON.stringify(viaRule?.thinking),
    )
    check(await rowHasThinking(page, 'deepseek', 'deepseek-v9-dev') && await rowHasThinking(page, 'deepseek', 'deepseek-v8-rule'), '型号表上两只新型号都有「思考」那一格')
    await shot(page, '01-deepseek-models-with-thinking')

    process.stdout.write('\n[4/10] ② 选档:deepseek-v4-pro 的会话 → 药丸 → 抽屉右栏阶梯是关 / 低 / 高 / 最大 → 点「最大」\n')
    const chatId = (await nextCall(record, 'session', 'create', { settings: { model: { providerId: 'deepseek', modelId: 'deepseek-v4-pro' } }, title: '想一想' })).id
    await openSession(page, chatId)
    const thinkingOf = async (id) => (await nextCall(record, 'task', 'describe', { id })).settings.thinking
    const rungs = await openThinkingLadder(page)
    check(JSON.stringify(rungs) === JSON.stringify(['off', 'low', 'high', 'max']), `阶梯只画这一型声明的档:${rungs.join(' / ')}`)
    await pickRung(page, 'max')
    await waitFor('后端记成 max', async () => (await thinkingOf(chatId)) === 'max', 10_000)
    check((await cardsOf()).get('deepseek-v4-pro')?.thinking.configured === null, '点「最大」→ 只有这个会话是 max,模型自己的缺省没动')
    await shot(page, '02-thinking-ladder-max')
    await closeDrawer(page)

    process.stdout.write('\n[5/10] ③ 发一句:请求带 max;思考边出边显示;想的时候改成「低」;想完收起、点开有全文;下一句是 low\n')
    await typeIntoComposer(page, '第一问:想一想')
    await clickComposerSend(page)
    const first = await waitFor('思考那一行带 data-live 出现', async () => {
      const thoughts = await readThoughts(page)
      return thoughts.length === 1 && thoughts[0].live && thoughts[0].line.length > 0 ? thoughts[0] : undefined
    }, 15_000, 20)
    const later = await waitFor('思考那一行在长', async () => {
      const thoughts = await readThoughts(page)
      return thoughts[0]?.live && thoughts[0].line.length > first.line.length ? thoughts[0] : undefined
    }, 5_000, 20)
    check(first.collapsed && later.line.startsWith(first.line.slice(0, 4)), `在想的时候收起态那一行在长(${first.line.length} → ${later.line.length} 字)、带 data-live`)
    await shot(page, '03-thinking-live')
    const firstBody = chatWith(vendor, '第一问')
    check(JSON.stringify(thinkingFieldsOf(firstBody?.body)) === JSON.stringify({ thinking: { type: 'enabled' }, reasoning_effort: 'max' }), '假厂商收到 thinking { type: enabled } + reasoning_effort max', JSON.stringify(thinkingFieldsOf(firstBody?.body)))
    await openThinkingLadder(page)
    await pickRung(page, 'low')
    await waitFor('后端记成 low', async () => (await thinkingOf(chatId)) === 'low', 10_000)
    await closeDrawer(page)
    await waitFor('这一轮收场(发送键翻回发送)', async () => (await composerMode(page)) === 'send', 20_000, 50)
    const settled = await waitFor('想完:不再 live、收起成一行', async () => {
      const thoughts = await readThoughts(page)
      return thoughts.length === 1 && !thoughts[0].live && thoughts[0].collapsed ? thoughts[0] : undefined
    }, 10_000, 20)
    check(REASONING_TEXT.startsWith(settled.line.replace(/…$/, '').trim().slice(0, 6)), `想完收起成一行(${settled.line.slice(0, 20)}…)`)
    check(JSON.stringify(thinkingFieldsOf(firstBody?.body)) === JSON.stringify({ thinking: { type: 'enabled' }, reasoning_effort: 'max' }), '在想的时候改了档,这一轮的请求照旧是 max')
    await expandThought(page, '[data-pane-on]', 0)
    const expanded = await waitFor('点开:全文', async () => {
      const thoughts = await readThoughts(page)
      return thoughts[0] && !thoughts[0].collapsed && thoughts[0].text.includes(REASONING_TEXT) ? thoughts[0] : undefined
    }, 5_000, 20)
    check(expanded.text.includes(REASONING_TEXT), '点开看得到全文')
    await shot(page, '04-thinking-expanded')
    await typeIntoComposer(page, '第二问:再想想')
    await clickComposerSend(page)
    await waitFor('第二句收场', async () => (await composerMode(page)) === 'send' && (await readThoughts(page)).length === 2 && chatWith(vendor, '第二问') !== undefined, 20_000, 50)
    const secondBody = chatWith(vendor, '第二问')
    check(JSON.stringify(thinkingFieldsOf(secondBody?.body)) === JSON.stringify({ thinking: { type: 'enabled' }, reasoning_effort: 'low' }), '下一句按新档发:reasoning_effort low', JSON.stringify(thinkingFieldsOf(secondBody?.body)))

    process.stdout.write('\n[6/10] ④ 重开:整页重载后再点开,两段思考都在、点开有全文\n')
    await page.reload()
    await connected(page)
    await openSession(page, chatId)
    const reopened = await waitFor('重载后两段思考都在', async () => {
      const thoughts = await readThoughts(page)
      return thoughts.length === 2 && thoughts.every((one) => !one.live) ? thoughts : undefined
    }, 20_000, 50)
    await expandThought(page, '[data-pane-on]', 1)
    const reopenedText = await waitFor('点开第二段:全文', async () => {
      const thoughts = await readThoughts(page)
      return thoughts[1] && !thoughts[1].collapsed && thoughts[1].text.includes(REASONING_TEXT) ? thoughts[1].text : undefined
    }, 5_000, 20)
    check(reopened.length === 2 && reopenedText.includes(REASONING_TEXT), '重开之后历史里的思考照样在、点开有全文')
    await shot(page, '05-thinking-after-reload')

    process.stdout.write('\n[7/10] ⑤ 线程里同样显示:项目里开一个线程(同一型)→ 线程那一发也是 low → 抽屉翻到线程,思考那一行在\n')
    const projectId = (await nextCall(record, 'session', 'create', { kind: 'project', title: '项目 · 思考', workdir })).id
    const threadId = (await nextCall(record, 'session', 'create', { parentSessionId: projectId, title: '线程 · 想', settings: { model: { providerId: 'deepseek', modelId: 'deepseek-v4-pro' } } })).id
    await nextCall(record, 'session', 'configure', { sessionId: threadId, set: { thinking: 'low' } })
    await nextCall(record, 'session', 'send', { sessionId: threadId, text: '线程问:想一想' })
    await waitFor('线程那一发到了假厂商', () => chatWith(vendor, '线程问') !== undefined, 20_000, 100)
    const threadBody = chatWith(vendor, '线程问')
    check(JSON.stringify(thinkingFieldsOf(threadBody?.body)) === JSON.stringify({ thinking: { type: 'enabled' }, reasoning_effort: 'low' }), '线程自己设的档:reasoning_effort low', JSON.stringify(thinkingFieldsOf(threadBody?.body)))
    await closeSettings(page)
    await ensureOverview(page, `session-row-${projectId}`)
    await clickTestId(page, `session-row-${projectId}`)
    await waitFor('项目抽屉的看板里有这个线程', () => page.evaluate((id) => [...document.querySelectorAll(`[data-testid="project-board-row-${id}"]`)].some((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0), threadId), 20_000, 50)
    await page.evaluate((id) => [...document.querySelectorAll(`[data-testid="project-board-row-${id}"]`)].find((el) => !el.closest('[inert]') && el.getBoundingClientRect().width > 0)?.click(), threadId)
    const threadScope = `[data-drawer-page="thread"][data-thread-id="${threadId}"]`
    await waitFor('抽屉翻到线程、线程的流里有思考那一行', async () => (await readThoughts(page, threadScope)).length === 1, 20_000, 50)
    await expandThought(page, threadScope, 0)
    const threadText = await waitFor('点开线程里的思考:全文', async () => {
      const thoughts = await readThoughts(page, threadScope)
      return thoughts[0] && !thoughts[0].collapsed && thoughts[0].text.includes(REASONING_TEXT) ? thoughts[0].text : undefined
    }, 5_000, 20)
    check(threadText.includes(REASONING_TEXT), '线程里同样显示思考,点开有全文')
    await shot(page, '06-thread-thinking')

    process.stdout.write('\n[8/10] ⑥ 思考 → 调工具 → 再请求:假厂商照真接口查 reasoning_content;工具结果回来后那一发把这一轮的思考带回去,一轮跑通\n')
    writeFileSync(path.join(workdir, TOOL_FILE), 'const gate = 1\n')
    const toolChat = (await nextCall(record, 'session', 'create', { settings: { model: { providerId: 'deepseek', modelId: 'deepseek-v4-pro' } }, title: '想完调工具', workdir })).id
    await nextCall(record, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    await nextCall(record, 'session', 'configure', { sessionId: toolChat, set: { yolo: true } })
    await nextCall(record, 'session', 'send', { sessionId: toolChat, text: `${TOOL_MARKER}:读一下 ${TOOL_FILE}` })
    const runEnd = await waitFor('这一轮收场', async () => (await nextCall(record, 'session', 'ledger', { sessionId: toolChat })).records.find((one) => one.type === 'run/end'), 30_000, 100)
    const toolRound = vendor.seen.filter((one) => one.method === 'POST' && one.path === '/ds/v1/chat/completions' && lastUserText(one.body).includes(TOOL_MARKER))
    const followUp = toolRound.find((one) => one.body?.messages?.at(-1)?.role === 'tool')
    check(vendor.rejected.length === 0, '假厂商一次 400 都没答(思考开着、带工具的请求里每条带工具调用的助手消息都带着 reasoning_content)', JSON.stringify(vendor.rejected))
    check(toolRound.length === 2 && JSON.stringify(toolCallMessages(followUp?.body).map((m) => m.reasoning_content)) === JSON.stringify([REASONING_TEXT]), `工具结果回来后的那一发把这一轮的思考原样带回(${toolRound.length} 发)`, JSON.stringify(toolCallMessages(followUp?.body)))
    check(runEnd.data.outcome === 'completed', `这一轮收场 completed`, JSON.stringify(runEnd.data))
    await openSession(page, toolChat)
    const toolThoughts = await waitFor('思考上屏', async () => {
      const thoughts = await readThoughts(page)
      return thoughts.length > 0 && thoughts.every((one) => !one.live) ? thoughts : undefined
    }, 20_000, 50)
    const alerts = await page.evaluate(() => document.querySelectorAll('[data-pane-on] [role="alert"]').length)
    check(alerts === 0, `会话里看得到思考(${toolThoughts.length} 段),没有错误卡`)
    await shot(page, '07-thinking-tool-loop')

    process.stdout.write('\n[9/10] ⑦ 自定义端点:「思考参数」选「千问式」→ 型号有开 / 关两档 → 选「高」→ 请求带 enable_thinking true\n')
    await openSettingsPage(page, 'models')
    await waitFor('左栏底下「＋ 自定义端点」就位', () => hasTestId(page, 'provider-add-custom'), 20_000, 50)
    const railBefore = await railRows(page)
    await openEndpointDialog(page)
    await waitFor('自定义端点对话框开了', () => hasTestId(page, 'custom-provider-thinking'), 5_000, 20)
    await typeInto(page, '[data-testid="custom-provider-name"]', '门的千问端点')
    await typeInto(page, '[data-testid="custom-provider-base-url"]', `${vendor.origin}/custom/v1`)
    await typeInto(page, '[data-testid="custom-provider-key"]', 'sk-gate-custom-0002')
    await page.evaluate(() => document.querySelector('[data-testid="custom-provider-thinking"] [role="combobox"]')?.click())
    await pickOption(page, msg('modelServices.endpointThinking.enable_thinking'))
    await waitFor('下拉停在千问式', () => page.evaluate((labels) => labels.includes((document.querySelector('[data-testid="custom-provider-thinking"] [role="combobox"]')?.textContent ?? '').trim()), msg('modelServices.endpointThinking.enable_thinking')), 5_000, 20)
    await shot(page, '08-endpoint-thinking-select')
    await clickTestId(page, 'custom-provider-submit')
    const endpointId = await waitFor('左栏多一行自定义端点', async () => (await railRows(page)).find((id) => !railBefore.includes(id) && id.startsWith('custom-')), 15_000)
    await waitFor('它的型号从 /custom/v1/models 拉回来', async () => (await modelRows(page, endpointId)).includes('gate-hybrid-1'), 20_000)
    const endpoint = (await nextCall(record, 'openaiCompatible', 'endpoints', {})).endpoints.find((one) => one.id === endpointId)
    check(endpoint?.thinkingWire === 'enable_thinking', `后端记下了思考参数:${endpoint?.thinkingWire}`)
    const hybrid = (await nextCall(record, 'models', 'list', { providerId: endpointId })).models.find((one) => one.id === 'gate-hybrid-1')
    check(JSON.stringify(hybrid?.thinking.levels) === JSON.stringify(['off', 'on']), `端点现拉回来的型号有档:${JSON.stringify(hybrid?.thinking)}`)
    await page.evaluate((selector) => document.querySelector(selector)?.click(), `[data-testid="service-model-${endpointId}-gate-hybrid-1"] [role="combobox"]`)
    await pickOption(page, msg('composer.thinkOn'))
    await waitFor('后端记成 on', async () => (await nextCall(record, 'models', 'list', { providerId: endpointId })).models.find((one) => one.id === 'gate-hybrid-1')?.thinking.configured === 'on', 10_000)
    await shot(page, '09-endpoint-model-thinking')
    const endpointChat = (await nextCall(record, 'session', 'create', { settings: { model: { providerId: endpointId, modelId: 'gate-hybrid-1' } } })).id
    await nextCall(record, 'session', 'send', { sessionId: endpointChat, text: '端点问:想一想' })
    const endpointBody = await waitFor('端点那一发到了假厂商', () => chatWith(vendor, '端点问'), 20_000, 50)
    check(endpointBody.path === '/custom/v1/chat/completions' && endpointBody.body?.enable_thinking === true && endpointBody.body?.reasoning_effort === undefined && endpointBody.body?.thinking === undefined, '端点按千问式发:enable_thinking true,别的写法的字段一个都没带', JSON.stringify(thinkingFieldsOf(endpointBody.body)))
    await openSession(page, endpointChat)
    await waitFor('端点会话里的思考也上屏', async () => (await readThoughts(page)).some((one) => !one.live), 20_000, 50)
    check(true, '端点会话里同样显示思考')

    process.stdout.write('\n[10/10] 收尾:假厂商只收到这几样请求;全程页面零报错\n')
    const allowed = new Set(['/models-dev/api.json', '/ds/v1/models', '/ds/v1/chat/completions', '/custom/v1/models', '/custom/v1/chat/completions'])
    const stray = vendor.seen.filter((one) => !allowed.has(one.path))
    check(stray.length === 0, '假厂商只收到这几样请求', JSON.stringify(stray.map((one) => one.path)))
    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-thinking] ok —— ${results.length} 条断言:每型的思考档(资料表 / models.dev / 家族规则三种来处)、选档后请求体带对的参数、思考边出边显示 / 想完收起 / 点开全文 / 重开还在、改档下一轮生效、线程自己的档照发、照样显示、思考 → 调工具 → 再请求带回 reasoning_content 一轮跑通、自定义端点选了写法就有档并按写法发\n`)
  } finally {
    await run.closeAll()
    await vendor.close()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-thinking] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
