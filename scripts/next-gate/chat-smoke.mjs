#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const bin = path.join(root, 'apps/cli-next/bin/onething-next.mjs')
const real = process.argv.includes('--real')
const store = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-store-'))
const workdir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-workdir-'))
const discoveryFile = path.join(store, 'run', 'http.json')
const env = real ? { ...process.env } : { ...process.env, ONETHING_NEXT_PROVIDER: 'fake', ONETHING_NEXT_MODEL: 'fake-1' }
if (real && !process.env.ONETHING_NEXT_DEEPSEEK_KEY) {
  console.error('[chat-smoke] --real 要设 ONETHING_NEXT_DEEPSEEK_KEY')
  process.exit(2)
}

const failures = []
function check(name, ok, detail = '') {
  if (ok) console.log(`[chat-smoke] ok: ${name}`)
  else { failures.push(`${name}${detail ? ` —— ${detail}` : ''}`); console.error(`[chat-smoke] FAIL: ${name}${detail ? ` —— ${detail}` : ''}`) }
}
function parseLines(text) {
  return text.split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line) } catch { return line } })
}
function cli(...args) {
  const result = spawnSync('bun', [bin, ...args, '--store', store], { encoding: 'utf8', env, timeout: 120_000 })
  return { code: result.status ?? -1, lines: parseLines(result.stdout), raw: `${result.stdout}\n${result.stderr}` }
}
function cliStreaming(args, onLine) {
  const proc = spawn('bun', [bin, ...args, '--store', store], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  const lines = []
  let buffer = ''
  let stderr = ''
  proc.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8')
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (line) { const parsed = (() => { try { return JSON.parse(line) } catch { return line } })(); lines.push(parsed); onLine(parsed, proc) }
      newline = buffer.indexOf('\n')
    }
  })
  proc.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
  const done = new Promise((resolve) => proc.on('exit', (code, signal) => resolve({ code, signal, lines, stderr })))
  return { proc, done }
}
const recordsOf = (lines) => lines.filter((l) => l?.kind === 'record').map((l) => l.record)
const typesOf = (lines) => recordsOf(lines).map((r) => r.type)
const chunksOf = (lines) => lines.filter((l) => l?.kind === 'signal' && l.payload?.kind === 'text' && typeof l.payload.text === 'string').map((l) => l.payload.text).join('')
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const children = (pid) => { const r = spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }); return r.stdout.split('\n').filter(Boolean) }

