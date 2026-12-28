import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { bootBackend, runTurn, stopBackends, textOf, until } from '../bench/bench-backend.mjs'
import { TASKS } from './mcp-bench-tasks.mjs'
import { seed } from './mcp-bench-tracker.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../..')
const TURN_MS = 180_000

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

async function boot(arm, code, lane) {
  const dir = path.join(base, `${arm}-${lane}`)
  const db = path.join(dir, 'private', 'tracker.json')
  fs.mkdirSync(path.dirname(db), { recursive: true })
  fs.writeFileSync(db, JSON.stringify(seed()))
  const { call } = await bootBackend({ dir, code, provider: opt.provider, model: opt.model })
  await call('settings/patch', { id: 'tool-review', patch: { enabled: false } })
  await call('settings/patch', { id: 'mcp', patch: { servers: [{ id: 'tracker', transport: 'stdio', command: process.execPath, args: [path.join(HERE, 'mcp-bench-server.mjs')], env: { TRACKER_DB: db }, approval: 'auto' }] } })
  await until('MCP 服务器连上', async () => (await call('mcp/servers', {})).servers[0]?.status === 'connected')
  return { dir, db, call }
}

const filler = () => `${Array.from({ length: 900 }, (_, index) => `${index} ${randomBytes(12).toString('hex')} 仓库第 ${index} 行记录`).join('\n')}\n\n上面是一份日志,先记着,只回复「收到」。`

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
    const turn = await runTurn(world.call, id, text, TURN_MS)
    records = turn.records
    timeout ||= turn.timeout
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
  stopBackends()
}
report(rows)
console.log(`\n逐条结果 ${out}`)
