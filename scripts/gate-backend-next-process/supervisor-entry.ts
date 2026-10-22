/**
 * `gate:backend-next-process` 的**监督那一半**(重写线 S4-a,决策 U44):不开窗地驱动桌面真正用的那只 `BackendProcess`
 * (`apps/desktop-react/electron/backend-process.ts`)拿新后端那一份自述(`backend-next-profile.ts`)拉起真
 * `backend-next.cjs`。
 *
 * 门(`scripts/gate-backend-next-process.mjs`)用桌面同一份 esbuild 配方把这只文件打成 cjs,再用 Electron 二进制 +
 * `ELECTRON_RUN_AS_NODE=1`(或系统 Node)起它 —— `process.execPath` 就是桌面拉起后端时用的那只二进制。四种跑法
 * (`GATE_SUPERVISOR_MODE`):
 *
 *  · `supervise`:拉起(不是借来的、接了父进程管道)→ `kill -9` 后端看重拉(新 pid;新地址进状态,拿新地址打得通)
 *    →「重启」→ `stop()`(SIGTERM 一次,宽限内退,发现文件删掉)。
 *  · `orphan`:拉起 → 先交出结果行(带后端 pid),然后原地挂住,由门 `kill -9` 这只驱动 —— 模拟桌面被强杀。后端要靠
 *    父进程管道自己收尾退出,由门看。
 *  · `keep`:「退出后继续运行」在拉起那一刻开着 → 不接管道 → `leave()` 后驱动退出,后端留着(门看、门收)。
 *  · `adopt`:门先自己起了一台(当作新 CLI `backend start` 起的)→ `start()` 借它、不拉第二台、不归这里停,
 *    「重启」被拒,`stop()` 之后它还活着(门看、门收)。
 *
 * 结果是一行 `__GATE_SUPERVISOR_RESULT__` + JSON:`{ checks: [{ label, ok, detail }], leftPid?, driverPid? }`。门逐项判。
 * store 由门递(临时目录),这里一个字节都不碰 `~/.onething*`。
 */
import { BackendProcess, BACKEND_STOP_GRACE_MS, type BackendProcessSnapshot } from '../../apps/desktop-react/electron/backend-process.js'
import { NEXT_BACKEND_PROFILE, readNextDiscovery } from '../../apps/desktop-react/electron/backend-next-profile.js'
import { pidAlive } from '../../apps/desktop-react/electron/discovery.js'

const MARKER = '__GATE_SUPERVISOR_RESULT__'
const checks: Array<{ label: string; ok: boolean; detail: string }> = []
const check = (ok: boolean, label: string, detail = ''): void => { checks.push({ label, ok, detail }) }
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function until(predicate: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(25)
  }
  return predicate()
}

