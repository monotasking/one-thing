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
 *    `ONETHING_NEXT_PROVIDER=fake`、`ONETHING_NEXT_CREDENTIALS_KEYRING=file`;壳自己那几样(CDP 旗文件、日志)的
 *    `ONETHING_STORE_PATH` 也指临时目录(旧钥匙串同样 `file`);代理变量摘掉;
 *  · **不抢用户的机器**:屏外档(`ONETHING_GATE_HEADLESS` + `ONETHING_GATE_OFFSCREEN`,不抢焦点、不被 1Hz 节流)、
 *    临时 `--user-data-dir`、CDP 补焦点;不起 vite dev server(不碰 5175);输入一律 `page.evaluate` / CDP;
 *  · **收尸**:`closeAll()` 收掉这里起的每一个进程(窗、预建用的后端、窗拉起的那台后端 —— 只认临时 store
 *    发现文件里的 pid),删掉临时目录。不碰任何别人的进程。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import electronBinary from 'electron'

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
 * (上一趟打过、这一趟不想再等)。答 `{ mainEntry, distDir, backendNextEntry }`。
 */
export function prepareArtifacts({ buildDir, build = true }) {
  const app = path.join(buildDir, 'app')
  const distDir = path.join(app, 'dist')
  const electronDir = path.join(app, 'dist-electron')
  if (build) {
    mkdirSync(app, { recursive: true })
    runStep('渲染层 → 门的构建目录(vite build)', process.execPath, [path.join(appRoot, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', distDir, '--emptyOutDir'])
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
  for (const file of [mainEntry, backendNextEntry, path.join(distDir, 'index.html')]) {
    if (!existsSync(file)) throw new Error(`门的产物不在:${file}(去掉 --no-build 重打一份)`)
  }
  return { mainEntry, distDir, backendNextEntry }
}

/** 门里所有子进程的环境:代理摘掉、新旧两边的钥匙串都换成文件档、服务商换成假的、store 全指临时目录。 */
export function nextGateEnv({ nextStore, shellStore, distDir }) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^(https?|no|all)_proxy$/i.test(key)) delete env[key]
  // 读系统证书的那条线程会拖住进程退出(gate-backend-next-process 头上那段病历),门里摘掉。
  delete env.NODE_USE_SYSTEM_CA
  return {
    ...env,
    ONETHING_BACKEND_NEXT: '1',
    ONETHING_NEXT_STORE_PATH: nextStore,
    ONETHING_NEXT_PROVIDER: 'fake',
    ONETHING_NEXT_MODEL: 'fake-1',
    ONETHING_NEXT_CREDENTIALS_KEYRING: 'file',
    ONETHING_STORE_PATH: shellStore,
    ONETHING_CREDENTIALS_KEYRING: 'file',
    ONETHING_REACT_DEV_SERVER_URL: '',
    ...(distDir ? { ONETHING_GATE_DIST: distDir } : {}),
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
  const run = { dirs: [], children: [], apps: [], stores: [] }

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

  /** 拉起桌面(屏外、临时 user-data-dir、CDP 补焦点)。 */
  run.launchDesktop = async ({ mainEntry, env, userDataDir }) => {
    const app = await electron.launch({
      executablePath: electronBinary,
      args: [mainEntry, `--user-data-dir=${userDataDir}`],
      env: { ...env, ONETHING_GATE_HEADLESS: '1', ONETHING_GATE_OFFSCREEN: '1' },
    })
    run.apps.push(app)
    const page = await app.firstWindow()
    const cdp = await app.context().newCDPSession(page)
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    return { app, page, cdp }
  }

  /** 收尸:窗 → 预建后端 → 窗拉起的那台后端(只认临时 store 发现文件里的 pid)→ 临时目录。永不抛。 */
  run.closeAll = async () => {
    for (const app of run.apps.splice(0)) await app.close().catch(() => undefined)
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
