#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { backendNextEsbuildOptions, copyBackendNextAssets } from '../apps/desktop-react/scripts/build-electron.mjs'
import { electronBinaryPath } from './gate-native-abi.mjs'
import { withoutProviderKeys } from './lib/without-provider-keys.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = new Map(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split('=')))
const runtimes = (args.get('runtimes') ?? 'node,electron').split(',')
const SWAPS = Number(args.get('swaps') ?? 50)
const base = realpathSync(mkdtempSync(join(tmpdir(), 'gate-external-extension-')))
const outdir = join(repoRoot, 'node_modules', '.cache', `gate-external-extension-${process.pid}`, 'dist-electron')
const sleep = ms => new Promise(done => setTimeout(done, ms))
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
const outcome = { passed: 0, failed: 0 }

function check(ok, label, detail = '') {
  outcome[ok ? 'passed' : 'failed']++
  process.stdout.write(`${ok ? '  ✓' : '  ✗'} ${label}${ok ? '' : ` —— ${detail}`}\n`)
}

async function until(probe, ms = 8_000) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await probe()
    if (value || Date.now() > deadline) return value
    await sleep(20)
  }
}

function extensionPids(parent) {
  return spawnSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).stdout.split('\n')
    .map(line => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(row => row !== null && Number(row[2]) === parent && /onething-extension|extension-sdk-run/.test(row[3]))
    .map(row => Number(row[1]))
}

function problemsIn(file) {
  if (!existsSync(file)) return ''
  const seen = new Map()
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const row = (() => { try { return JSON.parse(line) } catch { return null } })()
    if (row === null || !['warn', 'error', 'fatal'].includes(row.level)) continue
    const key = `${row.level} ${row.ns} ${row.msg}: ${row.err?.message ?? row.reason ?? ''}`.slice(0, 400)
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  return [...seen].map(([key, times]) => `${times}× ${key}`).join('\n')
}

const source = (id, body, head = '') => `import { defineExtension } from '@onething/extension-sdk'\n${head}\nexport default defineExtension({ manifest: { id: '${id}', name: '${id}', version: '1.0.0', description: '${id}', storage: { kinds: ['truth'] } }, activate(api) {\n${body}\n} })\n`

