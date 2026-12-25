/**
 * **新后端档桌面真机门的共用件**(S4-b 笔 2 立;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §6
 * 「所有真机门共用」)。`gate:next-chat` 是第一个用它的,笔 3 起的 `gate:next-chat-layout` 等照用。
 *
 * 它只管「把一台开着新后端开关的桌面安全地拉起来、量完收掉」,不认识任何场景:
 *  · **产物不覆盖用户在用的那两份**:渲染层 `vite build --outDir <构建目录>/app/dist`、主进程
 *    `build-electron.mjs --outdir=<构建目录>/app/dist-electron`(带着工作区改动的主进程不进 `dist-electron/`;
 *    用户开着的桌面「重启后端」时读的就是那一份)。构建目录缺省在 `node_modules/.cache/` 下,`--build-dir=`
 *    可指到别处;指到仓外时补两条 `node_modules` 软链,`backend-next.cjs` 的 external(`node-pty` …)才找得到;
 *  · **新后端档的环境**:`ONETHING_BACKEND_NEXT=1`、`ONETHING_NEXT_STORE_PATH=<临时目录>`、
 *    `ONETHING_NEXT_TEST_EXTENSIONS=1`(假服务商只在测试与门里装)、`ONETHING_NEXT_PROVIDER=fake`、`ONETHING_NEXT_CREDENTIALS_KEYRING=file`、
 *    `ONETHING_NEXT_MODELS_DEV=off`(models.dev 那一层不出网);壳自己那几样(CDP 旗文件、日志)的
 *    `ONETHING_STORE_PATH` 也指临时目录(旧钥匙串同样 `file`);代理变量摘掉;
 *  · **不抢用户的机器**:屏外档(`ONETHING_GATE_HEADLESS` + `ONETHING_GATE_OFFSCREEN`,不抢焦点、不被 1Hz 节流)、
 *    临时 `--user-data-dir`、CDP 补焦点;输入一律 `page.evaluate` / CDP;
 *  · **dev 档的渲染层**(笔 3 加,`gate:next-chat-layout` 用;第 5 轴「dev 与 prod 两种渲染层都要出数」):
 *    `run.startViteDev()` 在门自己挑的端口上起一台 vite dev server —— **绝不是 5175**(用户的 `electron:dev` 占着它,
 *    `strictPort` 撞上就当场报错,不会悄悄换口);依赖预构建的缓存目录也换到门的构建目录下,不碰用户那台 dev server
 *    的 `node_modules/.vite`(两台共用一个缓存目录会互相改写对方的预构建产物)。这时主进程只打 `dist-electron`
 *    (`prepareArtifacts({ renderer: false })`),渲染层由 `nextGateEnv({ devServerUrl })` 指过去;
 *  · **断网用的转发代理**(笔 4 加,`gate:next-chat` 的断网那一步用):`run.startCutProxy()` 在 127.0.0.1 上起一台只转回环
 *    地址的 HTTP 代理,`launchDesktop({ proxyPort })` 让渲染层经它出网(`--proxy-server` + `--proxy-bypass-list=<-loopback>`;
 *    主进程走 node 的 http,不经它)。`cut(ms)` 掐断经它的每一条连接、这段时间里新来的连接一律当场掐掉 —— 实测 CDP
 *    `Network.emulateNetworkConditions` 的 offline 与 `session.closeAllConnections()` 都只拦新请求,已经挂着的 SSE 一个字节都不断;
 *  · **收尸**:`closeAll()` 收掉这里起的每一个进程(窗、预建用的后端、窗拉起的那台后端 —— 只认临时 store
 *    发现文件里的 pid、门起的 vite、门起的代理),删掉临时目录。不碰任何别人的进程。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import http from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import electronBinary from 'electron'
import { openSidebar } from './shell-entries.mjs'
import { withoutProviderKeys } from '../../../../scripts/lib/without-provider-keys.mjs'

export const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const repoRoot = path.resolve(appRoot, '../..')

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function waitFor(label, predicate, timeoutMs = 20_000, intervalMs = 50) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await predicate()
    if (last) return last
    await delay(intervalMs)
  }
  throw new Error(`超时(${timeoutMs}ms)等待:${label}\n最后一次读数:${JSON.stringify(last)}`)
}

/** `--key=value` / `--flag` → Map。 */
export function gateArgs(argv = process.argv.slice(2)) {
  return new Map(argv.map((arg) => {
    const [key, ...rest] = arg.replace(/^--/, '').split('=')
    return [key, rest.join('=')]
  }))
}