/** 拿一份地址打新后端的 `backend.status`(新契约:`POST /api/<契约>/<名字>`)。答它报的 pid,打不通答 undefined。 */
async function statusPid(connection: { baseUrl: string; token?: string } | undefined): Promise<number | undefined> {
  if (!connection) return undefined
  try {
    const response = await fetch(`${connection.baseUrl}/api/backend/status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(connection.token ? { authorization: `Bearer ${connection.token}` } : {}) },
      body: '{}',
    })
    if (!response.ok) return undefined
    return ((await response.json()) as { pid?: number }).pid
  } catch {
    return undefined
  }
}

const storeRoot = process.env.GATE_STORE ?? ''
const entry = process.env.GATE_BACKEND_ENTRY ?? ''
const mode = process.env.GATE_SUPERVISOR_MODE ?? 'supervise'
const phases: BackendProcessSnapshot['phase'][] = []
const backend = new BackendProcess({
  execPath: process.execPath,
  entry,
  storeRoot,
  env: process.env,
  profile: NEXT_BACKEND_PROFILE,
  keepRunningAfterQuit: () => mode === 'keep',
  log: {
    info: () => {},
    warn: () => {},
    error: (msg, fields) => { process.stderr.write(`[supervisor] ${msg} ${JSON.stringify(fields ?? {})}\n`) },
  },
  onChange: snapshot => { phases.push(snapshot.phase) },
})

async function crash(): Promise<number | undefined> {
  const pid = backend.state.pid
  if (pid === undefined) return undefined
  process.kill(pid, 'SIGKILL')
  await until(() => !pidAlive(pid), 5_000)
  return pid
}

async function supervise(): Promise<void> {
  const started = await backend.start()
  check(started.ok && !started.adopted, '拉起:活了,不是借来的', JSON.stringify(started).slice(0, 300))
  if (!started.ok) return
  const first = readNextDiscovery(storeRoot)
  check(first?.pid === backend.state.pid && first.pid !== process.pid && backend.ownsBackend && backend.state.launchedHere === true,
    '发现文件的 pid 是这一程拉起的子进程,这一台归这里停', JSON.stringify(first))
  check(await statusPid(started.connection) === backend.state.pid, '拿 host:connection 那份地址打得通 backend.status')

  const crashed = await crash()
  const back = await until(() => backend.state.phase === 'running' && backend.state.pid !== crashed, 30_000)
  const second = readNextDiscovery(storeRoot)
  check(back && phases.includes('restarting'), 'kill -9 之后:自动重拉(经过 restarting)', `phases=${phases.join(',')}`)
  check(second?.pid === backend.state.pid && second.pid !== crashed && second.token !== first?.token,
    '重拉之后:新 pid、新 token(不承诺地址不变),发现文件跟着换', `before=${JSON.stringify(first)} after=${JSON.stringify(second)}`)
  const pushed = backend.state.connection
  check(pushed?.baseUrl === `http://${second?.host}:${second?.port}` && pushed.token === second?.token && await statusPid(pushed) === backend.state.pid,
    '新地址进了后端状态(推给界面的那一格),拿它打得通', JSON.stringify(pushed))

  const restarted = await backend.restart()
  check(restarted.ok && backend.state.phase === 'running' && backend.ownsBackend, '「重启」:停掉自己拉起的那台再拉一台', JSON.stringify(restarted).slice(0, 300))

  const last = backend.state.pid
  const stopAt = Date.now()
  await backend.stop()
  const ms = Date.now() - stopAt
  check(last !== undefined && !pidAlive(last) && ms <= BACKEND_STOP_GRACE_MS, `stop:SIGTERM 一次,宽限(${BACKEND_STOP_GRACE_MS / 1000} 秒)内退出`, `${ms}ms`)
  check(readNextDiscovery(storeRoot) === undefined, 'stop 之后发现文件删掉')
}

async function orphan(): Promise<never> {
  const started = await backend.start()
  check(started.ok && !started.adopted, '拉起:活了,不是借来的', JSON.stringify(started).slice(0, 300))
  if (!started.ok) throw new Error('backend did not start')
  process.stdout.write(`${MARKER}${JSON.stringify({ checks, leftPid: backend.state.pid, driverPid: process.pid })}\n`)
  setInterval(() => {}, 1000)
  return new Promise<never>(() => {})
}

async function keep(): Promise<number | undefined> {
  const started = await backend.start()
  check(started.ok && !started.adopted, '「退出后继续运行」开着:拉起,活了', JSON.stringify(started).slice(0, 300))
  const left = backend.state.pid
  backend.leave()
  return left
}

async function adopt(expectedPid: number): Promise<number | undefined> {
  const started = await backend.start()
  check(started.ok && started.adopted && backend.state.pid === expectedPid, '进来时已经活着:借它,不拉第二台', JSON.stringify(started).slice(0, 300))
  check(!backend.ownsBackend && backend.state.launchedHere === false, '借来的不归这里停')
  const restarted = await backend.restart()
  check(!restarted.ok, '借来的不许「重启」', JSON.stringify(restarted))
  await backend.stop()
  check(pidAlive(expectedPid) && readNextDiscovery(storeRoot)?.pid === expectedPid, 'stop 之后它还活着、发现文件还在')
  return expectedPid
}

async function main(): Promise<void> {
  const keepAlive = setInterval(() => {}, 1000)
  let leftPid: number | undefined
  try {
    if (!entry || !storeRoot) throw new Error('GATE_BACKEND_ENTRY / GATE_STORE is not set')
    if (mode === 'orphan') await orphan()
    else if (mode === 'keep') leftPid = await keep()
    else if (mode === 'adopt') leftPid = await adopt(Number(process.env.GATE_EXPECTED_PID))
    else await supervise()
  } catch (error) {
    check(false, '监督那一半跑完', error instanceof Error ? error.stack ?? error.message : String(error))
    leftPid = undefined
    await backend.stop().catch(() => undefined)
  }
  clearInterval(keepAlive)
  process.stdout.write(`${MARKER}${JSON.stringify({ checks, ...(leftPid !== undefined ? { leftPid } : {}) })}\n`)
  process.exit(0)
}

void main()