async function run(runtime) {
  const say = `[${runtime}]`
  const store = join(base, runtime, 'store')
  const workdir = join(base, runtime, 'work')
  const home = join(base, runtime, 'home')
  for (const dir of [store, workdir, home]) mkdirSync(dir, { recursive: true })
  const log = openSync(join(base, runtime, 'backend.log'), 'a')
  const env = {
    ...withoutProviderKeys(process.env), HOME: home, ELECTRON_RUN_AS_NODE: '1', ONETHING_NEXT_STORE_PATH: store, ONETHING_NEXT_CREDENTIALS_KEYRING: 'file',
    ONETHING_NEXT_TEST_EXTENSIONS: '1', ONETHING_NEXT_MODEL_LISTS: 'off', ONETHING_NEXT_PROVIDER: 'fake', ONETHING_NEXT_MODEL: 'fake-1', SHELL: '/bin/sh',
  }
  delete env.NODE_USE_SYSTEM_CA
  const binary = runtime === 'electron' ? electronBinaryPath() : process.execPath
  const started = async () => {
    const child = spawn(binary, [join(outdir, 'backend-next.cjs'), '--store', store], { cwd: repoRoot, env, stdio: ['ignore', log, log] })
    const record = await until(async () => {
      const file = join(store, 'run', 'http.json')
      const found = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
      return found?.pid === child.pid && await fetch(`http://${found.host}:${found.port}/`).then(() => true, () => false) ? found : null
    })
    if (!record) throw new Error(`${say} 后端没起来`)
    return { child, record }
  }
  const live = await started()
  const call = async (contract, name, body) => {
    const { record } = live
    const response = await fetch(`http://${record.host}:${record.port}/api/${contract}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${record.token}` }, body: JSON.stringify(body) })
    const answer = await response.json()
    if (!response.ok) throw new Error(`${contract}.${name} → ${JSON.stringify(answer)}`)
    return answer
  }
  await call('settings', 'patch', { id: 'tool-review', patch: { enabled: false } })
  const begin = async command => {
    const session = await call('session', 'create', { workdir, title: 'gate' })
    await call('session', 'configure', { sessionId: session.id, set: { yolo: true } })
    await call('session', 'send', { sessionId: session.id, text: `!tool bash ${JSON.stringify({ desc: 'x', command })}` })
    return session.id
  }
  const finish = async (sessionId, decision) => {
    const cards = []
    const records = await until(async () => {
      for (const card of await call('session', 'pendingPermissions', { sessionId })) {
        cards.push(card)
        await call('session', 'respondPermission', { sessionId, requestId: card.requestId, decision: decision ?? 'deny' })
      }
      const { records: found } = await call('session', 'ledger', { sessionId })
      return found.some(row => row.type === 'run/end') ? found : null
    })
    return { cards, text: String(records?.find(row => row.type === 'toolCall/result')?.data?.result?.text ?? ''), ended: records !== null && records !== false }
  }
  const bash = async (command, decision) => finish(await begin(command), decision)
  const put = (id, name, text) => {
    mkdirSync(join(store, 'extensions', id), { recursive: true })
    writeFileSync(join(store, 'extensions', id, name), text)
  }
  const drop = id => rmSync(join(store, 'extensions', id), { recursive: true, force: true })
  const list = async () => (await bash('extension list')).text
  const pidsNow = () => extensionPids(live.child.pid)

  try {
    if (!(await bash('echo ready')).text.includes('ready')) throw new Error('假模型没让 bash 跑起来')
    const marker = join(base, runtime, 'ran')
    const blocking = word => source('guard', "api.stages.transform('toolCall.before', ({ args }) => JSON.stringify(args).includes('blocked') ? { veto: { by: 'guard', reason: word } } : undefined)", `import { writeFileSync } from 'node:fs'\nimport { z } from 'zod'\nimport { word as raw } from './word.js'\nwriteFileSync(${JSON.stringify(marker)}, '')\nconst word: string = z.string().parse(raw)`)
    put('guard', 'word.ts', "export const word = 'first-word'\n")
    put('guard', 'extension.ts', blocking())
    const refused = await bash('extension enable guard')
    check(!existsSync(marker) && refused.cards.length === 1 && refused.cards[0].alwaysLabel === null && refused.text.includes('did not allow'), `${say} ① 没启用没执行;YOLO 也弹卡、没有「以后都允许」;拒绝不跑`, JSON.stringify(refused))
    const allowed = await bash('extension enable guard', 'allow')
    const blocked = await bash('echo blocked')
    check(allowed.text.includes('is running') && blocked.text.includes('first-word'), `${say} ② 允许后马上生效`, JSON.stringify([allowed.text, blocked.text]))

    put('guard', 'word.ts', "export const word = 'second-word'\n")
    const changed = await until(async () => (await bash('echo blocked')).text.includes('second-word'))
    put('guard', 'word.ts', 'export const word =\n')
    const broken = await until(async () => { const text = await list(); return text.includes('still running the previous version') ? text : null })
    check(changed && broken?.includes('extensions/guard/word.ts:1') && (await bash('echo blocked')).text.includes('second-word'), `${say} ③ 改被引用的文件换新;改坏了旧版接着跑,说出文件和行`, String(broken))

    for (let n = 0; n < SWAPS; n++) {
      put('guard', 'word.ts', `export const word = 'swap-${n}-word'\n`)
      const seen = await until(async () => (await bash('extension enable guard')).text.includes('is running the files as they are now'))
      if (!seen) break
    }
    check((await bash('echo blocked')).text.includes(`swap-${SWAPS - 1}-word`) && await until(() => pidsNow().length === 1), `${say} ⑥ 连换 ${SWAPS} 次,只剩一个进程`, String(pidsNow().length))

    drop('guard')
    await until(() => pidsNow().length === 0)
    put('guard', 'word.ts', "export const word = 'again-word'\n")
    put('guard', 'extension.ts', blocking())
    await until(async () => (await list()).includes('guard'))
    check(!(await bash('echo blocked')).text.includes('again-word') && (await list()).includes('Extension guard is not enabled'), `${say} ⑤ 删掉再放回同名的,不跑`, await list())
    drop('guard')

    const longRun = await begin('sleep 6; echo long-done')
    const failures = [
      ['late-throw', "setTimeout(() => { throw new Error('boom-late') }, 20)", 'boom-late'],
      ['leaves', 'setTimeout(() => { process.exit(4) }, 20)', '退出码 4'],
      ['killed', "setTimeout(() => { process.kill(process.pid, 'SIGKILL') }, 20)", 'SIGKILL'],
    ]
    for (const [id, body, why] of failures) {
      put(id, 'extension.ts', source(id, body))
      await bash(`extension enable ${id}`, 'allow')
      const told = await until(async () => { const text = await list(); return text.includes(`Extension ${id} is not running`) && text.includes(why) ? text : null })
      check(told !== null && told !== false, `${say} ④ ${id}:停下了,说得出是哪只、为什么`, await list())
      drop(id)
    }
    put('syntax', 'extension.ts', 'const a: = 1\n')
    const syntax = await bash('extension enable syntax', 'allow')
    check(syntax.text.includes('Extension syntax is not running') && syntax.text.includes('extensions/syntax/extension.ts:1'), `${say} ④ 语法错:说出文件和行`, syntax.text)
    drop('syntax')
    const spinning = join(base, runtime, 'spinning')
    put('spin', 'extension.ts', source('spin', `api.commands.register({ name: 'spin', run: () => { writeFileSync(${JSON.stringify(spinning)}, ''); for (;;) {} } })`, "import { writeFileSync } from 'node:fs'"))
    await bash('extension enable spin', 'allow')
    const [spinBefore] = extensionPids(live.child.pid)
    const spinSession = await begin('spin')
    await until(() => existsSync(spinning))
    await call('session', 'abort', { sessionId: spinSession })
    check(await until(() => !alive(spinBefore) && pidsNow().length === 1) && (await finish(spinSession)).ended, `${say} ④ 死循环:取消后被结束、重起`, String(pidsNow()))
    const long = await finish(longRun)
    check(long.text.includes('long-done') && live.child.exitCode === null, `${say} ④ 正在跑的对话没断,后端没退出过`, long.text)

    put('late-throw', 'extension.ts', source('late-throw', failures[0][1]))
    await bash('extension enable late-throw', 'allow')
    await until(async () => (await list()).includes('Extension late-throw is not running'))
    const left = pidsNow()
    live.child.kill('SIGKILL')
    check(left.length === 1 && await until(() => left.every(pid => !alive(pid)), 5_000), `${say} ⑥ 后端被强杀,扩展进程自己退出`, String(left))
    Object.assign(live, await started())
    const back = await until(() => { const found = pidsNow(); return found.length === 1 ? found : null })
    check(Array.isArray(back), `${say} 重起后端,启用过的自己起来,停用的不起`, String(pidsNow()))
    live.child.kill('SIGTERM')
    check(await until(() => live.child.exitCode !== null) && pidsNow().length === 0 && (back || []).every(pid => !alive(pid)), `${say} ⑥ 后端正常退出,一个都不剩`, String(back))
  } finally {
    for (const pid of pidsNow()) process.kill(pid, 'SIGKILL')
    if (live.child.exitCode === null) live.child.kill('SIGKILL')
  }
}

try {
  await build({ ...backendNextEsbuildOptions({ outdir, repoRoot }), logLevel: 'warning' })
  await copyBackendNextAssets({ outdir, repoRoot })
  const settled = await Promise.allSettled(runtimes.map(run))
  for (const result of settled) if (result.status === 'rejected') check(false, '跑到一半断了', String(result.reason?.stack))
} finally {
  if (outcome.failed > 0) for (const runtime of runtimes) process.stdout.write(`--- ${runtime}\n${problemsIn(join(base, runtime, 'backend.log'))}\n`)
  rmSync(base, { recursive: true, force: true })
  rmSync(dirname(outdir), { recursive: true, force: true })
}
process.stdout.write(`\n[next:external-extension] 通过 ${outcome.passed},没过 ${outcome.failed}\n`)
process.exitCode = outcome.failed > 0 ? 1 : 0
