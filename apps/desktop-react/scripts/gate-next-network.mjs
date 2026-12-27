#!/usr/bin/env node
/**
 * `gate:next-network` —— 设置里的「通用」页的网络那一组(出网代理)接新后端的离屏真机门。后端那一半是扩展 proxy(契约 `proxy`:
 * `state` / `set` / `test`),壳那一半是 `src/data/network-settings-backend.ts` 的新实现 `data/next/network-settings-next.ts`。
 * 开关 `ONETHING_BACKEND_NEXT=1` 开着,桌面自己拉起新后端。
 *
 * 门在 127.0.0.1 上起两台假的 HTTP 代理(「环境变量那台」与「设置里那台」,各记一本经过它的请求)与一台假上游;假代理
 * 自己扮演模型服务商与连通性检查地址(`model.gate.test` / `connectivity.gate.test` 只有经代理才到得了,直连连 DNS
 * 都不问就失败不了 —— 门不让它直连),`0.0.0.0:<上游端口>` 则两条路都通(经代理时代理转给上游、直连时直接到上游),
 * 于是同一个目标「这一次经没经过代理」只看代理那本账。两条 OpenAI 兼容端点(假服务商)一条指 `model.gate.test`、
 * 一条指 `0.0.0.0`,钥匙走环境变量。桌面带着 `HTTP_PROXY=<环境变量那台>` 拉起(模拟今天靠环境变量用代理的人)。然后:
 *  ① 从没存过:`proxy.state` 答 source environment;一次模型请求经环境变量那台代理;
 *  ② 新后端下「通用」页的网络那一组画得出来:开关开着、地址是环境变量里那台、状态行说「正在使用环境变量里的代理」;axe 扫一遍;
 *  ③ 在页上把地址换成设置里那台(↵ 立即保存)→ 设置落盘(source settings)→ 一次模型请求经新那台、环境变量那台一条没多;
 *  ④ 点「测试连接」→ 页上「连接成功」,经过的是设置里那台(GET 连通性检查地址);地址换成一个没人听的端口再测 →
 *    「连接失败 · 连不上代理服务器…」;换回来;
 *  ⑤ 「不走代理的地址」:`0.0.0.0` 那条端点先经代理(代理账 +1),在页上填进 `0.0.0.0` → 下一次直连(上游 +1、代理 +0);
 *    清掉 → 又经代理;
 *  ⑥ 关掉开关 → 直连(代理 +0),「测试连接」不画;
 *  ⑦ 全程后端 pid 不变(改设置不用重启后端)、页面零报错。
 * 门里不连任何真外网:检查地址经 `ONETHING_NEXT_CONNECTIVITY_URL` 换成假代理认的那一个,代理收到 CONNECT 一律答 502。
 *
 * 纪律(harness 文件头):产物进门自己的构建目录(不碰 `dist/` 与 `dist-electron/`)、屏外档、临时 `--user-data-dir`、
 * 新旧 store 全是临时目录、`file` 档钥匙、不连 5175;输入走 `page.evaluate`(不动真光标);`finally` 里收掉自己起的一切。
 *
 * 跑法:`npm run gate:next-network [-- --build-dir=<目录>] [-- --no-build] [-- --shots=<目录>]`。
 */
import { mkdirSync, readFileSync } from 'node:fs'
import http from 'node:http'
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

const MODEL_HOST = 'model.gate.test'
const CHECK_URL = 'http://connectivity.gate.test/generate_204'
const KEY_ENV = 'ONETHING_GATE_UPSTREAM_KEY'
const VIA_PROXY = 'gate-via-proxy'
const DUAL_ROUTE = 'gate-dual-route'
const MODEL_ID = 'gate-model'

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
 * 新后端下主题那一项还没接(`main.tsx` 启动表里 `startThemeSource` 自述 `LEGACY_RPC`),屏上是 `palette.css` 的静态值,
 * 设置页共用的那一档淡字(`settingRowHint` / `sectionNote` / 状态行)在它上面是 4.18:1,每一页都一样,不是这一页的事;
 * 主题接上新后端那一笔把这一格删掉、照常判。别的规则照判。
 */
