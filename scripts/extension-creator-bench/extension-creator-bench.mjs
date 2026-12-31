import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { KEY_ENV, bootBackend, runTurn, sleep, stopBackends, textOf, until } from '../bench/bench-backend.mjs'
import { attachLive } from '../bench/bench-live.mjs'
import { TASKS, startPhone } from './extension-creator-bench-tasks.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const TURN_MS = 300_000
const PASS_RATE = 13 / 15

const { values: opt } = parseArgs({
  options: {
    provider: { type: 'string', default: 'deepseek' },
    model: { type: 'string' },
    repeats: { type: 'string', default: '1' },
    lanes: { type: 'string', default: '3' },
    only: { type: 'string' },
    out: { type: 'string' },
    live: { type: 'boolean', default: false },
  },
})
const FLASH = { deepseek: 'deepseek-flash', opencode: 'deepseek-v4.1-flash' }
const FLASH_USD_PER_MILLION = { fresh: 0.15, cached: 0.003, output: 0.6 }
const model = opt.model ?? FLASH[opt.provider]
const key = process.env[KEY_ENV[opt.provider]]
if (!key && !opt.live) throw new Error(`要设 ${KEY_ENV[opt.provider]}`)
const base = path.resolve(opt.out ?? fs.mkdtempSync(path.join(os.tmpdir(), 'extension-creator-bench-')))
fs.mkdirSync(base, { recursive: true })
const tasks = TASKS.filter(({ id }) => !opt.only || opt.only.split(',').includes(id))

const datasOf = (records, type) => records.filter((record) => record.type === type).map((record) => record.data)
const answerOf = (records) => textOf(datasOf(records, 'part/end').filter((part) => part.kind === 'text').at(-1)?.content ?? '')
const total = (usage, key) => usage.reduce((sum, one) => sum + (one?.[key] ?? 0), 0)
const parsed = (text) => { try { return JSON.parse(text) } catch { return {} } }

async function account(url) {
  const response = await fetch(url, { headers: { authorization: `Bearer ${key}`, 'user-agent': 'onething' } })
  if (!response.ok) throw new Error(`查余额 ${response.status} ${(await response.text()).slice(0, 200)}`)
  return response.json()
}

async function liveBalance() {
  const { call } = await attachLive()
  const listed = await call('credentials/list', { spaceId: 'default' })
  const rows = Array.isArray(listed) ? listed : Object.values(listed).find(Array.isArray)
  const { id } = rows.find(({ providerId, disabled }) => providerId === opt.provider && !disabled)
  const answer = await call('credentials/balance', { credentialId: id, spaceId: 'default' })
  return JSON.stringify({ items: answer.items, limits: answer.limits?.map(({ window, percent }) => `${window} ${percent}%`), state: answer.state })
}

async function balance() {
  if (opt.live) return liveBalance()
  if (opt.provider === 'opencode') {
    const { usage } = await account('https://opencode.ai/inference/go/v1/usage')
    return `Go 订阅已用 5 小时 ${usage.rolling.percent}%,本周 ${usage.weekly.percent}%,本月 ${usage.monthly.percent}%`
  }
  const body = await account('https://api.deepseek.com/user/balance')
  if (!body.is_available) throw new Error(`DeepSeek 余额不够:${JSON.stringify(body.balance_infos.map((one) => one.total_balance))}`)
  return body.balance_infos.map(({ currency, total_balance }) => `${total_balance} ${currency}`).join(', ')
}

async function useGoPlan(call) {
  await call('settings/patch', { id: 'opencode', spaceId: 'default', patch: { endpoint: 'go' } })
  await until('OpenCode 切到 Go 订阅(没切到就不发请求)', async () => JSON.stringify(await call('models/list', { providerId: 'opencode' })).includes(`"${model}"`))
}

function filesIn(folder) {
  if (!fs.existsSync(folder)) return {}
  return Object.fromEntries(fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !entry.parentPath.includes('node_modules')).map((entry) => path.join(entry.parentPath, entry.name)).sort().map((file) => [path.relative(folder, file), fs.readFileSync(file, 'utf8')]))
}

