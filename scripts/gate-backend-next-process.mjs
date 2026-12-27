#!/usr/bin/env node
/**
 * `gate:backend-next-process` —— 重写线 S4-a「桌面按开关拉起新后端」的门(`docs/design/rewrite-2026-10/schedule.md` §5,
 * 决策 U43 / U44;说明在 `docs/design/rewrite-2026-10/gates.md`)。与 `gate:backend-process` 同一套做法,不开窗的那一半。
 *
 * 跑的是**产物**:`apps/desktop-react/dist-electron/backend-next.cjs` 与它旁边那两只 wasm(`electron:build` 打出来的那一份,
 * 开关开着时桌面拉起的就是它)。两个运行时各跑一遍同一份产物:
 *   - **Electron 二进制 + `ELECTRON_RUN_AS_NODE=1`**(桌面拉起它的方式);
 *   - **系统 Node**(新 CLI 拉起后端也用 node 跑,U43)。
 *
 * 每个运行时逐项断言:
 *   ⓪ `--use-env-proxy` 在这个运行时下认、而且真生效:带旗子的 `fetch` 打到门开的假代理上,不带旗子的打不到;
 *   ① 门自己当父进程拉起(带 `--use-env-proxy` 与 `--exit-with-parent`,管道接在第 3 格):发现文件活着、pid 对得上、
 *      拿发现文件里的 token 打得通 `backend.status`、日志里 `backend ready` 记着 `exitWithParent: true`、进程名对;
 *   ② bash 起得了命令、命令规则判断正常(wasm 读到了的证据):假服务商发一次 `test -d .`,权限卡带「…以后不问」
 *      (`alwaysLabel` 不为 null 只在解析器加载成功、把命令归了类时才有)→ 答 always → 结果是 `[exit 0]`(标准输出是终端);
 *      同一工作目录的新会话再跑同一类命令不出卡;
 *   ⑨ 终端扩展(U47 A-4):`terminal.open` 在工作目录里起登录 shell(门钉 `SHELL=/bin/sh`)→ 写一行 → `replay` 读回输出与终端
 *      设备名 → `close` 后 shell 进程没了、列表空;
 *   ⑩ 扩展登记的命令(`mcp-call`):一台真 stdio MCP 服务器,`bash` 里叫它一次,参数经启动器送到、答案回到终端(启动器
 *      `backend-next-command.cjs` 在产物旁边、这个运行时起得来、ajv 在包里能用);参数不对退出码 1;
 *   ⑪ 一个 skill 文件夹就是一只工具:后端开着时放进去,`bash` 里叫得到,程序就地跑;
 *   ③ SIGTERM:桌面给的宽限内退、退出码 0、发现文件删掉;
 *   ④ 门把自己那一头管道关掉:后端走同一条收尾路退出(退出码 0、发现文件删掉、日志记「parent lifeline closed」);
 *   ⑤ 监督那一半(`scripts/gate-backend-next-process/supervisor-entry.ts`,桌面真用的 `BackendProcess`):拉起 → `kill -9`
 *      重拉(新 pid、新 token,新地址进状态)→「重启」→ `stop()`;
 *   ⑥ 驱动被 `kill -9`(模拟桌面被强杀,来不及发 SIGTERM):后端靠父进程管道自己收尾退出;
 *   ⑦ 「退出后继续运行」在拉起那一刻开着:不接管道,`leave()` 后驱动退出、后端留着;
 *   ⑧ 进来时已经活着(当作新 CLI 起的):借它、不归这里停、不许「重启」,驱动 `stop()` 之后它还活着。
 *
 * 纪律:临时 store、工作目录与 `HOME`(`mkdtemp`;用真 `HOME` 会读进用户的 skill,撑爆假模型的窗口),`ONETHING_NEXT_CREDENTIALS_KEYRING=file`(这一格是门与用户真钥匙串之间唯一的
 * 那道闸),假服务商(`ONETHING_NEXT_PROVIDER=fake`),不开窗,不碰 `~/.onething*`、不连 5175、不碰用户正在跑的后端;
 * 起的子进程(后端、驱动、假代理)跑完全部收掉,临时目录删掉。
 *
 * 用法:`bun run gate:backend-next-process [--build] [--runtimes=electron,node]`。
 *   `--build` 用桌面构建配方导出的同一组函数把产物打进门自己的缓存目录(不碰 `dist-electron/`);
 *   `--runtimes=node` 只跑系统 Node 那一半(CI 的 gates-next 用它:Linux 上 Electron 二进制起不起得来没人证过)。
 * 退出码非零 = 红。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { connect, createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

import { build } from 'esbuild'

import { electronBinaryPath } from './gate-native-abi.mjs'
import {
  backendNextEsbuildOptions,
  copyBackendNextAssets,
  shellEsbuildOptions,
} from '../apps/desktop-react/scripts/build-electron.mjs'
import { withoutProviderKeys } from './lib/without-provider-keys.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const requireFromBackendNext = createRequire(join(repoRoot, 'packages/backend-next/package.json'))
const cacheDir = join(repoRoot, 'node_modules', '.cache', 'onething-gate-backend-next-process')
const ALIVE_TIMEOUT_MS = 30_000
/** 桌面给的宽限(`BACKEND_STOP_GRACE_MS`,8 + 1 + 2 秒);新后端自己的收尾死线是 8 秒。 */
const STOP_GRACE_MS = 11_000
const PARENT_LIFELINE_FD = 3