const isInside = (dir, target) => {
  const relative = path.relative(dir, target)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function runStep(label, command, args, options = {}) {
  process.stdout.write(`  · ${label}\n`)
  const result = spawnSync(command, args, { cwd: appRoot, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...options })
  if (result.status !== 0) throw new Error(`${label} 失败(退出码 ${result.status}):\n${(result.stdout ?? '').slice(-3000)}\n${(result.stderr ?? '').slice(-3000)}`)
}

/**
 * 把这一份工作区打成门自己的产物:`<buildDir>/app/{dist,dist-electron}`。`build: false` 时只校验它们在不在
 * (上一趟打过、这一趟不想再等)。`renderer: false` 是 dev 档:渲染层由 vite dev server 供,只打主进程。
 * 答 `{ mainEntry, distDir, backendNextEntry }`(dev 档的 `distDir` 是 undefined)。
 */
export function prepareArtifacts({ buildDir, build = true, renderer = true }) {
  const app = path.join(buildDir, 'app')
  const distDir = path.join(app, 'dist')
  const electronDir = path.join(app, 'dist-electron')
  if (build) {
    mkdirSync(app, { recursive: true })
    if (renderer) runStep('渲染层 → 门的构建目录(vite build)', process.execPath, [path.join(appRoot, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', distDir, '--emptyOutDir'])
    runStep('主进程 → 门的构建目录(build-electron --outdir)', process.execPath, [path.join(appRoot, 'scripts/build-electron.mjs'), `--outdir=${electronDir}`])
  }
  // 构建目录在仓外时,node 从 `dist-electron/*.cjs` 往上找 external 找不到仓里的 node_modules:按原来的查找次序
  // (先本应用、再仓根)补两条软链。
  if (!isInside(repoRoot, buildDir)) {
    const links = [
      [path.join(app, 'node_modules'), path.join(appRoot, 'node_modules')],
      [path.join(buildDir, 'node_modules'), path.join(repoRoot, 'node_modules')],
    ]
    for (const [link, target] of links) if (!existsSync(link)) symlinkSync(target, link, 'dir')
  }
  const mainEntry = path.join(electronDir, 'main.cjs')
  const backendNextEntry = path.join(electronDir, 'backend-next.cjs')
  for (const file of [mainEntry, backendNextEntry, ...(renderer ? [path.join(distDir, 'index.html')] : [])]) {
    if (!existsSync(file)) throw new Error(`门的产物不在:${file}(去掉 --no-build 重打一份)`)
  }
  return { mainEntry, distDir: renderer ? distDir : undefined, backendNextEntry }
}

/** 用户的 `electron:dev` 占着的渲染层端口。门的 vite 撞上它就拒绝起。 */
export const USER_DEV_PORT = 5175

/**
 * 门里所有子进程的环境:代理摘掉、新旧两边的钥匙串都换成文件档、服务商换成假的、store 全指临时目录。
 * `devServerUrl` 给了就是 dev 档(主进程 `loadURL` 它),否则吃 `distDir` 那份产物。
 */
export function nextGateEnv({ nextStore, shellStore, distDir, devServerUrl }) {
  const env = withoutProviderKeys(process.env)
  for (const key of Object.keys(env)) if (/^(https?|no|all)_proxy$/i.test(key)) delete env[key]
  // 读系统证书的那条线程会拖住进程退出(gate-backend-next-process 头上那段病历),门里摘掉。
  delete env.NODE_USE_SYSTEM_CA
  return {
    ...env,
    ONETHING_BACKEND_NEXT: '1',
    ONETHING_NEXT_STORE_PATH: nextStore,
    ONETHING_NEXT_TEST_EXTENSIONS: '1',
    // 不让后端一起来就拿门进程环境里的钥匙去厂商那边拉模型列表(门不连真外网);要验列表的门自己开回来。
    ONETHING_NEXT_MODEL_LISTS: 'off',
    // models.dev 那一层资料(模型列表扩展在后台拉的那份 api.json)一律不连真外网;要验它的门把地址换成门自己起的假文件。
    ONETHING_NEXT_MODELS_DEV: 'off',
    ONETHING_NEXT_PROVIDER: 'fake',
    ONETHING_NEXT_MODEL: 'fake-1',
    ONETHING_NEXT_CREDENTIALS_KEYRING: 'file',
    ONETHING_STORE_PATH: shellStore,
    ONETHING_CREDENTIALS_KEYRING: 'file',
    ONETHING_REACT_DEV_SERVER_URL: devServerUrl ?? '',
    ...(distDir && !devServerUrl ? { ONETHING_GATE_DIST: distDir } : {}),
    SHELL: '/bin/sh',
  }
}

export function readNextDiscovery(store) {
  try {
    return JSON.parse(readFileSync(path.join(store, 'run', 'http.json'), 'utf8'))
  } catch {
    return undefined
  }
}

export function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function portConnects(host, port) {
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    const settle = (value) => {
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(500)
    socket.once('connect', () => settle(true))
    socket.once('timeout', () => settle(false))
    socket.once('error', () => settle(false))
  })
}

/** 新后端的一次调用(`POST /api/<契约>/<名字>`,Bearer 取发现文件里的 token)。具名错误照原样抛。 */
export async function nextCall(record, contract, name, body = {}) {
  const response = await fetch(`http://${record.host}:${record.port}/api/${contract}/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${record.token}` },
    body: JSON.stringify(body),
  })
  const answer = await response.json().catch(() => undefined)
  if (!response.ok) throw new Error(`${contract}.${name} HTTP ${response.status}:${JSON.stringify(answer)}`)
  return answer
}

/** 这台门起的一切(收尸单)。 */
export function createGateRun() {
  const run = { dirs: [], children: [], apps: [], stores: [], vites: [], proxies: [] }

  /**
   * 断网用的转发代理(见文件头)。只转 `http://127.0.0.1:<端口>` 的请求(渲染层到新后端就是这一种),别的答 403、
   * `CONNECT` 当场掐。答 `{ port, cut(ms), close() }`;`closeAll()` 收掉它。
   */
  run.startCutProxy = async () => {
    const sockets = new Set()
    let cutUntil = 0
    const track = (socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    }
    const server = http.createServer((req, res) => {
      if (Date.now() < cutUntil) {
        req.socket.destroy()
        return
      }
      let target
      try {
        target = new URL(req.url ?? '')
      } catch {
        res.writeHead(400).end()
        return
      }
      if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') {
        res.writeHead(403).end()
        return
      }
      const headers = { ...req.headers }
      delete headers['proxy-connection']
      const upstream = http.request({ host: target.hostname, port: target.port, method: req.method, path: `${target.pathname}${target.search}`, headers }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(res)
      })
      upstream.on('socket', track)
      upstream.on('error', () => res.destroy())
      req.pipe(upstream)
    })
    server.on('connection', (socket) => {
      if (Date.now() < cutUntil) socket.destroy()
      else track(socket)
    })
    server.on('connect', (_req, socket) => socket.destroy())
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const proxy = {
      port: server.address().port,
      cut: (ms) => {
        cutUntil = Date.now() + ms
        for (const socket of sockets) socket.destroy()
      },
      close: () => new Promise((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      }),
    }
    run.proxies.push(proxy)
    return proxy
  }

  /**
   * dev 档的渲染层:在 `port` 上起一台 vite dev server(配置照用 `vite.config.ts`,只换端口与缓存目录)。
   * 答 `{ url }`;`closeAll()` 收掉它。`port` 是 5175 当场拒绝 —— 那是用户的。
   */
  run.startViteDev = async ({ port, cacheDir }) => {
    if (port === USER_DEV_PORT) throw new Error(`门的 vite 不许用 ${USER_DEV_PORT}(用户的 electron:dev 占着它)`)
    const { createServer } = await import('vite')
    const server = await createServer({
      configFile: path.join(appRoot, 'vite.config.ts'),
      cacheDir,
      server: { port, strictPort: true },
      logLevel: 'warn',
    })
    run.vites.push(server)
    await server.listen()
    return { url: server.resolvedUrls?.local?.[0] ?? `http://127.0.0.1:${port}/` }
  }

  run.tempDir = async (prefix) => {
    const dir = await mkdtemp(path.join(tmpdir(), prefix))
    run.dirs.push(dir)
    return dir
  }

  /**
   * 在临时 store 上起一台**独立的**新后端(系统 node 跑门自己打的 `backend-next.cjs`),给预建数据用;
   * 用完 `stop()`,之后桌面自己拉起它那一台(产品路径)。
   */
  run.startStandaloneBackend = async ({ entry, nextStore, env }) => {
    run.stores.push(nextStore)
    const child = spawn(process.execPath, ['--use-env-proxy', entry, '--store', nextStore], {
      cwd: repoRoot,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    run.children.push(child)
    const stderr = []
    child.stderr.on('data', (chunk) => stderr.push(String(chunk)))
    const record = await waitFor('预建用的新后端写出发现文件并可连', async () => {
      const found = readNextDiscovery(nextStore)
      return found && found.pid === child.pid && (await portConnects(found.host, found.port)) ? found : undefined
    }, 30_000).catch((error) => {
      throw new Error(`${error.message}\n后端 stderr:\n${stderr.join('').slice(-3000)}`)
    })
    const stop = async () => {
      if (child.exitCode !== null || child.signalCode !== null) return
      const exited = new Promise((resolve) => child.once('exit', resolve))
      child.kill('SIGTERM')
      await Promise.race([exited, delay(11_000)])
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    return { child, record, stop }
  }

  /** 拉起桌面(屏外、临时 user-data-dir、CDP 补焦点)。`proxyPort` 给了就让渲染层经门的转发代理出网(断网那一步用)。 */
  run.launchDesktop = async ({ mainEntry, env, userDataDir, proxyPort }) => {
    const proxyArgs = proxyPort ? [`--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>'] : []
    const app = await electron.launch({
      executablePath: electronBinary,
      args: [mainEntry, `--user-data-dir=${userDataDir}`, ...proxyArgs],
      env: { ...env, ONETHING_GATE_HEADLESS: '1', ONETHING_GATE_OFFSCREEN: '1' },
    })
    run.apps.push(app)
    const page = await app.firstWindow()
    const cdp = await app.context().newCDPSession(page)
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    return { app, page, cdp }
  }

  /** 收尸:窗 → 门的 vite → 门的代理 → 预建后端 → 窗拉起的那台后端(只认临时 store 发现文件里的 pid)→ 临时目录。永不抛。 */
  run.closeAll = async () => {
    for (const app of run.apps.splice(0)) await app.close().catch(() => undefined)
    for (const server of run.vites.splice(0)) await server.close().catch(() => undefined)
    for (const proxy of run.proxies.splice(0)) await proxy.close().catch(() => undefined)
    for (const child of run.children.splice(0)) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    }
    for (const store of run.stores) {
      const record = readNextDiscovery(store)
      if (!record?.pid || !pidAlive(record.pid)) continue
      process.kill(record.pid, 'SIGTERM')
      const deadline = Date.now() + 11_000
      while (pidAlive(record.pid) && Date.now() < deadline) await delay(100)
      if (pidAlive(record.pid)) process.kill(record.pid, 'SIGKILL')
    }
    await delay(300)
    for (const dir of run.dirs.splice(0)) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }

  return run
}

/* ── 页面里的几只手(一律 `page.evaluate`,不动真光标)──────────────────────── */

/** 点一个 testid(JS click,与 gate-chat / gate-data 同一手)。 */
export async function clickTestId(page, testId) {
  const clicked = await page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`)
    if (!el) return false
    el.click()
    return true
  }, testId)
  if (!clicked) throw new Error(`点不到:[data-testid="${testId}"] 不在 DOM 里`)
}

export async function hasTestId(page, testId) {
  return page.evaluate((id) => Boolean(document.querySelector(`[data-testid="${id}"]`)), testId)
}

/** 这几条会话的行此刻都在 DOM 里吗。 */
export async function listProviderFamily(page, id) {
  if (await hasTestId(page, `provider-row-${id}`)) return
  await clickTestId(page, 'provider-add-custom')
  await waitFor(`「添加」里有 ${id}`, () => hasTestId(page, `add-provider-row-${id}`), 10_000, 20)
  await clickTestId(page, `add-provider-row-${id}`)
  await waitFor(`左栏多出 ${id}`, () => hasTestId(page, `provider-row-${id}`), 10_000, 20)
}

export async function openEndpointDialog(page) {
  await clickTestId(page, 'provider-add-custom')
  await waitFor('「添加」开了', () => hasTestId(page, 'provider-add-endpoint'), 10_000, 20)
  await clickTestId(page, 'provider-add-endpoint')
}

export async function rowsShown(page, ids) {
  return page.evaluate((list) => list.every((id) => document.querySelector(`[data-testid="session-row-${id}"]`)), ids)
}

/**
 * 这一格在新会话列表里露没露出来(S4-b 笔 5):两种模式(聊天 / 编程)各一张列表、都常驻 DOM,不在场的那一张
 * 没有 `data-shown`。要找的那一行在另一种模式里时,点一下另一格模式(人会这么点)再看。答 `shown` / `switching` / `absent`。
 * 旧树没有模式两格,行也从不在 `inert` 里 —— 恒答 `shown` 或 `absent`。
 */
export async function revealInSessionList(page, testId) {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`)
    if (!el) return 'absent'
    if (!el.closest('[inert], [data-testid^="session-sidebar-list-"]:not([data-shown])')) return 'shown'
    const other = document.querySelector('[data-testid="session-mode-tabs"] [role="radio"][aria-checked="false"]')
    if (!other) return 'absent'
    other.click()
    return 'switching'
  }, testId)
}

export async function ensureOverview(page, probeTestId) {
  await openSidebar(page)
  await waitFor(`会话列表画出 ${probeTestId}`, async () => (await revealInSessionList(page, probeTestId)) === 'shown')
}

/** 在活动那一层的输入框里「打」一段话(落文本 + 一次 input,与 gate-chat 同一手)。 */
export async function typeIntoComposer(page, text) {
  const ok = await page.evaluate((value) => {
    const box = document.querySelector('[data-pane-on] [data-testid="composer-input"]') ?? document.querySelector('[data-testid="composer-input"]')
    if (!box) return false
    box.textContent = value
    box.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  }, text)
  if (!ok) throw new Error('打不进去:[data-testid="composer-input"] 不在 DOM 里')
}

/** 活动那一层的发送键(发送 / 停止两种脸,`data-mode`)。 */
export async function composerMode(page) {
  return page.evaluate(() => {
    const button = document.querySelector('[data-pane-on] [data-testid="composer-send"]') ?? document.querySelector('[data-testid="composer-send"]')
    return button?.getAttribute('data-mode') ?? null
  })
}

export async function clickComposerSend(page) {
  const ok = await page.evaluate(() => {
    const button = document.querySelector('[data-pane-on] [data-testid="composer-send"]') ?? document.querySelector('[data-testid="composer-send"]')
    if (!button) return false
    button.click()
    return true
  })
  if (!ok) throw new Error('点不到发送键')
}

/**
 * 逐帧取样:每一帧记一次「最后一条助手消息的正文长度」与帧间隔,直到 `stop()`。装在点发送之前,
 * 收在发送键翻回「发送」之后 —— 取样窗口只盖流式那一段(门自己的等待不算进产品,壳 CLAUDE.md 判例)。
 * (笔 2 写在 `gate-next-chat.mjs` 里,笔 3 的 `gate-next-chat-layout.mjs` 也要,于是搬到这里共用。)
 */
export async function startFrameSampler(page) {
  await page.evaluate(() => {
    const sampler = { samples: [], gaps: [], frames: 0, running: true, last: performance.now() }
    window.__nextChatSampler = sampler
    const lastAssistant = () => {
      const rows = document.querySelectorAll('[data-pane-on] [data-message-id][data-role="assistant"]')
      const row = rows[rows.length - 1]
      return row ? { id: row.getAttribute('data-message-id'), length: (row.textContent ?? '').length } : { id: null, length: 0 }
    }
    const tick = (now) => {
      if (!sampler.running) return
      sampler.frames += 1
      sampler.gaps.push(now - sampler.last)
      sampler.last = now
      sampler.samples.push(lastAssistant())
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

export async function stopFrameSampler(page) {
  return page.evaluate(() => {
    const sampler = window.__nextChatSampler
    sampler.running = false
    const gaps = sampler.gaps.slice(1)
    return {
      frames: sampler.frames,
      samples: sampler.samples,
      maxGap: gaps.length ? Math.max(...gaps) : 0,
      longFrames: gaps.filter((gap) => gap >= 50).length,
    }
  })
}

/** 活动那一层的消息树:按 DOM 序取 (id, role, 正文)。停靠着的会话不算(`[data-pane-on]` 前缀,gate-chat 同判)。 */
export function readPaneMessages(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-pane-on] [data-message-id]')).map((el) => ({
      id: el.getAttribute('data-message-id'),
      role: el.getAttribute('data-role'),
      text: el.textContent ?? '',
    })),
  )
}
