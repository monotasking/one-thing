import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { TASKS } from './mcp-bench-tasks.mjs'
import { seed } from './mcp-bench-tracker.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../..')
const TURN_MS = 180_000
const PASSED_ENV = ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'LANG', 'TMPDIR']

const { values: opt } = parseArgs({
  options: {
    provider: { type: 'string', default: 'deepseek' },
    model: { type: 'string', default: 'deepseek-flash' },
    repeats: { type: 'string', default: '1' },
    lanes: { type: 'string', default: '3' },
    only: { type: 'string' },
    long: { type: 'boolean', default: false },
    code: { type: 'string', multiple: true, default: [`now=${ROOT}`] },
    out: { type: 'string' },
  },
})
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-bench-'))
const out = path.resolve(opt.out ?? path.join(base, 'rows.jsonl'))
const arms = opt.code.map((entry) => [entry.slice(0, entry.indexOf('=')), path.resolve(entry.slice(entry.indexOf('=') + 1))])
const tasks = TASKS.filter(({ id }) => !opt.only || opt.only.split(',').includes(id))
const fake = opt.provider === 'fake'
if (!fake && !process.env.DEEPSEEK_API_KEY) throw new Error('要设 DEEPSEEK_API_KEY')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const running = []

async function until(what, read, ms = 30_000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > end) throw new Error(`等不到:${what}`)
    await sleep(100)
  }
}