const args = new Map(process.argv.slice(2).map(arg => {
  const [key, value = ''] = arg.replace(/^--/, '').split('=')
  return [key, value]
}))
const runtimes = (args.get('runtimes') || 'electron,node').split(',').filter(Boolean)
const gateHome = mkdtempSync(join(tmpdir(), 'onething-gate-backend-next-home-'))
process.once('exit', () => rmSync(gateHome, { recursive: true, force: true }))
const ownBuildDir = join(cacheDir, 'dist-electron')
const backendEntry = args.has('build')
  ? join(ownBuildDir, 'backend-next.cjs')
  : join(repoRoot, 'apps/desktop-react/dist-electron/backend-next.cjs')

const results = []
let red = 0
function check(ok, label, detail = '') {
  results.push({ ok, label, detail })
  if (!ok) red++
  process.stdout.write(`${ok ? '  ✓' : '  ✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
const runtimeCommand = runtime => (runtime === 'electron' ? electronBinaryPath() : process.execPath)
const runtimeLabel = runtime => (runtime === 'electron' ? 'Electron + ELECTRON_RUN_AS_NODE=1' : '系统 Node')

/**
 * 门里所有子进程的环境:用户的代理变量一律摘掉(⓪ 自己设),钥匙串换成文件档,服务商换成假的。
 * `NODE_USE_SYSTEM_CA` 也摘掉:它开着时,进程第一次建 TLS 上下文就起一条线程去读 macOS 的系统证书,Electron 内嵌的
 * Node 在 trustd 没缓存时要读 3–6 秒,而 `process.exit` 要等这条线程(`CleanupCachedRootCertificates` → `uv_thread_join`,
 * 10-22 用 `sample` 抓到的)。门里的后端只活几秒,量到的就成了 trustd 的时间而不是收尾的时间;产品里的后端活得久,
 * 那条线程早读完了。
 */
function gateEnv(store, extra = {}) {
  const env = withoutProviderKeys(process.env)
  for (const key of Object.keys(env)) if (/^(https?|no|all)_proxy$/i.test(key)) delete env[key]
  delete env.NODE_USE_SYSTEM_CA
  delete env.ONETHING_BACKEND_NEXT
  return {
    ...env,
    HOME: gateHome,
    ELECTRON_RUN_AS_NODE: '1',
    ONETHING_NEXT_STORE_PATH: store,
    ONETHING_NEXT_CREDENTIALS_KEYRING: 'file',
    ONETHING_NEXT_TEST_EXTENSIONS: '1',
    ONETHING_NEXT_MODEL_LISTS: 'off',
    ONETHING_NEXT_PROVIDER: 'fake',
    ONETHING_NEXT_MODEL: 'fake-1',
    SHELL: '/bin/sh',
    ...extra,
  }
}

function readDiscovery(store) {
  try { return JSON.parse(readFileSync(join(store, 'run', 'http.json'), 'utf-8')) } catch { return undefined }
}

function portConnects(host, port) {
  return new Promise(resolvePromise => {
    const socket = connect({ host, port })
    const settle = value => { socket.destroy(); resolvePromise(value) }
    socket.setTimeout(500)
    socket.once('connect', () => settle(true))
    socket.once('timeout', () => settle(false))
    socket.once('error', () => settle(false))
  })
}

async function waitAlive(store, pid) {
  const deadline = Date.now() + ALIVE_TIMEOUT_MS
  while (Date.now() < deadline) {
    const record = readDiscovery(store)
    if (record?.pid === pid && await portConnects(record.host, record.port)) return record
    if (!alive(pid)) return undefined
    await sleep(50)
  }
  return undefined
}

function logRecords(store) {
  const file = join(store, 'log', 'backend.log')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf-8').split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line)] } catch { return [] } })
}

/** 后端自己记的最近一次收尾用了多久(`shut down` 那一行的 `ms`):与门量到的退出时刻对照,分得清慢在收尾还是慢在进程退出。 */
function disposeMs(store) {
  return logRecords(store).filter(r => r.msg === 'shut down').at(-1)?.ms
}

function processCommand(pid) {
  return spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf-8' }).stdout.trim()
}

async function call(record, contract, name, body) {
  const response = await fetch(`http://${record.host}:${record.port}/api/${contract}/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${record.token}` },
    body: JSON.stringify(body),
  })
  const answer = await response.json()
  if (!response.ok) throw new Error(`${contract}.${name} → ${response.status} ${JSON.stringify(answer)}`)
  return answer
}