const PALETTE_ONLY_RULE = 'color-contrast'
const axeDetail = (result) => result.violations.map((v) => `${v.id}(${v.nodes.length}):${v.nodes.map((n) => `${n.target} ${n.failureSummary ?? ''}`).join(' | ')}`).join(', ')

/* ── 门自己的假网络(只听 127.0.0.1)──────────────────────────────────────── */

const chatChunks = (texts) => [...texts.map((text) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] })}\n\n`), 'data: [DONE]\n\n']

function answer(res, url, label) {
  if (url.pathname.endsWith('/chat/completions')) {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const chunk of chatChunks([`${label}`, '转来的回答'])) res.write(chunk)
    res.end()
    return
  }
  if (url.pathname.endsWith('/generate_204')) {
    res.writeHead(204).end()
    return
  }
  res.writeHead(404).end()
}

async function listen(server) {
  const sockets = new Set()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy()
      server.close(() => resolve())
    }),
  }
}

/**
 * 一台假代理:按绝对地址来的请求记进 `seen`(`方法 网址`);目标是 `0.0.0.0` 就转给 127.0.0.1 上同一个端口的上游,
 * 别的由它自己答(模型请求答一段 SSE,开头一段是 `label`;检查地址答 204)。CONNECT 记进 `tunnels`、答 502。
 */
async function startFakeProxy(label) {
  const seen = []
  const tunnels = []
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/')
    seen.push(`${req.method} ${url.href}`)
    if (url.hostname === '0.0.0.0') {
      const upstream = http.request({ host: '127.0.0.1', port: url.port, method: req.method, path: `${url.pathname}${url.search}`, headers: req.headers }, (reply) => {
        res.writeHead(reply.statusCode ?? 502, reply.headers)
        reply.pipe(res)
      })
      upstream.on('error', () => res.destroy())
      req.pipe(upstream)
      return
    }
    req.resume()
    req.on('end', () => answer(res, url, label))
  })
  server.on('connect', (req, socket) => {
    tunnels.push(req.url ?? '')
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
  })
  const listening = await listen(server)
  return { ...listening, url: `http://127.0.0.1:${listening.port}`, seen, tunnels }
}