async function runOne(task, repeat) {
  const dir = path.join(base, `${task.id}-${repeat}`)
  fs.mkdirSync(dir, { recursive: true })
  task.prepare?.({ dir })
  const phone = await startPhone()
  const world = opt.live ? await attachLive() : await bootBackend({ dir, code: ROOT, provider: opt.provider, model })
  const startedAt = Date.now()
  const failures = []
  const asked = []
  const ledgers = []
  const session = async (title) => {
    const workdir = path.join(dir, 'work', title)
    fs.mkdirSync(workdir, { recursive: true })
    return { workdir, id: (await world.call('session/create', { kind: 'coding', workdir, title: `验收 ${task.id} ${title}`, settings: { yolo: true, model: { providerId: opt.provider, modelId: model } } })).id }
  }
  const turn = async (sessionId, text, title) => {
    const state = { over: false }
    const answering = (async () => {
      while (!state.over) {
        for (const card of await world.call('session/pendingPermissions', { sessionId })) {
          asked.push(card.title)
          await world.call('session/respondPermission', { sessionId, requestId: card.requestId, decision: 'allow' })
        }
        await sleep(200)
      }
    })()
    const { records, timeout } = await runTurn(world.call, sessionId, text, TURN_MS)
    state.over = true
    await answering
    ledgers.push(records)
    fs.writeFileSync(path.join(dir, `${title}.json`), JSON.stringify(records, null, 1))
    if (timeout) failures.push(`超时:${text.slice(0, 20)}`)
    return records
  }
  try {
    if (opt.provider === 'opencode' && !opt.live) await useGoPlan(world.call)
    if (!opt.live) await world.call('settings/patch', { id: 'tool-review', patch: { enabled: false } })
    const made = await turn((await session('make')).id, task.ask({ phone, dir }), 'make')
    const folders = ['extensions', 'skills'].map((name) => path.join(world.store, name))
    const filesNow = () => Object.assign({}, ...folders.map((folder) => Object.fromEntries(Object.entries(filesIn(folder)).map(([file, text]) => [path.join(path.basename(folder), file), text]))))
    const before = JSON.stringify(filesNow())
    const enabled = asked.filter((title) => title.startsWith('启用扩展'))
    if (enabled.length === 0) failures.push('没有请用户启用')
    if (asked.length > enabled.length) failures.push(`多弹了卡:${asked.filter((title) => !enabled.includes(title)).join()}`)
    const uses = []
    for (const [index, use] of task.uses.entries()) {
      const { id, workdir } = await session(`use-${index}`)
      use.prepare?.({ workdir, dir })
      const from = phone.received.length
      const records = await turn(id, use.text(), `use-${index}`)
      const sent = async (match) => {
        for (const deadline = Date.now() + 5_000; Date.now() < deadline; await sleep(100)) if (phone.received.slice(from).map(({ body }) => parsed(body)).some(match)) return true
        return false
      }
      const answer = answerOf(records)
      const problem = await use.check({ dir, answer, records, sent, calls: datasOf(records, 'toolCall/call'), results: datasOf(records, 'toolCall/result') })
      if (problem !== null) failures.push(problem)
      uses.push({ answer: answer.slice(0, 300), problem, sent: phone.received.slice(from) })
    }
    if (JSON.stringify(filesNow()) !== before) failures.push('用的时候又改了扩展')
    failures.push(...ledgers.flatMap((records) => datasOf(records, 'run/end').flatMap((end) => end.error?.message ?? [])))
    const commands = ledgers.flatMap((records) => datasOf(records, 'toolCall/call')).map((one) => JSON.stringify(one))
    const peeked = commands.some((one) => one.includes('creator-bench'))
    const readSource = commands.filter((one) => one.includes(ROOT) && !one.includes(dir)).length
    const spent = ledgers.flatMap((records) => datasOf(records, 'request/response').map((response) => response.usage))
    return {
      task: task.id, repeat, ok: failures.length === 0 && !peeked, peeked, readSource, failures, asked, uses, files: filesNow(), makingAnswer: answerOf(made),
      makingCalls: datasOf(made, 'toolCall/call').length, makingFailed: datasOf(made, 'toolCall/result').filter((result) => !result.ok).length,
      requests: spent.length, input: total(spent, 'inputTokens'), cached: total(spent, 'cachedInputTokens'), output: total(spent, 'outputTokens'), ms: Date.now() - startedAt,
    }
  } finally {
    await world.stop()
    phone.close()
  }
}

const rows = []
const state = { broke: false }
const queue = Array.from({ length: Number(opt.repeats) }, (_, index) => tasks.map((task) => [task, index + 1])).flat()
console.log(`跑之前余额 ${await balance()}`)
try {
  await Promise.all(Array.from({ length: opt.live ? 1 : Math.min(Number(opt.lanes), queue.length) }, async () => {
    while (queue.length > 0 && !state.broke) {
      const row = await runOne(...queue.shift()).catch((err) => { state.broke = true; console.log(`断在半路,停:${err.message}`); return null })
      if (row === null) break
      rows.push(row)
      fs.appendFileSync(path.join(base, 'rows.jsonl'), `${JSON.stringify(row)}\n`)
      console.log(`${row.ok ? 'ok  ' : 'FAIL'} ${row.task} ${row.repeat} → 造 ${row.makingCalls} 次调用(${row.makingFailed} 次失败),共 ${(row.ms / 1000).toFixed(0)}s,请求 ${row.requests} 次,输入 ${row.input}(缓存 ${row.cached})输出 ${row.output}${row.readSource > 0 ? `,翻源码 ${row.readSource} 次` : ''}${row.peeked ? ',翻了考题,作废' : ''}${row.ok ? '' : `\n     ${row.failures.join('\n     ')}`}`)
      if (row.failures.some((message) => message.includes('402'))) {
        state.broke = true
        console.log('服务商说余额不足,停')
      }
    }
  }))
} finally {
  stopBackends()
}
const usd = rows.reduce((sum, { input, cached, output }) => sum + ((input - cached) * FLASH_USD_PER_MILLION.fresh + cached * FLASH_USD_PER_MILLION.cached + output * FLASH_USD_PER_MILLION.output) / 1e6, 0)
console.log(`按 Flash 标价折算 $${usd.toFixed(4)}`)
const counted = rows.filter((row) => !row.peeked)
const passed = counted.filter((row) => row.ok).length
console.log(`跑完余额 ${await balance().catch((err) => err.message)}\n不用人改就跑通 ${passed}/${counted.length}(作废 ${rows.length - counted.length}),过程在 ${base}`)
if (counted.length === 0 || passed / counted.length < PASS_RATE) process.exitCode = 1