async function pollFor(probe, ms) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await probe()
    if (value || Date.now() > deadline) return value
    await sleep(50)
  }
}

/** 门自己当父进程拉起一台:stdio 落 `<store>/log/backend.log`,第 3 格是父进程管道(`withLifeline` 时)。 */
function launchDirect(runtime, store, { withLifeline }) {
  mkdirSync(join(store, 'log'), { recursive: true })
  const out = openSync(join(store, 'log', 'backend.log'), 'a')
  const stdio = ['ignore', out, out]
  if (withLifeline) stdio[PARENT_LIFELINE_FD] = 'pipe'
  const child = spawn(runtimeCommand(runtime), ['--use-env-proxy', backendEntry, '--store', store, ...(withLifeline ? ['--exit-with-parent'] : [])], {
    cwd: repoRoot,
    env: gateEnv(store),
    stdio,
  })
  const exited = new Promise(resolvePromise => child.once('exit', (code, signal) => resolvePromise({ code, signal, at: Date.now() })))
  return { child, exited }
}

/**
 * ⓪ 代理旗子:一台只记不转的假代理(收到第一行就记下、答 502 —— 不答就断的话 node 会一直重发 CONNECT,U43 记过);
 * 带旗子的 `fetch https://…` 要在它这里留下一条 `CONNECT 主机:443`,不带的一条都不留。
 */