/** 假上游:直连与经代理转来的都落在它这儿,记 `方法 路径`。 */
async function startUpstream() {
  const seen = []
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`)
    req.resume()
    req.on('end', () => answer(res, new URL(req.url ?? '/', 'http://upstream'), '上游'))
  })
  return { ...(await listen(server)), seen }
}

/* ── 后端这一头(契约调用)──────────────────────────────────────────────────── */

/** 在这条端点上发一句,等这一轮收场,答这一轮的回答文字(账本里 `part/end` 的 text 拼起来)与收场的样子。 */
async function ask(record, providerId, text) {
  const { id } = await nextCall(record, 'session', 'create', { title: `网络门 · ${providerId}`, settings: { model: { providerId, modelId: MODEL_ID } } })
  const { runId } = await nextCall(record, 'session', 'send', { sessionId: id, text })
  const seen = { types: [] }
  const records = await waitFor(`${providerId} 那一轮收场`, async () => {
    const { records: all } = await nextCall(record, 'session', 'ledger', { sessionId: id })
    seen.types = all.map((one) => (one.type === 'request/error' ? `${one.type}:${one.data.error.message}` : one.type))
    return all.some((one) => one.type === 'run/end' && one.data.runId === runId) ? all : undefined
  }, 20_000, 50).catch((error) => {
    throw new Error(`${error.message}\n这一轮账本里的记录:${seen.types.join(' / ')}`)
  })
  const end = records.find((one) => one.type === 'run/end' && one.data.runId === runId)
  const reply = records.filter((one) => one.type === 'part/end' && one.data.runId === runId && one.data.kind === 'text').map((one) => (typeof one.data.content === 'string' ? one.data.content : '')).join('')
  return { outcome: end.data.outcome, error: end.data.error?.message ?? null, reply }
}

/* ── 页面里的几只手(一律 `page.evaluate`,不动真光标)──────────────────────── */

const NETWORK = '[data-testid="network-settings"]'

function readPage(page) {
  return page.evaluate(({ root, testLabels }) => {
    const panel = document.querySelector(root)
    if (!panel) return null
    const inputs = [...panel.querySelectorAll('input')]
    const toggle = panel.querySelector('[role="switch"]')
    const test = [...panel.querySelectorAll('button')].find((button) => testLabels.includes((button.textContent ?? '').trim()))
    return {
      enabled: toggle?.getAttribute('aria-checked') === 'true',
      url: inputs[0]?.value ?? null,
      bypass: inputs[1]?.value ?? null,
      text: panel.textContent ?? '',
      testDisabled: test instanceof HTMLButtonElement ? test.disabled : null,
    }
  }, { root: NETWORK, testLabels: msg('network.test') })
}

/** 在第 `index` 只输入框里换一个值并 ↵(原生 setter + input 事件 + keydown,与 gate-next-files 改名同一手)。 */
async function typeAndCommit(page, index, value) {
  const ok = await page.evaluate(({ root, at, text }) => {
    const input = document.querySelectorAll(`${root} input`)[at]
    if (!(input instanceof HTMLInputElement)) return false
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    return true
  }, { root: NETWORK, at: index, text: value })
  if (!ok) throw new Error(`「通用」页的网络那一组第 ${index + 1} 只输入框不在`)
}

async function clickSwitch(page) {
  const ok = await page.evaluate((root) => {
    const toggle = document.querySelector(`${root} [role="switch"]`)
    if (!(toggle instanceof HTMLElement)) return false
    toggle.click()
    return true
  }, NETWORK)
  if (!ok) throw new Error('「通用」页的网络那一组的开关不在')
}

async function clickTest(page) {
  const labels = msg('network.test')
  const ok = await page.evaluate(({ root, texts }) => {
    const button = [...document.querySelectorAll(`${root} button`)].find((one) => texts.includes((one.textContent ?? '').trim()))
    if (!(button instanceof HTMLButtonElement) || button.disabled) return false
    button.click()
    return true
  }, { root: NETWORK, texts: labels })
  if (!ok) throw new Error('「测试连接」点不到(不在或灰着)')
}

const pageSays = async (page, key) => {
  const state = await readPage(page)
  return Boolean(state && msg(key).some((text) => state.text.includes(text)))
}

async function main() {
  const run = createGateRun()
  try {
    process.stdout.write('\n[1/8] 门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)

    process.stdout.write('\n[2/8] 门自己的假网络:两台假代理(环境变量那台 / 设置里那台)、一台假上游,都只听 127.0.0.1\n')
    const envProxy = await startFakeProxy('经环境变量那台代理')
    const setProxy = await startFakeProxy('经设置里那台代理')
    const upstream = await startUpstream()
    run.proxies.push(envProxy, setProxy, upstream)
    const deadPort = await (async () => {
      const probe = http.createServer()
      const { port, close } = await listen(probe)
      await close()
      return port
    })()

    const nextStore = await run.tempDir('next-network-gate-next-store-')
    const shellStore = await run.tempDir('next-network-gate-shell-store-')
    const userDataDir = await run.tempDir('next-network-gate-udd-')
    const env = {
      ...nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir }),
      HTTP_PROXY: envProxy.url,
      NO_PROXY: 'localhost',
      ONETHING_NEXT_CONNECTIVITY_URL: CHECK_URL,
      [KEY_ENV]: 'sk-gate-upstream',
    }

    process.stdout.write('\n[3/8] 拉起桌面(屏外 · 临时 user-data-dir · ONETHING_BACKEND_NEXT=1 · HTTP_PROXY=环境变量那台)\n')
    const { app, page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
    run.stores.push(nextStore)
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
    await waitFor('渲染层连上新后端', async () => {
      const value = await page.evaluate(() => window.__d0 ?? null)
      return value && (value.rpcOk || value.error) ? value : undefined
    }, 40_000)
    const record = await waitFor('桌面拉起的那台新后端写出发现文件', () => readNextDiscovery(nextStore))
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((one) => !one.isDestroyed())
      win.setSize(1440, 900)
    })
    const { contracts } = await nextCall(record, 'backend', 'status', {})
    check(contracts.includes('proxy'), '新后端挂着契约 proxy(扩展 proxy 激活了)', contracts.join(' / '))
    await nextCall(record, 'settings', 'patch', {
      id: 'openai-compatible',
      patch: {
        endpoints: [
          { id: VIA_PROXY, name: '只有经代理才到得了的假服务商', baseUrl: `http://${MODEL_HOST}/v1`, apiKeyEnv: KEY_ENV, thinkingWire: 'none', models: [{ id: MODEL_ID, contextWindow: 8_000, maxOutputTokens: 1_000 }] },
          { id: DUAL_ROUTE, name: '两条路都通的假服务商', baseUrl: `http://0.0.0.0:${upstream.port}/v1`, apiKeyEnv: KEY_ENV, thinkingWire: 'none', models: [{ id: MODEL_ID, contextWindow: 8_000, maxOutputTokens: 1_000 }] },
        ],
      },
    })
    await waitFor('两条假端点登记成服务商', async () => {
      const { endpoints } = await nextCall(record, 'openaiCompatible', 'endpoints', {})
      return endpoints.length === 2 && endpoints.every((one) => one.problem === null)
    }, 15_000)

    process.stdout.write('\n[4/8] ① 从没存过:照启动时的环境变量出网\n')
    const initial = await nextCall(record, 'proxy', 'state', {})
    check(initial.source === 'environment' && initial.enabled && initial.url === envProxy.url && initial.bypass === 'localhost', 'proxy.state 答 source environment,地址与不走代理的地址是环境变量里的', JSON.stringify(initial))
    const viaEnv = await ask(record, VIA_PROXY, '你好')
    check(viaEnv.outcome === 'completed' && viaEnv.reply === '经环境变量那台代理转来的回答', '一次模型请求经环境变量那台代理,回答完整', JSON.stringify(viaEnv))
    check(JSON.stringify(envProxy.seen) === JSON.stringify([`POST http://${MODEL_HOST}/v1/chat/completions`]) && setProxy.seen.length === 0, '环境变量那台代理的账上恰好一条模型请求(按绝对地址转发,不开隧道)', JSON.stringify(envProxy.seen))

    process.stdout.write('\n[5/8] ② 新后端下「通用」页的网络那一组画得出来\n')
    await waitFor('Dock 上的「设置」瓦就位', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="entry-settings"]'))), 20_000)
    await clickTestId(page, 'entry-settings')
    await waitFor('设置开出来', () => page.evaluate(() => Boolean(document.querySelector('[data-testid="settings-panel"]'))), 10_000, 20)
    const nav = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="settings-nav-"]')].map((el) => el.getAttribute('data-testid').slice('settings-nav-'.length)))
    check(nav.includes('general') && !nav.includes('network'), '网络并在「通用」页里,导航不再单列', nav.join(' / '))
    await clickTestId(page, 'settings-nav-general')
    const shown = await waitFor('「通用」页的网络那一组读到后端那一份', async () => {
      const state = await readPage(page)
      return state && state.url ? state : undefined
    }, 10_000, 20)
    check(shown.enabled && shown.url === envProxy.url && shown.bypass === 'localhost', '开关开着、地址与不走代理的地址就是环境变量里的', JSON.stringify(shown))
    check(await pageSays(page, 'network.environmentStatus'), '状态行说「正在使用启动时环境变量里的代理」')
    const axe = await new AxeBuilder({ page }).setLegacyMode(true).include(NETWORK).withTags(axeTags).analyze()
    const contrast = axe.violations.filter((v) => v.id === PALETTE_ONLY_RULE)
    const judged = { violations: axe.violations.filter((v) => v.id !== PALETTE_ONLY_RULE) }
    check(judged.violations.length === 0, `axe:「通用」页的网络那一组零违例(${PALETTE_ONLY_RULE} 不判,见文件头)`, axeDetail(judged))
    if (contrast.length > 0) process.stdout.write(`  · 存量,不判:${axeDetail({ violations: contrast }).slice(0, 400)}\n`)
    await shot(page, '01-environment')

    process.stdout.write('\n[6/8] ③ 页上换成设置里那台代理 → 落盘、不重启、下一次模型请求就走它;④ 测试连接\n')
    await typeAndCommit(page, 0, setProxy.url)
    const saved = await waitFor('设置落盘成 source settings', async () => {
      const state = await nextCall(record, 'proxy', 'state', {})
      return state.source === 'settings' && state.url === setProxy.url ? state : undefined
    }, 10_000, 20)
    check(saved.enabled && saved.bypass === 'localhost', 'proxy.state 答 source settings、开着、不走代理的地址原样留着', JSON.stringify(saved))
    const readFileSection = () => JSON.parse(readFileSync(path.join(nextStore, 'settings.json'), 'utf8')).proxy
    const fileSection = await waitFor('settings.json 写进页上那一份', async () => {
      const section = readFileSection()
      return section?.value?.source === 'settings' && section.value.url === setProxy.url ? section : undefined
    }, 5_000, 50).catch(() => readFileSection())
    check(fileSection?.value?.source === 'settings' && fileSection.value.url === setProxy.url, 'settings.json 里 proxy 那一节是页上填的那一份', JSON.stringify(fileSection))
    await waitFor('存完之后「测试连接」能点', async () => (await readPage(page)).testDisabled === false, 10_000, 20)
    check(!(await pageSays(page, 'network.environmentStatus')), '存完之后不再说「正在使用环境变量里的代理」,「测试连接」能点')
    const viaSettings = await ask(record, VIA_PROXY, '换了代理之后')
    check(viaSettings.reply === '经设置里那台代理转来的回答', '下一次模型请求就经设置里那台代理(没重启后端)', JSON.stringify(viaSettings))
    check(envProxy.seen.length === 1 && setProxy.seen.at(-1) === `POST http://${MODEL_HOST}/v1/chat/completions`, '环境变量那台一条没多,设置里那台多了这一条', JSON.stringify({ env: envProxy.seen, set: setProxy.seen }))
    await shot(page, '02-settings-proxy')

    const beforeTest = setProxy.seen.length
    await clickTest(page)
    await waitFor('页上「连接成功」', () => pageSays(page, 'network.testSuccess'), 15_000, 20)
    check(setProxy.seen.slice(beforeTest).join(' ') === `GET ${CHECK_URL}`, '「测试连接」经设置里那台代理 GET 了连通性检查地址', JSON.stringify(setProxy.seen.slice(beforeTest)))
    await shot(page, '03-test-ok')
    await typeAndCommit(page, 0, `http://127.0.0.1:${deadPort}`)
    await waitFor('换成没人听的端口并存下', async () => (await nextCall(record, 'proxy', 'state', {})).url === `http://127.0.0.1:${deadPort}`, 10_000, 20)
    await waitFor('存完之后「测试连接」能点', async () => (await readPage(page)).testDisabled === false, 10_000, 20)
    await clickTest(page)
    await waitFor('页上「连接失败 · 连不上代理服务器…」', async () => (await pageSays(page, 'network.testFailed')) && (await pageSays(page, 'network.testProxyUnreachable')), 15_000, 20)
    check(true, '代理连不上时测试答「连接失败 · 连不上代理服务器,请检查地址和端口…」')
    await shot(page, '04-test-failed')
    await typeAndCommit(page, 0, setProxy.url)
    await waitFor('换回设置里那台', async () => (await nextCall(record, 'proxy', 'state', {})).url === setProxy.url, 10_000, 20)

    process.stdout.write('\n[7/8] ⑤ 不走代理的地址;⑥ 关掉直连\n')
    const proxied = await ask(record, DUAL_ROUTE, '两条路都通的那一家')
    check(proxied.reply === '上游转来的回答' && setProxy.seen.at(-1) === `POST http://0.0.0.0:${upstream.port}/v1/chat/completions` && upstream.seen.length === 1, '0.0.0.0 那条端点平时经代理(代理转给上游)', JSON.stringify({ proxied, set: setProxy.seen.at(-1), upstream: upstream.seen }))
    await typeAndCommit(page, 1, 'localhost;0.0.0.0')
    await waitFor('不走代理的地址落盘', async () => (await nextCall(record, 'proxy', 'state', {})).bypass === 'localhost;0.0.0.0', 10_000, 20)
    let count = setProxy.seen.length
    const bypassed = await ask(record, DUAL_ROUTE, '绕开代理')
    check(bypassed.reply === '上游转来的回答' && setProxy.seen.length === count && upstream.seen.length === 2, '填进「不走代理的地址」之后直连:上游 +1、代理 +0', JSON.stringify({ upstream: upstream.seen.length, proxy: setProxy.seen.length - count }))
    await shot(page, '05-bypass')
    await typeAndCommit(page, 1, 'localhost')
    await waitFor('不走代理的地址清回去', async () => (await nextCall(record, 'proxy', 'state', {})).bypass === 'localhost', 10_000, 20)
    count = setProxy.seen.length
    await ask(record, DUAL_ROUTE, '又经代理')
    check(setProxy.seen.length === count + 1 && upstream.seen.length === 3, '清掉之后同一个目标又经代理', JSON.stringify({ proxy: setProxy.seen.length - count, upstream: upstream.seen.length }))

    await clickSwitch(page)
    await waitFor('关掉并存下', async () => {
      const state = await nextCall(record, 'proxy', 'state', {})
      return state.source === 'settings' && !state.enabled
    }, 10_000, 20)
    await waitFor('地址与测试那几行收起', async () => (await readPage(page)).url === null, 10_000, 20)
    count = setProxy.seen.length
    const envCount = envProxy.seen.length
    const direct = await ask(record, DUAL_ROUTE, '关掉之后')
    check(direct.reply === '上游转来的回答' && setProxy.seen.length === count && envProxy.seen.length === envCount && upstream.seen.length === 4, '关掉之后直连:上游 +1,两台代理都 +0(也不回落到环境变量)', JSON.stringify({ upstream: upstream.seen.length }))
    check((await readPage(page)).testDisabled === null, '关着时不画「测试连接」')
    await shot(page, '06-disabled')

    process.stdout.write('\n[8/8] ⑦ 全程没重启后端、页面零报错、没有一条隧道\n')
    const now = readNextDiscovery(nextStore)
    check(now?.pid === record.pid && now.port === record.port, `后端还是开头那一台(pid ${record.pid}):改设置一次都没重启`, JSON.stringify({ before: record.pid, now: now?.pid }))
    check(envProxy.tunnels.length === 0 && setProxy.tunnels.length === 0, '两台代理一条 CONNECT 都没收到(门里没有出真外网的请求)', JSON.stringify([envProxy.tunnels, setProxy.tunnels]))
    check(pageErrors.length === 0, '全程页面零报错', pageErrors.join('\n').slice(0, 1500))
    process.stdout.write(`\n[gate:next-network] ok —— ${results.length} 条断言:环境变量兼容、「通用」页的网络那一组画得出、改了不重启就生效、测试连接经同一台代理、不走代理的地址与关掉都直连\n`)
  } finally {
    await run.closeAll()
  }
}

main().catch((error) => {
  process.stderr.write(`\n[gate:next-network] 红:${error?.stack ?? error}\n`)
  process.exitCode = 1
})
