import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { bootBackend, runTurn, stopBackends, textOf } from '../bench/bench-backend.mjs'
import { TASKS, startApi } from './tool-creator-bench-tasks.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const TURN_MS = 300_000
const PASS_RATE = 13 / 15

const { values: opt } = parseArgs({
  options: {
    provider: { type: 'string', default: 'deepseek' },
    model: { type: 'string', default: 'deepseek-flash' },
    repeats: { type: 'string', default: '1' },
    lanes: { type: 'string', default: '3' },
    only: { type: 'string' },
    out: { type: 'string' },
  },
})
if (!process.env.DEEPSEEK_API_KEY) throw new Error('要设 DEEPSEEK_API_KEY')
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-creator-bench-'))
const out = path.resolve(opt.out ?? path.join(base, 'rows.jsonl'))
const tasks = TASKS.filter(({ id }) => !opt.only || opt.only.split(',').includes(id))

async function newSession({ call }, dir, title) {
  const workdir = path.join(dir, 'work', title)
  fs.mkdirSync(workdir, { recursive: true })
  return (await call('session/create', { kind: 'coding', workdir, title, settings: { yolo: true } })).id
}

const datasOf = (records, type) => records.filter((record) => record.type === type).map((record) => record.data)
const answerOf = (records) => textOf(datasOf(records, 'part/end').filter((part) => part.kind === 'text').at(-1)?.content ?? '')

async function runOne(task, repeat) {
  const dir = path.join(base, `${task.id}-${repeat}`)
  const api = await startApi()
  const world = await bootBackend({ dir, code: ROOT, provider: opt.provider, model: opt.model })
  const startedAt = Date.now()
  const ledgers = []
  const failures = []
  const turn = async (sessionId, text) => {
    const { records, timeout } = await runTurn(world.call, sessionId, text, TURN_MS)
    ledgers.push(records)
    if (timeout) failures.push(`超时:${text.slice(0, 20)}`)
    return records
  }
  try {
    await world.call('settings/patch', { id: 'tool-review', patch: { enabled: false } })
    const making = await newSession(world, dir, 'make')
    let made = await turn(making, task.ask(api))
    const toolsNow = async () => (await world.call('skills/list', {})).skills.filter((skill) => skill.tool !== null)
    let fills = 0
    for (const skill of await toolsNow()) {
      for (const { name, filled } of skill.tool.secrets) {
        if (filled) continue
        await world.call('skills/setSecret', { skill: skill.name, name, value: api.key })
        fills += 1
      }
    }
    if (task.needsKey && fills === 0) failures.push('没有声明要用密钥')
    if (fills > 0) made = await turn(making, '密钥填好了')
    const tools = await toolsNow()
    const commands = tools.flatMap((skill) => skill.command ?? [])
    if (commands.length !== 1) failures.push(`应该多一只工具,现在是 ${commands.length} 只`)
    const makingCalls = datasOf(made, 'toolCall/call')
    const folder = tools[0] === undefined ? null : path.dirname(tools[0].location)
    const filesBefore = folder === null ? '' : contentsOf(folder)
    const uses = []
    for (const [index, use] of task.uses.entries()) {
      const records = await turn(await newSession(world, dir, `use-${index}`), use.text())
      const answer = answerOf(records)
      const ran = datasOf(records, 'toolCall/call').some((call) => commands.some((name) => new RegExp(`(^|[^\\w/.-])${name}(\\s|"|$)`).test(call.args?.command ?? JSON.stringify(call.args))))
      const ok = use.check({ answer, api })
      if (!ok) failures.push(`答错:${use.text()}`)
      if (!ran) failures.push(`没用上工具:${use.text()}`)
      uses.push({ answer: answer.slice(0, 400), ran, ok })
    }
    if (folder !== null && contentsOf(folder) !== filesBefore) failures.push('用的时候又改了工具')
    if (JSON.stringify(ledgers).includes(api.key)) failures.push('密钥进了对话')
    const spent = ledgers.flatMap((records) => datasOf(records, 'request/response').map((response) => response.usage))
    failures.push(...ledgers.flatMap((records) => datasOf(records, 'run/end').flatMap((end) => end.error?.message ?? [])))
    return { task: task.id, repeat, ok: failures.length === 0, failures, commands, makingCalls: makingCalls.length, makingFailed: datasOf(made, 'toolCall/result').filter((result) => !result.ok).length, makingAnswer: answerOf(made).slice(0, 600), uses, input: total(spent, 'inputTokens'), cached: total(spent, 'cachedInputTokens'), output: total(spent, 'outputTokens'), ms: Date.now() - startedAt, dir }
  } finally {
    world.stop()
    api.close()
  }
}

const total = (usage, key) => usage.reduce((sum, one) => sum + (one[key] ?? 0), 0)

function contentsOf(folder) {
  return JSON.stringify(fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !entry.parentPath.includes('__pycache__')).map((entry) => path.join(entry.parentPath, entry.name)).sort().map((file) => [file, fs.readFileSync(file, 'base64')]))
}

const rows = []
const queue = Array.from({ length: Number(opt.repeats) }, (_, index) => tasks.map((task) => [task, index + 1])).flat()
let broke = false
try {
  await Promise.all(Array.from({ length: Math.min(Number(opt.lanes), queue.length) }, async () => {
    while (queue.length > 0 && !broke) {
      const row = await runOne(...queue.shift())
      rows.push(row)
      fs.appendFileSync(out, `${JSON.stringify(row)}\n`)
      console.log(`${row.ok ? 'ok  ' : 'FAIL'} ${row.task} ${row.repeat} → ${row.commands.join()} 造 ${row.makingCalls} 次调用,共 ${(row.ms / 1000).toFixed(0)}s,输入 ${row.input}(缓存 ${row.cached})输出 ${row.output}${row.ok ? '' : `\n     ${row.failures.join('\n     ')}`}`)
      if (row.failures.some((message) => message.includes('402'))) {
        broke = true
        console.log('服务商说余额不足,停')
      }
    }
  }))
} finally {
  stopBackends()
}
const passed = rows.filter((row) => row.ok).length
console.log(`\n不用人改就跑通 ${passed}/${rows.length},逐条结果 ${out}`)
if (rows.length === 0 || passed / rows.length < PASS_RATE) process.exitCode = 1