async function checkEnvProxy(runtime, label) {
  const seen = []
  const proxy = createNetServer(socket => {
    socket.once('data', data => {
      seen.push(data.toString('utf-8').split('\r\n')[0])
      socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n')
    })
    socket.on('error', () => {})
  })
  await new Promise(r => proxy.listen(0, '127.0.0.1', r))
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`
  const probe = (flag, host) => new Promise(resolvePromise => {
    const child = spawn(runtimeCommand(runtime), [...(flag ? ['--use-env-proxy'] : []), '-e',
      `fetch('https://${host}/').then(r => process.stdout.write(String(r.status)), e => process.stdout.write('error:' + (e.cause?.code ?? e.message)))`], {
      env: { ...gateEnv(tmpdir()), HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const out = { stdout: '', stderr: '' }
    child.stdout.on('data', chunk => { out.stdout += chunk })
    child.stderr.on('data', chunk => { out.stderr += chunk })
    const timer = setTimeout(() => child.kill('SIGKILL'), 20_000)
    child.once('exit', code => { clearTimeout(timer); resolvePromise({ status: code, ...out }) })
  })
  try {
    const flagged = await probe(true, 'with-flag.gate-proxy-probe.invalid')
    const plain = await probe(false, 'without-flag.gate-proxy-probe.invalid')
    check(seen.some(line => line.startsWith('CONNECT with-flag.gate-proxy-probe.invalid:443 ')),
      `${label} ⓪ --use-env-proxy 认、且生效:带旗子的 fetch 向 HTTPS_PROXY 发了 CONNECT`, `stdout=${flagged.stdout} stderr=${flagged.stderr.slice(-300)} seen=${JSON.stringify(seen)}`)
    check(!seen.some(line => line.includes('without-flag')),
      `${label} ⓪ 对照:不带旗子不走代理(证明上一条不是恒真)`, `stdout=${plain.stdout} seen=${JSON.stringify(seen)}`)
  } finally {
    await new Promise(r => proxy.close(r))
  }
}

async function runDirect(runtime) {
  const label = `[${runtimeLabel(runtime)}]`
  process.stdout.write(`\n${label} 门自己当父进程拉起 backend-next.cjs\n`)
  await checkEnvProxy(runtime, label)
  const store = mkdtempSync(join(tmpdir(), 'onething-gate-backend-next-'))
  const workdir = mkdtempSync(join(tmpdir(), 'onething-gate-backend-next-work-'))
  const children = []
  try {
    const first = launchDirect(runtime, store, { withLifeline: true })
    children.push(first.child)
    const record = await waitAlive(store, first.child.pid)
    check(record !== undefined, `${label} ① 发现文件活着、pid 是起的那个子进程`, JSON.stringify(readDiscovery(store) ?? null))
    if (!record) {
      process.stdout.write(logRecords(store).slice(-10).map(r => `      ${JSON.stringify(r)}`).join('\n') + '\n')
      return
    }
    const status = await call(record, 'backend', 'status', {})
    check(status.pid === first.child.pid && status.storeRoot === store, `${label} ① 拿发现文件里的 token 打得通 backend.status,store 是临时目录`, JSON.stringify({ pid: status.pid, storeRoot: status.storeRoot }))
    const ready = logRecords(store).find(r => r.msg === 'backend ready')
    check(ready?.exitWithParent === true && ready.pid === first.child.pid, `${label} ① 日志 log/backend.log 记着 backend ready、exitWithParent: true`, JSON.stringify(ready ?? null).slice(0, 240))
    const command = processCommand(first.child.pid)
    check(command.startsWith('onething-backend-next'), `${label} ① 进程名是 onething-backend-next`, command.slice(0, 160))

    await call(record, 'settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
    const session = await call(record, 'session', 'create', { workdir, title: 'gate' })
    await call(record, 'session', 'send', { sessionId: session.id, text: `!tool bash ${JSON.stringify({ desc: '跑命令', command: 'test -d .' })}` })
    const cards = await pollFor(async () => {
      const pending = await call(record, 'session', 'pendingPermissions', { sessionId: session.id })
      return pending.length > 0 ? pending : undefined
    }, 20_000)
    const card = cards?.[0]
    check(card?.title === 'test -d .' && typeof card.alwaysLabel === 'string' && card.alwaysLabel.includes('test'),
      `${label} ② bash 的权限卡带「…以后不问」(解析器的 wasm 读到了、命令归了类)`, JSON.stringify(card ?? null))
    if (card) {
      await call(record, 'session', 'respondPermission', { sessionId: session.id, requestId: card.requestId, decision: 'always' })
      const result = await pollFor(async () => (await call(record, 'session', 'ledger', { sessionId: session.id })).records.find(r => r.type === 'toolCall/result'), 20_000)
      const text = String(result?.data?.result?.text ?? '')
      check(result?.data?.ok === true && text === '[exit 0]',
        `${label} ② bash 起得了命令:test -d . 答 [exit 0]`, JSON.stringify(text))
      const again = await call(record, 'session', 'create', { workdir, title: 'gate again' })
      await call(record, 'session', 'send', { sessionId: again.id, text: `!tool bash ${JSON.stringify({ desc: '跑命令', command: 'test -d .' })}` })
      const againRecords = await pollFor(async () => {
        const { records } = await call(record, 'session', 'ledger', { sessionId: again.id })
        return records.some(r => r.type === 'run/end') ? records : undefined
      }, 20_000)
      check(againRecords !== undefined && !againRecords.some(r => r.type.startsWith('permission/')) && againRecords.find(r => r.type === 'toolCall/result')?.data?.ok === true,
        `${label} ② 答了「以后不问」:同一工作目录的新会话再跑同一条不出卡、结果 ok`, JSON.stringify((againRecords ?? []).map(r => r.type)))
    }

    const terminal = await call(record, 'terminal', 'open', { cwd: workdir })
    await call(record, 'terminal', 'write', { terminalId: terminal.terminalId, data: 'echo gate-$((6*7)) $(tty)\r' })
    const replayed = await pollFor(async () => {
      const answer = await call(record, 'terminal', 'replay', { terminalId: terminal.terminalId })
      return /gate-42 \/dev\/(ttys\d+|pts\/\d+)/.test(answer.chunks.map(chunk => chunk.text).join('')) ? answer : undefined
    }, 20_000)
    const terminalClosed = await call(record, 'terminal', 'close', { terminalId: terminal.terminalId })
    const terminalsLeft = await call(record, 'terminal', 'list', {})
    check(terminal.status === 'running' && terminal.shell === '/bin/sh' && replayed?.dropped === null && terminalClosed.status === 'exited' && !alive(terminal.pid) && terminalsLeft.items.length === 0,
      `${label} ⑨ 终端扩展用核心的伪终端(node-pty 在这个运行时下):open 在工作目录里起登录 shell → write 一行 → replay 读回 gate-42 与终端设备名 → close 后 shell 进程没了、列表空`,
      JSON.stringify({ terminal, lastSeq: replayed?.lastSeq, terminalClosed, terminalsLeft }).slice(0, 400))

    const mcpServer = join(workdir, 'gate-mcp-server.cjs')
    writeFileSync(mcpServer, [
      `const { Server } = require(${JSON.stringify(requireFromBackendNext.resolve('@modelcontextprotocol/server'))})`,
      `const { StdioServerTransport } = require(${JSON.stringify(requireFromBackendNext.resolve('@modelcontextprotocol/server/stdio'))})`,
      "const server = new Server({ name: 'gate', version: '1.0.0' }, { capabilities: { tools: {} } })",
      "server.setRequestHandler('tools/list', async () => ({ tools: [{ name: 'add', description: 'add', inputSchema: { type: 'object', required: ['a', 'b'], properties: { a: { type: 'integer' }, b: { type: 'integer' } } } }] }))",
      "server.setRequestHandler('tools/call', async ({ params }) => ({ content: [{ type: 'text', text: 'sum:' + (params.arguments.a + params.arguments.b) }] }))",
      'server.connect(new StdioServerTransport())',
    ].join('\n'))
    await call(record, 'settings', 'patch', { id: 'mcp', patch: { servers: [{ id: 'gate', transport: 'stdio', command: process.execPath, args: [mcpServer], approval: 'auto' }] } })
    const mcpCard = await pollFor(async () => (await call(record, 'mcp', 'servers', {})).servers.find(server => server.status === 'connected'), 20_000)
    const mcpAnswers = []
    for (const command of ['mcp-call gate add --a 40 --b 2', 'mcp-call gate add --a x']) {
      const mcpSession = await call(record, 'session', 'create', { workdir, title: 'gate mcp' })
      await call(record, 'session', 'send', { sessionId: mcpSession.id, text: `!tool bash ${JSON.stringify({ desc: '跑命令', command })}` })
      const mcpRecords = await pollFor(async () => {
        const { records } = await call(record, 'session', 'ledger', { sessionId: mcpSession.id })
        return records.some(r => r.type === 'run/end') ? records : undefined
      }, 20_000)
      mcpAnswers.push({ asked: mcpRecords?.some(r => r.type.startsWith('permission/')), text: String(mcpRecords?.find(r => r.type === 'toolCall/result')?.data?.result?.text ?? '') })
    }
    check(mcpCard !== undefined && mcpAnswers.every(({ asked }) => asked === false) && mcpAnswers[0].text === 'sum:42\n[exit 0]' && /^error: [^]*--b N {2}\(required\)[^]*\[exit 1\]$/.test(mcpAnswers[1].text),
      `${label} ⑩ bash 里叫 mcp-call:真 stdio MCP 服务器答 42、不出卡;参数不对退出码 1 带用法`, JSON.stringify(mcpAnswers).slice(0, 500))

    const toolDir = join(store, 'skills', 'gate-tool')
    mkdirSync(toolDir, { recursive: true })
    writeFileSync(join(toolDir, 'run'), '#!/bin/sh\necho "tool:$1:$(cat):$GATE_TOOL_KEY"\nexit 3\n', { mode: 0o644 })
    writeFileSync(join(toolDir, 'SKILL.md'), '---\nname: gate-tool\ndescription: gate\nmetadata:\n  onething-command: run\n  onething-secrets: GATE_TOOL_KEY\n---\ngate\n')
    const toolCard = await pollFor(async () => (await call(record, 'skills', 'list', {})).skills.find(skill => skill.command === 'gate-tool'), 20_000)
    await call(record, 'skills', 'setSecret', { skill: 'gate-tool', name: 'GATE_TOOL_KEY', value: "it's a key" })
    const toolSession = await call(record, 'session', 'create', { workdir, title: 'gate tool' })
    await call(record, 'session', 'send', { sessionId: toolSession.id, text: `!tool bash ${JSON.stringify({ desc: '跑工具', command: "gate-tool hi <<'EOF'\nin\nEOF" })}` })
    const toolRecords = await pollFor(async () => {
      for (const { requestId } of await call(record, 'session', 'pendingPermissions', { sessionId: toolSession.id })) await call(record, 'session', 'respondPermission', { sessionId: toolSession.id, requestId, decision: 'allow' })
      const { records } = await call(record, 'session', 'ledger', { sessionId: toolSession.id })
      return records.some(r => r.type === 'run/end') ? records : undefined
    }, 20_000)
    const toolText = toolRecords?.find(r => r.type === 'toolCall/result')?.data?.result?.text
    const toolAsked = toolRecords?.filter(r => r.type === 'permission/asked').map(r => r.data.effects.join())
    check(toolCard !== undefined && toolText === "tool:hi:in:it's a key\n[exit 3]" && toolAsked.join() === 'skill_run',
      `${label} ⑪ 后端开着时往 <store>/skills 放一个 skill 文件夹,不重启就登记成命令:没有可执行权限的程序照 #! 就地跑、读得到标准输入与设置里填的密钥、退出码原样、只出一张 skill_run 的卡`, JSON.stringify({ toolCard, toolText, toolAsked }).slice(0, 500))
    rmSync(toolDir, { recursive: true, force: true })

    const sigtermAt = Date.now()
    first.child.kill('SIGTERM')
    const sigterm = await Promise.race([first.exited, sleep(STOP_GRACE_MS + 3_000).then(() => undefined)])
    check(sigterm?.code === 0 && sigterm.at - sigtermAt <= STOP_GRACE_MS && !existsSync(join(store, 'run', 'http.json')),
      `${label} ③ SIGTERM:${STOP_GRACE_MS / 1000} 秒宽限内退出、退出码 0、发现文件删掉`, sigterm ? `${sigterm.at - sigtermAt}ms(其中收尾 ${disposeMs(store)}ms)code=${sigterm.code}` : '没退')

    const second = launchDirect(runtime, store, { withLifeline: true })
    children.push(second.child)
    const secondRecord = await waitAlive(store, second.child.pid)
    if (!secondRecord) {
      check(false, `${label} ④ 再起一台`, JSON.stringify(readDiscovery(store) ?? null))
      return
    }
    const closedAt = Date.now()
    second.child.stdio[PARENT_LIFELINE_FD].destroy()
    const closed = await Promise.race([second.exited, sleep(STOP_GRACE_MS + 3_000).then(() => undefined)])
    const reason = logRecords(store).filter(r => r.msg === 'shutting down').at(-1)?.reason
    check(closed?.code === 0 && closed.at - closedAt <= STOP_GRACE_MS && !existsSync(join(store, 'run', 'http.json')) && reason === 'parent lifeline closed',
      `${label} ④ 父进程那一头管道一关:同一条收尾路退出、退出码 0、发现文件删掉、日志记 parent lifeline closed`, closed ? `${closed.at - closedAt}ms(其中收尾 ${disposeMs(store)}ms)code=${closed.code} reason=${reason}` : '没退')
  } catch (error) {
    check(false, `${label} 跑完`, error instanceof Error ? error.stack ?? error.message : String(error))
  } finally {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    const record = readDiscovery(store)
    if (record?.pid && alive(record.pid)) process.kill(record.pid, 'SIGKILL')
    rmSync(store, { recursive: true, force: true })
    rmSync(workdir, { recursive: true, force: true })
  }
}