async function boot(arm, code, lane) {
  const dir = path.join(base, `${arm}-${lane}`)
  const home = path.join(dir, 'home')
  const store = path.join(dir, 'store')
  const db = path.join(dir, 'private', 'tracker.json')
  for (const one of [home, store, path.dirname(db)]) fs.mkdirSync(one, { recursive: true })
  fs.writeFileSync(db, JSON.stringify(seed()))
  const env = {
    ...Object.fromEntries(PASSED_ENV.flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : []))),
    HOME: home,
    SHELL: '/bin/sh',
    PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    ONETHING_NEXT_CREDENTIALS_KEYRING: 'file',
    ONETHING_NEXT_MODEL_LISTS: 'off',
    ONETHING_NEXT_PROVIDER: opt.provider,
    ONETHING_NEXT_MODEL: opt.model,
    ONETHING_NEXT_STORE_PATH: store,
    ...(fake ? { ONETHING_NEXT_TEST_EXTENSIONS: '1' } : { DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY }),
  }
  const log = fs.openSync(path.join(dir, 'backend.log'), 'a')
  const proc = spawn(process.execPath, ['--use-env-proxy', '--import', import.meta.resolve('tsx'), path.join(code, 'packages/backend-next/backend-standalone-main.ts'), '--store', store], { cwd: code, env, stdio: ['ignore', log, log] })
  running.push(proc)
  const address = await until(`后端起来(${dir}/backend.log)`, () => {
    if (proc.exitCode !== null) throw new Error(`后端退出了,看 ${dir}/backend.log`)
    const file = path.join(store, 'run/http.json')
    if (!fs.existsSync(file)) return undefined
    const found = JSON.parse(fs.readFileSync(file, 'utf8'))
    return found.pid === proc.pid ? found : undefined
  })
  const call = async (name, body) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${address.token}` }, body: JSON.stringify(body) })
    const text = await response.text()
    if (!response.ok) throw new Error(`${name} ${response.status} ${text.slice(0, 300)}`)
    return JSON.parse(text)
  }
  await call('settings/patch', { id: 'tool-review', patch: { enabled: false } })
  await call('settings/patch', { id: 'mcp', patch: { servers: [{ id: 'tracker', transport: 'stdio', command: process.execPath, args: [path.join(HERE, 'mcp-bench-server.mjs')], env: { TRACKER_DB: db }, approval: 'auto' }] } })
  await until('MCP 服务器连上', async () => (await call('mcp/servers', {})).servers[0]?.status === 'connected')
  return { dir, db, call }
}

const filler = () => `${Array.from({ length: 900 }, (_, index) => `${index} ${randomBytes(12).toString('hex')} 仓库第 ${index} 行记录`).join('\n')}\n\n上面是一份日志,先记着,只回复「收到」。`

const textOf = (value) => (typeof value === 'string' ? value : value?.inline ?? value?.text ?? JSON.stringify(value))

async function runOne(world, arm, task, repeat) {
  fs.writeFileSync(world.db, JSON.stringify(seed()))
  const workdir = path.join(world.dir, 'work', `${task.id}-${repeat}`)
  fs.mkdirSync(workdir, { recursive: true })
  fs.writeFileSync(path.join(workdir, 'README.md'), '# demo\n')
  const { id } = await world.call('session/create', { kind: 'coding', workdir, title: task.id, settings: { yolo: true } })
  let startedAt = Date.now()
  let skipped = 0
  let records = []
  let timeout = false
  for (const [index, text] of [...(opt.long ? [filler()] : []), ...task.turns].entries()) {
    if (opt.long && index === 1) {
      startedAt = Date.now()
      skipped = records.length
    }
    const { runId } = await world.call('session/send', { sessionId: id, text })
    const deadline = Date.now() + TURN_MS
    for (;;) {
      records = (await world.call('session/ledger', { sessionId: id })).records
      if (records.some((record) => record.type === 'run/end' && record.data.runId === runId)) break
      if (Date.now() > deadline) {
        timeout = true
        await world.call('session/abort', { sessionId: id })
        break
      }
      await sleep(300)
    }
  }
  const of = (type) => records.slice(skipped).filter((record) => record.type === type).map((record) => record.data)
  const final = textOf(of('part/end').filter((part) => part.kind === 'text').at(-1)?.content ?? '')
  const usage = of('request/response').map((response) => response.usage)
  const sum = (key) => usage.reduce((total, one) => total + (one[key] ?? 0), 0)
  const trackerDb = JSON.parse(fs.readFileSync(world.db, 'utf8'))
  return {
    arm, task: task.id, repeat, timeout,
    ok: !timeout && task.check(trackerDb, final),
    runErrors: of('run/end').flatMap((end) => end.error?.message ?? []),
    requests: usage.length,
    calls: of('toolCall/call').length,
    helped: of('toolCall/call').filter((call) => JSON.stringify(call).includes('--help')).length,
    failedCalls: of('toolCall/result').filter((result) => !result.ok).length,
    input: sum('inputTokens'), cached: sum('cachedInputTokens'), output: sum('outputTokens'),
    ms: Date.now() - startedAt,
    peeked: JSON.stringify(of('toolCall/call')).includes('TRACKER_DB') || JSON.stringify(of('toolCall/call')).includes('private/tracker.json'),
    sessionId: id, dir: world.dir,
  }
}

function report(rows) {
  const mean = (list, key) => list.reduce((total, row) => total + Number(row[key]), 0) / list.length
  const median = (list, key) => list.map((row) => row[key]).sort((a, b) => a - b)[Math.floor(list.length / 2)]
  for (const [arm] of arms) {
    const mine = rows.filter((row) => row.arm === arm)
    if (mine.length === 0) continue
    console.log(`\n${arm}: 答对 ${mine.filter((row) => row.ok).length}/${mine.length},每题请求 ${mean(mine, 'requests').toFixed(2)},工具调用 ${mean(mine, 'calls').toFixed(2)}(看 --help ${mean(mine, 'helped').toFixed(2)}),输入 ${mean(mine, 'input').toFixed(0)}(没命中缓存 ${(mean(mine, 'input') - mean(mine, 'cached')).toFixed(0)}),输出 ${mean(mine, 'output').toFixed(0)},平均 ${(mean(mine, 'ms') / 1000).toFixed(1)}s、中位 ${(median(mine, 'ms') / 1000).toFixed(1)}s,失败调用 ${mean(mine, 'failedCalls').toFixed(2)},偷看数据 ${mine.filter((row) => row.peeked).length}`)
    for (const { id } of tasks) {
      const one = mine.filter((row) => row.task === id)
      if (one.length > 0) console.log(`  ${id.padEnd(16)} ${one.filter((row) => row.ok).length}/${one.length}  请求 ${mean(one, 'requests').toFixed(1)}  输入 ${mean(one, 'input').toFixed(0)}`)
    }
  }
}

const rows = []
let broke = false
process.on('SIGINT', () => {
  for (const proc of running) proc.kill('SIGTERM')
  process.exit(130)
})
try {
  await Promise.all(arms.map(async ([arm, code]) => {
    const queue = Array.from({ length: Number(opt.repeats) }, (_, index) => tasks.map((task) => [task, index + 1])).flat()
    await Promise.all(Array.from({ length: Math.min(Number(opt.lanes), queue.length) }, async (_, lane) => {
      const world = await boot(arm, code, lane)
      while (queue.length > 0 && !broke) {
        const row = await runOne(world, arm, ...queue.shift())
        rows.push(row)
        fs.appendFileSync(out, `${JSON.stringify(row)}\n`)
        console.log(arm, row.task, row.repeat, row.ok ? 'ok' : 'FAIL', `请求 ${row.requests} 输入 ${row.input} 输出 ${row.output}`)
        if (row.runErrors.some((message) => message.includes('402'))) {
          broke = true
          console.log('服务商说余额不足,停')
        }
      }
    }))
  }))
} finally {
  for (const proc of running) proc.kill('SIGTERM')
}
report(rows)
console.log(`\n逐条结果 ${out}`)