try {
  const started = cli('backend', 'start')
  check('① 起后端', started.code === 0 && started.lines[0]?.started === true, started.raw)
  const pid = started.lines[0]?.pid

  if (real) {
    const chat = cli('chat', '--workdir', workdir, '--title', '真机冒烟', '用一句话介绍你自己')
    const types = typesOf(chat.lines)
    const end = recordsOf(chat.lines).at(-1)
    check('⑥ 真 DeepSeek 聊一轮:退出码 0、收到文本、run/end completed', chat.code === 0 && chunksOf(chat.lines).length > 0 && end?.type === 'run/end' && end.data.outcome === 'completed', `${chat.code} ${types.join(' > ')}\n${chat.raw.slice(-800)}`)
    const sessionId = chat.lines.find((l) => l?.kind === 'session')?.sessionId
    for (const text of ['再用一句话说说你能做什么', '把前两句合成一句']) {
      const more = cli('chat', '--session', sessionId, text)
      check(`⑥ 同一会话再聊一轮:${text}`, more.code === 0 && recordsOf(more.lines).at(-1)?.data.outcome === 'completed', more.raw.slice(-400))
    }
    const responses = (cli('session', 'ledger', `sessionId=${sessionId}`).lines[0]?.records ?? []).filter((r) => r.type === 'request/response').map((r) => r.data.usage)
    const previous = responses.at(-2)
    const latest = responses.at(-1)
    const cached = latest?.cachedInputTokens ?? 0
    check('⑥ 第三轮的缓存命中 ≥ 上一轮输入的一半(历史只追加、前缀稳定的仪表)', responses.length === 3 && previous !== undefined && cached >= previous.inputTokens * 0.5, JSON.stringify({ previous, latest }))
  } else {
    const muted = cli('settings', 'patch', 'id=tool-review', 'patch={"enabled":false}')
    check('① 经 settings 契约关掉工具前审查(假服务商答不出 SAFE,审查会把一切都否决)', muted.code === 0 && muted.lines[0]?.value?.enabled === false, muted.raw)
    const chat = cli('chat', '--workdir', workdir, '--title', '冒烟', '--answer', 'allow', '!tool write {"path":"a.txt","content":"hi"}')
    const sessionId = chat.lines.find((l) => l?.kind === 'session')?.sessionId
    const types = typesOf(chat.lines)
    const expected = ['message/user', 'run/start', 'toolCall/call', 'permission/asked', 'permission/answered', 'toolCall/result', 'run/end']
    const cursor = { at: 0 }
    const inOrder = expected.every((type) => { const i = types.indexOf(type, cursor.at); if (i < 0) return false; cursor.at = i + 1; return true })
    const end = recordsOf(chat.lines).at(-1)
    const answered = recordsOf(chat.lines).find((r) => r.type === 'permission/answered')
    const result = recordsOf(chat.lines).find((r) => r.type === 'toolCall/result')
    check('① 一轮带授权的工具:帧序列按序、卡答 allow、工具 ok、最后一条 run/end completed、退出码 0',
      chat.code === 0 && inOrder && answered?.data.decision === 'allow' && result?.data.ok === true && end?.type === 'run/end' && end.data.outcome === 'completed',
      `code=${chat.code} types=${types.join(' > ')}\n${chat.raw.slice(-600)}`)
    check('① 工具真写了文件', existsSync(path.join(workdir, 'a.txt')) && readFileSync(path.join(workdir, 'a.txt'), 'utf8') === 'hi')
    check('① 内置扩展在真进程里跑着(花费记录随流出来)', types.includes('ext/cost/request'), types.join(' > '))
    check('① 回显说明第二次请求带着工具结果', chunksOf(chat.lines).startsWith('echo(1):'), chunksOf(chat.lines))

    const codingCard = cli('session', 'get', `sessionId=${sessionId}`).lines[0]
    check('⑤ 带 --workdir 建的会话 kind=coding', codingCard?.meta?.kind === 'coding' && codingCard?.meta?.workdir === workdir, JSON.stringify(codingCard?.meta))
    const plain = cli('chat', '--title', '聊天', '你好')
    const plainId = plain.lines.find((l) => l?.kind === 'session')?.sessionId
    const plainCard = cli('session', 'get', `sessionId=${plainId}`).lines[0]
    check('⑤ 不带 --workdir 建的会话 kind=chat、workdir 空、一轮 completed', plain.code === 0 && plainCard?.meta?.kind === 'chat' && plainCard?.meta?.workdir === null && recordsOf(plain.lines).at(-1)?.data.outcome === 'completed', `code=${plain.code} meta=${JSON.stringify(plainCard?.meta)}`)
    const plainRecipe = (cli('session', 'ledger', `sessionId=${plainId}`).lines[0]?.records ?? []).find((r) => r.type === 'request/recipe')
    const plainTools = (plainRecipe?.data.budget.segments ?? []).filter((s) => s.group === 'tools').map((s) => s.name)
    check('⑤ chat 会话那一轮的工具段为空(agent 扩展的内置 chat 缺省 agent 不挑工具)', JSON.stringify(plainTools) === JSON.stringify([]), JSON.stringify(plainTools))
    const codingRecipe = (cli('session', 'ledger', `sessionId=${sessionId}`).lines[0]?.records ?? []).find((r) => r.type === 'request/recipe')
    const codingTools = (codingRecipe?.data.budget.segments ?? []).filter((s) => s.group === 'tools').map((s) => s.name)
    check('⑤ coding 会话那一轮的工具段是内置 coding 缺省 agent 挑的 local 集合、按 id 排序:bash, read, write', JSON.stringify(codingTools) === JSON.stringify(['bash', 'read', 'write']), JSON.stringify(codingTools))
    const rejected = cli('session', 'create', 'kind=coding')
    check('⑤ coding 不带 workdir 被拒:退出码 1、错误码 CODING_WITHOUT_WORKDIR、列表里没有多出会话', rejected.code === 1 && rejected.lines[0]?.error?.code === 'CODING_WITHOUT_WORKDIR' && cli('session', 'list').lines[0]?.items?.every((item) => item.kind === 'chat' || item.kind === 'coding'), rejected.raw)

    const attachDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-attach-'))
    try {
      const txtFile = path.join(attachDir, 'notes.txt')
      const pngFile = path.join(attachDir, 'shot.png')
      writeFileSync(txtFile, '附件里的一行字\n')
      writeFileSync(pngFile, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'))
      const seesImages = cli('session', 'create', 'kind=coding', `workdir=${workdir}`, 'providerId=fake', 'modelId=fake-counted').lines[0]?.id
      const attached = cli('chat', '--session', seesImages, '--attach', txtFile, '--attach', pngFile, '看附件')
      const attachedUser = recordsOf(attached.lines).find((r) => r.type === 'message/user')
      const mimes = (attachedUser?.data.attachments ?? []).map((a) => a.mime)
      check('⑥ fake-counted 的 coding 会话里 chat --attach 给两次:message/user.attachments 两条、mime 是 text/plain 与 image/png、一轮 completed',
        attached.code === 0 && JSON.stringify(mimes) === JSON.stringify(['text/plain', 'image/png']) && recordsOf(attached.lines).at(-1)?.data.outcome === 'completed',
        `code=${attached.code} ${JSON.stringify(attachedUser?.data)}\n${attached.raw.slice(-600)}`)
      const attachedRecords = cli('session', 'ledger', `sessionId=${seesImages}`).lines[0]?.records ?? []
      const attachedRecipe = attachedRecords.find((r) => r.type === 'request/recipe')
      check('⑥ 带附件那一轮的 request/recipe 带着 budget、没有 request/error', attachedRecipe?.data.budget?.totalChars > 0 && !attachedRecords.some((r) => r.type === 'request/error'), JSON.stringify(attachedRecipe?.data.budget))
      const textOnly = cli('chat', '--attach', pngFile, '看图')
      check('⑥ 同一张 png 在 fake-1 的会话里发:退出码 1、错误码 ATTACHMENT_UNSUPPORTED_BY_MODEL', textOnly.code === 1 && textOnly.lines.at(-1)?.error?.code === 'ATTACHMENT_UNSUPPORTED_BY_MODEL', textOnly.raw)
      const missingAttach = cli('chat', '--attach', path.join(attachDir, '不存在的文件.txt'), '看附件')
      check('⑥ --attach 不存在的文件:退出码 1、错误码 ATTACHMENT_NOT_FOUND', missingAttach.code === 1 && missingAttach.lines.at(-1)?.error?.code === 'ATTACHMENT_NOT_FOUND', missingAttach.raw)
    } finally {
      rmSync(attachDir, { recursive: true, force: true })
    }

    const hang = cliStreaming(['chat', '--workdir', workdir, '--title', '中止', '!hang'], (line, proc) => {
      if (line?.kind === 'signal' && typeof line.payload?.text === 'string') proc.kill('SIGINT')
    })
    const hung = await hang.done
    const hangSession = hung.lines.find((l) => l?.kind === 'session')?.sessionId
    check('② 流中 SIGINT:CLI 退出码 130', hung.code === 130, `code=${hung.code} signal=${hung.signal}\n${hung.stderr.slice(-400)}`)
    const ledger = cli('session', 'ledger', `sessionId=${hangSession}`)
    const last = ledger.lines[0]?.records?.at(-1)
    check('② 账本最后一条是 run/end 且 outcome aborted', last?.type === 'run/end' && last.data.outcome === 'aborted', JSON.stringify(last))
    const parts = (ledger.lines[0]?.records ?? []).filter((r) => r.type === 'part/end')
    check('② 半截块都带着 end(part/end 标 truncated)', parts.length > 0 && parts.every((p) => p.data.truncated === true), JSON.stringify(parts.map((p) => p.data)))
    const inFlight = cli('session', 'inFlight', `sessionId=${hangSession}`)
    check('② 中止后没有在飞的块', inFlight.lines[0] === null, JSON.stringify(inFlight.lines[0]))

    process.kill(pid, 'SIGKILL')
    for (let i = 0; i < 50 && alive(pid); i++) await sleep(100)
    check('④ kill -9 后旧后端死了、发现文件还留着(陈旧)', !alive(pid) && existsSync(discoveryFile))
    const restarted = cli('backend', 'start')
    check('④ backend start 认出陈旧发现文件、拉起新后端', restarted.code === 0 && restarted.lines[0]?.started === true && restarted.lines[0]?.pid !== pid, restarted.raw)
    const again = cli('chat', '--session', sessionId, '第二句')
    const againEnd = recordsOf(again.lines).at(-1)
    check('④ 同一会话再发一条:回复引用到历史(回显计数 2)、run/end completed', again.code === 0 && chunksOf(again.lines) === 'echo(2): 第二句' && againEnd?.type === 'run/end' && againEnd.data.outcome === 'completed', `${chunksOf(again.lines)}\n${again.raw.slice(-400)}`)
    let row
    let lastSeq
    for (let i = 0; i < 20; i++) {
      row = cli('session', 'list').lines[0]?.items?.find((item) => item.id === sessionId)
      lastSeq = cli('session', 'ledger', `sessionId=${sessionId}`).lines[0]?.records?.at(-1)?.seq
      if (row !== undefined && row.lastSeq === lastSeq) break
      await sleep(100)
    }
    check('④ session list 的 lastSeq 等于账本最后一条的 seq(轮后扩展还在追加记录,最多等 2 秒收敛)', row !== undefined && row.lastSeq === lastSeq, `${row?.lastSeq} vs ${lastSeq}`)
  }

  const status = cli('backend', 'status')
  const livePid = status.lines[0]?.pid
  check('③ 停机前后端没有子进程', typeof livePid === 'number' && children(livePid).length === 0, JSON.stringify(children(livePid ?? -1)))
  const stopped = cli('backend', 'stop')
  check('③ backend stop:退出码 0、stopped true、进程退了、发现文件删了', stopped.code === 0 && stopped.lines[0]?.stopped === true && !alive(livePid) && !existsSync(discoveryFile), stopped.raw)
  check('③ 停机后 status 答 running false', cli('backend', 'status').lines[0]?.running === false)
} finally {
  cli('backend', 'stop')
  rmSync(store, { recursive: true, force: true })
  rmSync(workdir, { recursive: true, force: true })
}

if (failures.length > 0) {
  console.error(`[chat-smoke] failed: ${failures.length} 条`)
  for (const f of failures) console.error(`  ✗ ${f}`)
  process.exit(1)
}
console.log(`[chat-smoke] ok —— S0 完成标志${real ? '(真 DeepSeek)' : '(假服务商)'}全部命中`)