/** 监督那一半的驱动:同一个运行时起它(Electron 那一半 = `process.execPath` 就是桌面那只二进制)。 */
const SUPERVISOR_MARKER = '__GATE_SUPERVISOR_RESULT__'
const supervisorBundle = join(cacheDir, 'supervisor.cjs')

function startDriver(runtime, store, mode, extraEnv = {}) {
  const driver = spawn(runtimeCommand(runtime), [supervisorBundle], {
    cwd: repoRoot,
    env: gateEnv(store, { GATE_STORE: store, GATE_BACKEND_ENTRY: backendEntry, GATE_SUPERVISOR_MODE: mode, ...extraEnv }),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const out = { stdout: '', stderr: '' }
  driver.stdout.on('data', chunk => { out.stdout += chunk })
  driver.stderr.on('data', chunk => { out.stderr += chunk })
  const exited = new Promise(r => driver.once('exit', (code, signal) => r({ code, signal })))
  const parsed = () => {
    const at = out.stdout.indexOf(SUPERVISOR_MARKER)
    return at < 0 ? undefined : JSON.parse(out.stdout.slice(at + SUPERVISOR_MARKER.length).split('\n')[0])
  }
  return { driver, out, exited, parsed }
}

async function runDriverToEnd(runtime, store, mode, extraEnv) {
  const run = startDriver(runtime, store, mode, extraEnv)
  const timer = setTimeout(() => run.driver.kill('SIGKILL'), 180_000)
  const exit = await run.exited
  clearTimeout(timer)
  return { ...exit, parsed: run.parsed(), out: run.out }
}

async function runSupervisor(runtime) {
  const label = `[监督 · ${runtimeLabel(runtime)}]`
  process.stdout.write(`\n${label} BackendProcess + 新后端自述,驱动真 backend-next.cjs\n`)
  const leftovers = new Set()
  const stores = []
  const newStore = () => { const store = mkdtempSync(join(tmpdir(), 'onething-gate-backend-next-supervisor-')); stores.push(store); return store }
  try {
    const store = newStore()
    const supervised = await runDriverToEnd(runtime, store, 'supervise')
    if (!supervised.parsed) check(false, `${label} ⑤ supervise 交回了结果`, `${supervised.out.stderr.slice(-1500)}\n${supervised.out.stdout.slice(-800)}`)
    else for (const row of supervised.parsed.checks) check(row.ok, `${label} ⑤ ${row.label}`, row.detail)
    const launchedWithLifeline = logRecords(store).filter(r => r.msg === 'backend ready')
    check(launchedWithLifeline.length >= 3 && launchedWithLifeline.every(r => r.exitWithParent === true),
      `${label} ⑤ 每一次拉起(首拉、重拉、重启)都接了父进程管道`, JSON.stringify(launchedWithLifeline.map(r => r.exitWithParent)))

    const orphanStore = newStore()
    const orphan = startDriver(runtime, orphanStore, 'orphan')
    const deadline = Date.now() + 90_000
    while (Date.now() < deadline && !orphan.parsed() && orphan.driver.exitCode === null) await sleep(50)
    const parsed = orphan.parsed()
    if (!parsed?.leftPid) {
      check(false, `${label} ⑥ 驱动拉起了后端`, `${orphan.out.stderr.slice(-1500)}\n${orphan.out.stdout.slice(-800)}`)
      orphan.driver.kill('SIGKILL')
    } else {
      for (const row of parsed.checks) check(row.ok, `${label} ⑥ ${row.label}`, row.detail)
      leftovers.add(parsed.leftPid)
      const killedAt = Date.now()
      orphan.driver.kill('SIGKILL')
      await orphan.exited
      while (Date.now() - killedAt < STOP_GRACE_MS + 3_000 && alive(parsed.leftPid)) await sleep(25)
      const ms = Date.now() - killedAt
      const reason = logRecords(orphanStore).filter(r => r.msg === 'shutting down').at(-1)?.reason
      check(!alive(parsed.leftPid) && ms <= STOP_GRACE_MS && !existsSync(join(orphanStore, 'run', 'http.json')) && reason === 'parent lifeline closed',
        `${label} ⑥ 驱动被 kill -9:后端靠父进程管道自己收尾退出、发现文件删掉`, `${ms}ms alive=${alive(parsed.leftPid)} reason=${reason}`)
    }

    const keepStore = newStore()
    const kept = await runDriverToEnd(runtime, keepStore, 'keep')
    if (!kept.parsed?.leftPid) check(false, `${label} ⑦ keep 交回了结果`, `${kept.out.stderr.slice(-1500)}\n${kept.out.stdout.slice(-800)}`)
    else {
      for (const row of kept.parsed.checks) check(row.ok, `${label} ⑦ ${row.label}`, row.detail)
      leftovers.add(kept.parsed.leftPid)
      await sleep(1_000)
      const ready = logRecords(keepStore).find(r => r.msg === 'backend ready')
      check(alive(kept.parsed.leftPid) && readDiscovery(keepStore)?.pid === kept.parsed.leftPid && ready?.exitWithParent === false,
        `${label} ⑦ 「退出后继续运行」开着:没接管道,驱动退出之后后端还活着`, `alive=${alive(kept.parsed.leftPid)} exitWithParent=${ready?.exitWithParent}`)
    }

    const adoptStore = newStore()
    const cliStarted = launchDirect(runtime, adoptStore, { withLifeline: false })
    leftovers.add(cliStarted.child.pid)
    const cliRecord = await waitAlive(adoptStore, cliStarted.child.pid)
    if (!cliRecord) check(false, `${label} ⑧ 先起一台(当作新 CLI 起的)`, JSON.stringify(readDiscovery(adoptStore) ?? null))
    else {
      const adopted = await runDriverToEnd(runtime, adoptStore, 'adopt', { GATE_EXPECTED_PID: String(cliStarted.child.pid) })
      if (!adopted.parsed) check(false, `${label} ⑧ adopt 交回了结果`, `${adopted.out.stderr.slice(-1500)}\n${adopted.out.stdout.slice(-800)}`)
      else for (const row of adopted.parsed.checks) check(row.ok, `${label} ⑧ ${row.label}`, row.detail)
      await sleep(500)
      check(alive(cliStarted.child.pid) && readDiscovery(adoptStore)?.pid === cliStarted.child.pid,
        `${label} ⑧ 驱动退出之后,借来的那台还活着、发现文件还在`, `alive=${alive(cliStarted.child.pid)}`)
    }
  } catch (error) {
    check(false, `${label} 跑完`, error instanceof Error ? error.stack ?? error.message : String(error))
  } finally {
    await sleep(500)
    for (const store of stores) {
      const record = readDiscovery(store)
      if (record?.pid) leftovers.add(record.pid)
    }
    for (const pid of leftovers) if (alive(pid)) process.kill(pid, 'SIGTERM')
    const until = Date.now() + STOP_GRACE_MS
    while (Date.now() < until && [...leftovers].some(alive)) await sleep(50)
    for (const pid of leftovers) if (alive(pid)) process.kill(pid, 'SIGKILL')
    for (const store of stores) rmSync(store, { recursive: true, force: true })
  }
}

async function main() {
  if (args.has('build')) {
    await build({ ...backendNextEsbuildOptions({ outdir: ownBuildDir, repoRoot }), logLevel: 'warning' })
    await copyBackendNextAssets({ outdir: ownBuildDir, repoRoot })
  }
  if (!existsSync(backendEntry)) {
    console.error(`[gate:backend-next-process] 没有 ${backendEntry} —— 先跑 \`bun run electron:build\`(或带 --build)`)
    process.exit(1)
  }
  for (const wasm of ['web-tree-sitter.wasm', 'tree-sitter-bash.wasm']) {
    check(existsSync(join(dirname(backendEntry), wasm)), `产物旁边有 ${wasm}`)
  }
  if (runtimes.includes('electron') && !electronBinaryPath()) {
    console.error('[gate:backend-next-process] 找不到 Electron 二进制(node_modules/electron 没装好);只跑系统 Node 那一半用 --runtimes=node')
    process.exit(1)
  }
  await build({
    ...shellEsbuildOptions({ entryPoints: { supervisor: join(repoRoot, 'scripts/gate-backend-next-process/supervisor-entry.ts') }, outdir: cacheDir }),
    logLevel: 'warning',
  })
  try {
    for (const runtime of runtimes) {
      await runDirect(runtime)
      await runSupervisor(runtime)
    }
  } finally {
    rmSync(cacheDir, { recursive: true, force: true })
  }
  process.stdout.write(`\n[gate:backend-next-process] ${results.length - red}/${results.length} 项通过\n`)
  if (red > 0) process.exitCode = 1
}

await main()
