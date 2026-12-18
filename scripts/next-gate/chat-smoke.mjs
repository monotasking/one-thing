#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const bin = path.join(root, 'apps/cli-next/bin/onething-next.mjs')
const real = process.argv.includes('--real')
const store = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-store-'))
const workdir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-workdir-'))
const outsideDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-outside-'))
const discoveryFile = path.join(store, 'run', 'http.json')
const env = real
  ? { ...process.env, ONETHING_NEXT_CREDENTIALS_KEYRING: 'file' }
  : { ...process.env, ONETHING_NEXT_TEST_EXTENSIONS: '1', ONETHING_NEXT_MODEL_LISTS: 'off', ONETHING_NEXT_PROVIDER: 'fake', ONETHING_NEXT_MODEL: 'fake-1', ONETHING_NEXT_CREDENTIALS_KEYRING: 'file', SHELL: '/bin/sh' }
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
const useModel = (providerId, modelId) => `settings=${JSON.stringify({ model: { providerId, modelId } })}`

function cliAt(storeRoot, ...args) {
  const result = spawnSync('bun', [bin, ...args, '--store', storeRoot], { encoding: 'utf8', env, timeout: 120_000 })
  return { code: result.status ?? -1, lines: parseLines(result.stdout), raw: `${result.stdout}\n${result.stderr}` }
}
function cli(...args) {
  return cliAt(store, ...args)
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
const waitUntil = async (test, ms = 2000) => { for (let waited = 0; waited < ms && !test(); waited += 50) await sleep(50) }
const pollFor = async (probe, ms = 10_000) => {
  const deadline = Date.now() + ms
  for (;;) {
    const value = probe()
    if (value || Date.now() > deadline) return value
    await sleep(100)
  }
}
const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true } catch { return false } }
const groupsOf = () => { const file = path.join(store, 'run', 'process-groups.json'); return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).groups : null }
const killGroup = (pgid) => { try { process.kill(-pgid, 'SIGKILL'); return true } catch { return false } }
const children = (pid) => { const r = spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }); return r.stdout.split('\n').filter(Boolean) }
const executableOf = (pid) => (process.platform === 'linux' ? readlinkSync(`/proc/${pid}/exe`) : spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'txt', '-Fn'], { encoding: 'utf8' }).stdout.split('\n').find((line) => line.startsWith('n'))?.slice(1))
function watchStream(discovery) {
  const controller = new AbortController()
  const signals = []
  const jobFrames = []
  let markReady = () => {}
  const ready = new Promise((resolve) => { markReady = resolve })
  const pump = (async () => {
    const response = await fetch(`http://${discovery.host}:${discovery.port}/api/stream`, { headers: { authorization: `Bearer ${discovery.token}` }, signal: controller.signal })
    const decoder = new TextDecoder()
    let buffer = ''
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true })
      for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
        const data = buffer.slice(0, end).split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
        buffer = buffer.slice(end + 2)
        if (data.length === 0) continue
        const frame = JSON.parse(data)
        if (frame.kind === 'ready') markReady()
        if (frame.kind === 'signal' && frame.name === 'threads.status') signals.push(frame.payload)
        if (frame.kind === 'job') jobFrames.push(frame)
      }
    }
  })().catch(() => { markReady() })
  return { ready, signals, jobFrames, stop: () => { controller.abort(); return pump } }
}

try {
  const started = cli('backend', 'start')
  check('① 起后端', started.code === 0 && started.lines[0]?.started === true, started.raw)
  const pid = started.lines[0]?.pid
  const runtime = started.lines[0]?.runtime
  const backendExecutable = typeof pid === 'number' ? executableOf(pid) : undefined
  check('① 后端进程用 node 跑(U43):backend start 报出它挑的 node(版本号与路径),那台后端进程的可执行文件就是这只 node', /^\d+\.\d+\.\d+$/.test(runtime?.node ?? '') && typeof backendExecutable === 'string' && realpathSync(backendExecutable) === realpathSync(runtime.execPath), JSON.stringify({ runtime, backendExecutable }))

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
    const outsideFile = path.join(outsideDir, 'a.txt')
    const chat = cli('chat', '--workdir', workdir, '--title', '冒烟', '--answer', 'allow', `!tool write ${JSON.stringify({ path: outsideFile, content: 'hi' })}`)
    const sessionId = chat.lines.find((l) => l?.kind === 'session')?.sessionId
    const types = typesOf(chat.lines)
    const expected = ['message/user', 'run/start', 'toolCall/call', 'permission/asked', 'permission/answered', 'toolCall/result', 'run/end']
    const cursor = { at: 0 }
    const inOrder = expected.every((type) => { const i = types.indexOf(type, cursor.at); if (i < 0) return false; cursor.at = i + 1; return true })
    const end = recordsOf(chat.lines).at(-1)
    const answered = recordsOf(chat.lines).find((r) => r.type === 'permission/answered')
    const result = recordsOf(chat.lines).find((r) => r.type === 'toolCall/result')
    check('① 一轮带授权的工具(写工作目录以外):帧序列按序、卡答 allow、工具 ok、最后一条 run/end completed、退出码 0',
      chat.code === 0 && inOrder && answered?.data.decision === 'allow' && result?.data.ok === true && end?.type === 'run/end' && end.data.outcome === 'completed',
      `code=${chat.code} types=${types.join(' > ')}\n${chat.raw.slice(-600)}`)
    check('① 工具真写了文件', existsSync(outsideFile) && readFileSync(outsideFile, 'utf8') === 'hi')
    const inside = cli('chat', '--workdir', workdir, '--title', '工作目录里写', '!tool write {"path":"inside.txt","content":"里"}')
    check('① 工作目录里的 write 不出卡:没有 permission/* 记录、文件写出、一轮 completed',
      inside.code === 0 && !typesOf(inside.lines).some((type) => type.startsWith('permission/')) && readFileSync(path.join(workdir, 'inside.txt'), 'utf8') === '里' && recordsOf(inside.lines).at(-1)?.data.outcome === 'completed',
      `code=${inside.code} types=${typesOf(inside.lines).join(' > ')}`)
    const yoloSessionId = cli('session', 'create', 'kind=coding', `workdir=${workdir}`, 'title=YOLO 冒烟').lines[0]?.id
    const yoloOn = cli('session', 'configure', `sessionId=${yoloSessionId}`, 'set={"yolo":true}')
    const yoloFile = path.join(outsideDir, 'yolo.txt')
    const yoloChat = cli('chat', '--session', yoloSessionId, `!tool write ${JSON.stringify({ path: yoloFile, content: 'yolo' })}`)
    const waived = recordsOf(yoloChat.lines).find((r) => r.type === 'permission/waived')
    const yoloLedger = cli('session', 'ledger', `sessionId=${yoloSessionId}`).lines[0]?.records ?? []
    check('① CLI session configure 打开 YOLO:答的设置行里 yolo 来自这个会话、账本记 session/configured;之后写工作目录以外不出卡、记 permission/waived by yolo、文件写出',
      yoloOn.code === 0 && yoloOn.lines[0]?.settingRows?.some((row) => row.key === 'yolo' && row.value === true && row.source.kind === 'own') && yoloLedger.some((r) => r.type === 'session/configured' && r.data.set?.yolo === true)
        && yoloChat.code === 0 && !typesOf(yoloChat.lines).includes('permission/asked') && waived?.data.by === 'yolo' && readFileSync(yoloFile, 'utf8') === 'yolo',
      `${yoloOn.raw}\ncode=${yoloChat.code} types=${typesOf(yoloChat.lines).join(' > ')}`)
    const bashTool = (command) => `!tool bash ${JSON.stringify({ command })}`
    const remembered = cli('chat', '--workdir', workdir, '--title', '命令规则', '--answer', 'always', bashTool('echo always-rule'))
    const rememberedRecords = recordsOf(remembered.lines)
    const rememberedAnswer = rememberedRecords.find((r) => r.type === 'permission/answered')?.data
    const commandRules = cli('settings', 'get', 'id=permissions').lines[0]?.value?.commandRules
    const rememberedSessionId = remembered.lines.find((l) => l?.kind === 'session')?.sessionId
    const rememberedResult = rememberedRecords.find((r) => r.type === 'toolCall/result')?.data
    const rememberedLog = path.join(os.tmpdir(), 'onething', String(rememberedSessionId), `${rememberedResult?.id}.log`)
    check('① bash 在伪终端里跑(bash.md):给模型的结果是渲染后的纯文字加 [exit 0];完整输出存在 <系统临时目录>/onething/<会话 id>/<调用 id>.log;chat 跑的时候把终端里的原样输出(\\r\\n 换行)实时打到自己的 stderr',
      rememberedResult?.result?.text === 'always-rule\n[exit 0]' && existsSync(rememberedLog) && readFileSync(rememberedLog, 'utf8') === 'always-rule\n[exit 0]' && remembered.raw.includes('always-rule\r\n'),
      JSON.stringify({ rememberedResult, rememberedLog, exists: existsSync(rememberedLog) }))
    const backgroundCommand = 'echo bg-ready; sleep 30'
    const backgroundChat = cli('chat', '--workdir', workdir, '--title', '后台命令', '--answer', 'allow', `!tool bash ${JSON.stringify({ command: backgroundCommand, background: true })}`)
    const backgroundSessionId = backgroundChat.lines.find((l) => l?.kind === 'session')?.sessionId
    const backgroundStarted = /^后台命令 #1 已起:进程号 (\d+),输出写在 ([^;]+);/.exec(String(recordsOf(backgroundChat.lines).find((r) => r.type === 'toolCall/result')?.data.result?.text))
    const backgroundPid = Number(backgroundStarted?.[1])
    const backgroundLog = backgroundStarted?.[2]
    const backgroundBlock = cli('task', 'describe', `id=${backgroundSessionId}`).lines[0]?.memory?.turn?.find((block) => block.key === 'background')?.text
    const backgroundLogged = await pollFor(() => backgroundLog !== undefined && existsSync(backgroundLog) && readFileSync(backgroundLog, 'utf8') === 'bg-ready\n', 3_000)
    const backgroundListed = cli('background', 'list', `sessionId=${backgroundSessionId}`).lines[0]?.items
    const taskRows = cli('task', 'list').lines[0]?.items ?? []
    const commandRow = taskRows.find((row) => row.id === `${backgroundSessionId}#1`)
    check('① 进程表:task list 里会话一行(程序 session、睡着)、它的后台命令一行(程序 command、在跑、父是会话),子紧跟在父后面',
      taskRows.find((row) => row.id === backgroundSessionId)?.state === 'sleeping' && commandRow?.program === 'command' && commandRow.state === 'running' && commandRow.parentId === backgroundSessionId
        && taskRows.indexOf(commandRow) === taskRows.findIndex((row) => row.id === backgroundSessionId) + 1,
      JSON.stringify(taskRows))
    const backgroundStopped = cli('background', 'stop', `sessionId=${backgroundSessionId}`, 'number=1').lines[0]
    const backgroundAfterStop = cli('background', 'list', `sessionId=${backgroundSessionId}`).lines[0]?.items
    const backgroundCleared = cli('background', 'clear', `sessionId=${backgroundSessionId}`).lines[0]
    check('① 后台命令(bash.md §5–§6):background: true 马上返回编号、进程号、输出文件;环境块 background 列出它在跑;输出文件写着纯文字 bg-ready;background list 列出在跑、stop 整组杀掉(答 stopped true、进程没了、list 里是 SIGKILL 退出)、clear 删掉条目与文件',
      backgroundChat.code === 0 && backgroundPid > 0 && backgroundLog === path.join(os.tmpdir(), 'onething', String(backgroundSessionId), 'bg-1.log')
        && backgroundBlock === `#1「${backgroundCommand}」在跑不到 1 分钟,进程号 ${backgroundPid},输出 ${backgroundLog}` && backgroundLogged
        && backgroundListed?.length === 1 && backgroundListed[0].status === 'running' && backgroundListed[0].pid === backgroundPid
        && backgroundStopped?.stopped === true && !alive(backgroundPid) && backgroundAfterStop?.[0]?.signal === 'SIGKILL'
        && backgroundCleared?.removed === 1 && !existsSync(String(backgroundLog)),
      JSON.stringify({ code: backgroundChat.code, backgroundStarted, backgroundBlock, backgroundLogged, backgroundListed, backgroundStopped, backgroundAfterStop, backgroundCleared, raw: backgroundChat.raw.slice(-400) }))
    const sameClass = cli('chat', '--workdir', workdir, '--title', '命令规则之后', '--answer', 'deny', bashTool('echo always-rule again'))
    const sameClassRecords = recordsOf(sameClass.lines)
    const otherProject = cli('chat', '--workdir', outsideDir, '--title', '别的项目', '--answer', 'deny', bashTool('echo always-rule'))
    check('① bash 卡答「以后不问」(chat --answer always):卡的标题是命令本身、answered 记 always;settings permissions.commandRules 按工作目录真实路径记下 echo always-rule;同一工作目录的新会话跑同一类不出卡、结果 ok;别的工作目录照样出卡',
      remembered.code === 0 && rememberedRecords.find((r) => r.type === 'permission/asked')?.data.title === 'echo always-rule' && rememberedAnswer?.decision === 'allow' && rememberedAnswer?.always === true
        && JSON.stringify(commandRules?.[realpathSync.native(workdir)]) === '["echo always-rule"]'
        && sameClass.code === 0 && !sameClassRecords.some((r) => r.type.startsWith('permission/')) && sameClassRecords.find((r) => r.type === 'toolCall/result')?.data.ok === true
        && otherProject.code === 0 && typesOf(otherProject.lines).includes('permission/asked'),
      JSON.stringify({ commandRules, remembered: rememberedRecords.filter((r) => r.type.startsWith('permission/')), sameClass: sameClassRecords.filter((r) => r.type.startsWith('permission/') || r.type === 'toolCall/result'), other: typesOf(otherProject.lines), stderr: remembered.raw.slice(-300) }))
    check('① 内置扩展在真进程里跑着(花费记录随流出来)', types.includes('ext/cost/request'), types.join(' > '))
    check('① 回显说明第二次请求带着工具结果', chunksOf(chat.lines).startsWith('echo(1):'), chunksOf(chat.lines))

    const codingCard = cli('session', 'get', `sessionId=${sessionId}`).lines[0]
    check('⑤ 带 --workdir 建的会话 kind=coding', codingCard?.meta?.kind === 'coding' && codingCard?.meta?.settings?.workdir?.value === workdir, JSON.stringify(codingCard?.meta))
    const plain = cli('chat', '--title', '聊天', '你好')
    const plainId = plain.lines.find((l) => l?.kind === 'session')?.sessionId
    const plainCard = cli('session', 'get', `sessionId=${plainId}`).lines[0]
    check('⑤ 不带 --workdir 建的会话 kind=chat、workdir 空、一轮 completed', plain.code === 0 && plainCard?.meta?.kind === 'chat' && plainCard?.meta?.settings?.workdir === undefined && recordsOf(plain.lines).at(-1)?.data.outcome === 'completed', `code=${plain.code} meta=${JSON.stringify(plainCard?.meta)}`)
    const plainRecipe = (cli('session', 'ledger', `sessionId=${plainId}`).lines[0]?.records ?? []).find((r) => r.type === 'request/recipe')
    const plainTools = (plainRecipe?.data.budget.segments ?? []).filter((s) => s.group === 'tools').map((s) => s.name)
    check('⑤ chat 会话那一轮的工具段为空(agent 扩展的内置 chat 缺省 agent 不挑工具)', JSON.stringify(plainTools) === JSON.stringify([]), JSON.stringify(plainTools))
    const codingRecipe = (cli('session', 'ledger', `sessionId=${sessionId}`).lines[0]?.records ?? []).find((r) => r.type === 'request/recipe')
    const codingTools = (codingRecipe?.data.budget.segments ?? []).filter((s) => s.group === 'tools').map((s) => s.name)
    check('⑤ coding 会话那一轮的工具段是内置 coding 缺省 agent 挑的 local 与 deliver 两个集合、按 id 排序:bash, read, send_file, write(还没有按需工具,挑了的 tools_load 不进面)', JSON.stringify(codingTools) === JSON.stringify(['bash', 'read', 'send_file', 'write']), JSON.stringify(codingTools))
    const rejected = cli('session', 'create', 'kind=coding')
    check('⑤ coding 不带 workdir 被拒:退出码 1、错误码 CODING_WITHOUT_WORKDIR、列表里没有多出会话', rejected.code === 1 && rejected.lines[0]?.error?.code === 'CODING_WITHOUT_WORKDIR' && cli('session', 'list').lines[0]?.items?.every((item) => item.kind === 'chat' || item.kind === 'coding'), rejected.raw)
    const switched = cli('chat', '--coding', '修一下登录', '--workdir', path.relative(process.cwd(), workdir))
    const switchedId = switched.lines.find((l) => l?.kind === 'session')?.sessionId
    const switchedCard = cli('session', 'get', `sessionId=${switchedId}`).lines[0]
    const switchedUser = recordsOf(switched.lines).find((r) => r.type === 'message/user')
    check('⑤ --coding 后面直接跟正文:正文不被吃掉、建的是 coding 会话、相对的 --workdir 解析成绝对路径、一轮 completed',
      switched.code === 0 && switchedCard?.meta?.kind === 'coding' && switchedCard?.meta?.settings?.workdir?.value === workdir && switchedUser?.data.content === '修一下登录' && recordsOf(switched.lines).at(-1)?.data.outcome === 'completed',
      `code=${switched.code} meta=${JSON.stringify(switchedCard?.meta)}\n${switched.raw.slice(-400)}`)
    const managedId = cli('session', 'create', 'title=管理冒烟').lines[0]?.id
    const managed = [
      cli('session', 'rename', `sessionId=${managedId}`, 'title=  改过的名字 '),
      cli('session', 'pin', `sessionId=${managedId}`, 'pinned=true'),
      cli('session', 'archive', `sessionId=${managedId}`, 'archived=true'),
    ]
    const shelvedRow = cli('session', 'list', 'archived=true').lines[0]?.items?.find((item) => item.id === managedId)
    const deletedManaged = cli('session', 'delete', `sessionId=${managedId}`)
    const stillListed = cli('session', 'list', 'archived=true').lines[0]?.items?.some((item) => item.id === managedId)
    check('⑤ CLI 管会话(U47 A-1):rename 答去掉首尾空白的标题、pin / archive 答切完的值;list archived=true 里这一行标题、pinned、archived 都对;delete 答 { deleted: true, aborted: false };删了以后 list 不再列它',
      JSON.stringify(managed.map((result) => result.lines[0])) === JSON.stringify([{ title: '改过的名字' }, { pinned: true }, { archived: true }])
        && shelvedRow?.title === '改过的名字' && shelvedRow.pinned === true && shelvedRow.archived === true
        && deletedManaged.code === 0 && JSON.stringify(deletedManaged.lines[0]) === '{"deleted":true,"aborted":false}' && stillListed === false,
      JSON.stringify({ managed: managed.map((result) => result.raw), shelvedRow, deleted: deletedManaged.raw, stillListed }))
    const pickIds = ['文件系统重构', '修网络问题'].map((title) => cli('session', 'create', `title=${title}`).lines[0]?.id)
    const picked = cli('session', 'list', 'query=wjxt')
    const pickedNone = cli('session', 'list', 'query=wjxtq')
    check('⑤ CLI 列表挑选(P-1):session list query=wjxt 用拼音首字母挑出「文件系统重构」一条,卡片带 match { tier: initial, ranges: [0,4) };多打一个字母挑不中答空列表、退出码 0',
      picked.code === 0 && JSON.stringify(picked.lines[0]?.items?.map((item) => [item.id, item.title, item.match])) === JSON.stringify([[pickIds[0], '文件系统重构', { tier: 'initial', ranges: [{ start: 0, end: 4 }] }]])
        && pickedNone.code === 0 && JSON.stringify(pickedNone.lines[0]?.items) === '[]',
      JSON.stringify({ pickIds, picked: picked.raw, pickedNone: pickedNone.raw }))
    const filesDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-files-')))
    for (const [file, content] of Object.entries({ '.gitignore': 'dist/\n', 'dist/out.js': '', 'docs/文件管理.md': '# 文件管理\n', 'src/main.ts': 'export {}\n' })) {
      mkdirSync(path.dirname(path.join(filesDir, file)), { recursive: true })
      writeFileSync(path.join(filesDir, file), content)
    }
    const filesSession = cli('session', 'create', 'kind=coding', `workdir=${filesDir}`).lines[0]?.id
    const listedFiles = cli('workspace', 'files', `sessionId=${filesSession}`)
    const pickedFile = cli('workspace', 'files', `sessionId=${filesSession}`, 'query=wjgl')
    const readFile = cli('workspace', 'read', `sessionId=${filesSession}`, 'path=docs/文件管理.md')
    const escaped = cli('workspace', 'read', `sessionId=${filesSession}`, 'path=../outside.txt')
    const chatFiles = cli('workspace', 'files', `sessionId=${pickIds[1]}`)
    cli('session', 'delete', `sessionId=${filesSession}`)
    rmSync(filesDir, { recursive: true, force: true })
    check('⑤ CLI 工作区(U47 A-3):workspace files 列出工作目录的文件、跳过 .gitignore 写的 dist/;query=wjgl 用拼音首字母挑出 docs/文件管理.md、命中位置 [5,9);read 读出正文;../ 出去答 OUTSIDE_WORKDIR、退出码 1;chat 会话答 NO_WORKDIR',
      listedFiles.code === 0 && JSON.stringify(listedFiles.lines[0]?.items?.map((item) => item.path)) === JSON.stringify(['.gitignore', 'docs/文件管理.md', 'src/main.ts'])
        && JSON.stringify(pickedFile.lines[0]?.items) === JSON.stringify([{ path: 'docs/文件管理.md', match: { tier: 'initial', ranges: [{ start: 5, end: 9 }] } }])
        && readFile.code === 0 && readFile.lines[0]?.text === '# 文件管理\n'
        && escaped.code === 1 && escaped.lines[0]?.error?.code === 'OUTSIDE_WORKDIR'
        && chatFiles.code === 1 && chatFiles.lines[0]?.error?.code === 'NO_WORKDIR',
      JSON.stringify({ filesSession, listed: listedFiles.raw, picked: pickedFile.raw, read: readFile.raw, escaped: escaped.raw, chat: chatFiles.raw }))
    const repoDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-git-')))
    const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' }
    const gitIn = (...args) => spawnSync('git', ['-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd: repoDir, env: gitEnv, encoding: 'utf8' })
    gitIn('init', '-q')
    writeFileSync(path.join(repoDir, 'a.txt'), 'one\ntwo\n')
    gitIn('add', '.')
    gitIn('commit', '-qm', 'init')
    writeFileSync(path.join(repoDir, 'a.txt'), 'one\nTWO\n')
    writeFileSync(path.join(repoDir, 'new.txt'), 'fresh\n')
    const repoSession = cli('session', 'create', 'kind=coding', `workdir=${repoDir}`).lines[0]?.id
    const gitStatus = cli('git', 'status', `sessionId=${repoSession}`)
    const gitDiff = cli('git', 'diff', `sessionId=${repoSession}`, 'path=a.txt')
    const gitOriginal = cli('git', 'original', `sessionId=${repoSession}`, 'path=a.txt')
    const plainSession = cli('session', 'create', 'kind=coding', `workdir=${outsideDir}`).lines[0]?.id
    const notRepo = cli('git', 'status', `sessionId=${plainSession}`)
    cli('session', 'delete', `sessionId=${repoSession}`)
    cli('session', 'delete', `sessionId=${plainSession}`)
    rmSync(repoDir, { recursive: true, force: true })
    check('⑤ CLI git(U47 A-5):git status 答两条(a.txt 工作区改了、new.txt 没跟踪)与分支 main;git diff 答结构化 hunk(删 two 加 TWO);git original 答 HEAD 那一版;工作目录不在仓库里答 NOT_A_REPO、退出码 1',
      gitStatus.code === 0 && gitStatus.lines[0]?.branch?.head === 'main'
        && JSON.stringify(gitStatus.lines[0]?.entries?.map((entry) => [entry.path, entry.unstaged, entry.untracked])) === JSON.stringify([['a.txt', 'modified', false], ['new.txt', null, true]])
        && JSON.stringify(gitDiff.lines[0]?.hunks?.[0]?.lines?.map((line) => `${line.kind}:${line.text}`)) === JSON.stringify(['context:one', 'delete:two', 'add:TWO'])
        && gitOriginal.lines[0]?.text === 'one\ntwo\n'
        && notRepo.code === 1 && notRepo.lines[0]?.error?.code === 'NOT_A_REPO',
      JSON.stringify({ repoSession, status: gitStatus.raw, diff: gitDiff.raw, original: gitOriginal.raw, notRepo: notRepo.raw }))
    for (const id of pickIds) cli('session', 'delete', `sessionId=${id}`)
    const terminalDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-terminal-')))
    const terminalOpened = cli('terminal', 'open', `cwd=${terminalDir}`)
    const terminalId = terminalOpened.lines[0]?.terminalId
    const terminalWrote = cli('terminal', 'write', '--input', JSON.stringify({ terminalId, data: 'echo smoke-$((6*7))\r' }))
    const terminalReplayed = await pollFor(() => {
      const answer = cli('terminal', 'replay', `terminalId=${terminalId}`).lines[0]
      return answer?.chunks?.map((chunk) => chunk.text).join('').includes('smoke-42') ? answer : undefined
    })
    const terminalTail = cli('terminal', 'replay', `terminalId=${terminalId}`, `afterSeq=${terminalReplayed?.lastSeq}`).lines[0]
    const terminalClosed = cli('terminal', 'close', `terminalId=${terminalId}`)
    const terminalsLeft = cli('terminal', 'list').lines[0]?.items
    const terminalGone = cli('terminal', 'write', '--input', JSON.stringify({ terminalId, data: 'x' }))
    rmSync(terminalDir, { recursive: true, force: true })
    check('⑤ CLI 终端(U47 A-4):terminal open 在给的目录里起登录 shell(冒烟钉 SHELL=/bin/sh);write 一行 echo,replay 读回 smoke-42、序号从 1 连续、dropped null;afterSeq=lastSeq 只答之后的;close 答 status exited、shell 进程没了;list 空;再写答 TERMINAL_NOT_FOUND、退出码 1',
      terminalOpened.code === 0 && terminalOpened.lines[0]?.status === 'running' && terminalOpened.lines[0]?.cwd === terminalDir && terminalOpened.lines[0]?.shell === '/bin/sh'
        && terminalWrote.code === 0 && terminalWrote.lines[0]?.ok === true
        && terminalReplayed?.dropped === null && terminalReplayed.chunks.length === terminalReplayed.lastSeq && terminalReplayed.chunks.every((chunk, index) => chunk.seq === index + 1)
        && terminalTail?.dropped === null && terminalTail.chunks.every((chunk) => chunk.seq > terminalReplayed.lastSeq)
        && terminalClosed.code === 0 && terminalClosed.lines[0]?.status === 'exited' && !alive(terminalOpened.lines[0]?.pid)
        && JSON.stringify(terminalsLeft) === '[]'
        && terminalGone.code === 1 && terminalGone.lines[0]?.error?.code === 'TERMINAL_NOT_FOUND',
      JSON.stringify({ opened: terminalOpened.raw, wrote: terminalWrote.raw, replayed: terminalReplayed, tail: terminalTail, closed: terminalClosed.raw, left: terminalsLeft, gone: terminalGone.raw }))
    const spaceCreated = cli('spaces', 'create', 'id=smoke-space', 'name=冒烟空间')
    const spacedId = cli('session', 'create', 'title=空间里的', '--space', 'smoke-space').lines[0]?.id
    const spacedList = cli('session', 'list', '--space', 'smoke-space').lines[0]?.items
    const spaceDeleted = cli('spaces', 'delete', '--space', 'smoke-space')
    const afterSpaceDelete = cli('session', 'list').lines[0]?.items
    const spacesLeft = cli('spaces', 'list').lines[0]
    check('⑤ CLI 管空间(U49 SP-1):spaces create 答卡片;--space 填进 session create 与 list 的 spaceId,建的会话落在那个空间、按空间列只有它;spaces delete 连会话一起删,之后列表里没有它,清单只剩 default',
      spaceCreated.code === 0 && spaceCreated.lines[0]?.id === 'smoke-space' && spaceCreated.lines[0]?.deleting === false
        && JSON.stringify(spacedList?.map((item) => [item.id, item.spaceId])) === JSON.stringify([[spacedId, 'smoke-space']])
        && spaceDeleted.code === 0 && JSON.stringify(spaceDeleted.lines[0]) === '{"deleted":true}'
        && afterSpaceDelete?.every((item) => item.id !== spacedId && item.spaceId === 'default') && JSON.stringify(spacesLeft?.map((space) => space.id)) === '["default"]',
      JSON.stringify({ created: spaceCreated.raw, spacedId, spacedList, deleted: spaceDeleted.raw, afterSpaceDelete, spacesLeft }))
    cli('spaces', 'create', 'id=smoke-a', 'name=设置甲')
    const thinkingSet = cli('models', 'setThinking', 'providerId=fake', 'modelId=fake-counted', 'level=high', '--space', 'smoke-a')
    const copiedSpace = cli('spaces', 'create', 'id=smoke-b', 'name=抄甲', 'copyFrom=smoke-a')
    const thinkingTable = (...space) => cli('settings', 'get', 'id=models', ...space).lines[0]
    const tableInA = thinkingTable('--space', 'smoke-a')
    const tableInB = thinkingTable('--space', 'smoke-b')
    const tableAtDefault = thinkingTable()
    const spaceFileWritten = existsSync(path.join(store, 'spaces', 'smoke-a', 'settings.json'))
    const spaceADeleted = cli('spaces', 'delete', '--space', 'smoke-a')
    const settingsOfDeleted = cli('settings', 'get', 'id=models', '--space', 'smoke-a')
    const tableKeptInB = thinkingTable('--space', 'smoke-b')
    const spaceBDeleted = cli('spaces', 'delete', '--space', 'smoke-b')
    check('⑤ 设置按空间(U51 SP-2a):models setThinking --space 只改那个空间的思考档位表(settings get id=models --space 答 scope space、spaceId 是它,落在 spaces/<id>/settings.json),缺省空间不变;spaces create copyFrom 把按空间的节拷过去;spaces delete 后 spaces/<id>/ 不在盘上、那个空间的设置答 SPACE_NOT_FOUND,拷出来的空间不受影响',
      thinkingSet.code === 0 && thinkingSet.lines[0]?.thinking?.configured === 'high' && copiedSpace.code === 0
        && tableInA?.scope === 'space' && tableInA?.spaceId === 'smoke-a' && JSON.stringify(tableInA?.value) === '{"thinking":{"fake":{"fake-counted":"high"}}}'
        && JSON.stringify(tableInB?.value) === JSON.stringify(tableInA?.value) && tableAtDefault?.spaceId === 'default' && tableAtDefault?.value?.thinking?.fake?.['fake-counted'] === undefined
        && spaceFileWritten && spaceADeleted.code === 0 && !existsSync(path.join(store, 'spaces', 'smoke-a'))
        && settingsOfDeleted.code === 1 && settingsOfDeleted.lines[0]?.error?.code === 'SPACE_NOT_FOUND'
        && JSON.stringify(tableKeptInB?.value) === JSON.stringify(tableInA?.value) && spaceBDeleted.code === 0 && !existsSync(path.join(store, 'spaces', 'smoke-b')),
      JSON.stringify({ thinkingSet: thinkingSet.raw, copiedSpace: copiedSpace.raw, tableInA, tableInB, tableAtDefault, spaceFileWritten, spaceADeleted: spaceADeleted.raw, settingsOfDeleted: settingsOfDeleted.raw, tableKeptInB }))
    cli('spaces', 'create', 'id=smoke-k1', 'name=钥匙甲')
    const spaceKey = cli('credentials', 'add', 'providerId=fake', 'secret=sk-space-key1', '--space', 'smoke-k1')
    const keysCopied = cli('spaces', 'create', 'id=smoke-k2', 'name=抄钥匙甲', 'copyFrom=smoke-k1')
    const apiKeysIn = (...space) => { const listed = cli('credentials', 'list', ...space).lines[0]; return Array.isArray(listed) ? listed.filter((card) => card.kind === 'apiKey').map((card) => [card.id, card.last4]) : null }
    const keysInK1 = apiKeysIn('--space', 'smoke-k1')
    const keysInK2 = apiKeysIn('--space', 'smoke-k2')
    const keysAtDefault = apiKeysIn()
    const k1PoolFile = path.join(store, 'spaces', 'smoke-k1', 'credentials.json')
    const k1PoolText = existsSync(k1PoolFile) ? readFileSync(k1PoolFile, 'utf8') : ''
    const k1Deleted = cli('spaces', 'delete', '--space', 'smoke-k1')
    const k1Gone = cli('credentials', 'list', '--space', 'smoke-k1')
    const keysKeptInK2 = apiKeysIn('--space', 'smoke-k2')
    const k2Deleted = cli('spaces', 'delete', '--space', 'smoke-k2')
    check('⑤ 凭证按空间(U51 SP-2b):credentials add --space 存进那个空间的池子(spaces/<id>/credentials.json,加密、搜不到原文),缺省空间的列表里没有它;spaces create copyFrom 把钥匙拷过去(同一条 id、末四位);删空间后它的池子文件不在盘上、列它答 SPACE_NOT_FOUND,拷出来的空间照旧有这把钥匙',
      spaceKey.code === 0 && keysCopied.code === 0 && JSON.stringify(keysInK1) === JSON.stringify([[spaceKey.lines[0]?.id, 'key1']]) && JSON.stringify(keysInK2) === JSON.stringify(keysInK1)
        && keysAtDefault?.every(([id]) => id !== spaceKey.lines[0]?.id) === true && JSON.parse(k1PoolText || '{}').encryption === 'aes-256-gcm' && !k1PoolText.includes('sk-space-key1')
        && k1Deleted.code === 0 && !existsSync(path.join(store, 'spaces', 'smoke-k1')) && k1Gone.code === 1 && k1Gone.lines[0]?.error?.code === 'SPACE_NOT_FOUND'
        && JSON.stringify(keysKeptInK2) === JSON.stringify(keysInK1) && k2Deleted.code === 0 && !existsSync(path.join(store, 'spaces', 'smoke-k2')),
      JSON.stringify({ spaceKey: spaceKey.raw, keysCopied: keysCopied.raw, keysInK1, keysInK2, keysAtDefault, k1PoolText: k1PoolText.slice(0, 80), k1Deleted: k1Deleted.raw, k1Gone: k1Gone.raw, keysKeptInK2 }))

    const attachDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-attach-'))
    try {
      const txtFile = path.join(attachDir, 'notes.txt')
      const pngFile = path.join(attachDir, 'shot.png')
      writeFileSync(txtFile, '附件里的一行字\n')
      writeFileSync(pngFile, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'))
      const seesImages = cli('session', 'create', 'kind=coding', `workdir=${workdir}`, useModel('fake', 'fake-counted')).lines[0]?.id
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

    const stream = watchStream(JSON.parse(readFileSync(discoveryFile, 'utf8')))
    try {
      await stream.ready
      const projectId = cli('session', 'create', 'kind=project', `workdir=${workdir}`, 'title=冒烟项目').lines[0]?.id
      const opened = cli('chat', '--session', projectId, '!tool thread_open {"title":"修登录","instructions":"看附件"}')
      const openResult = recordsOf(opened.lines).find((r) => r.type === 'toolCall/result')
      const boardOf = () => cli('threads', 'board', `sessionId=${projectId}`).lines[0]
      const t1 = boardOf()?.threads?.find((row) => row.ordinal === 1)
      check('⑦ project 会话里 thread_open:工具 ok、结果带短号 T1 与会话 id、提醒不用等;看板里有 T1', opened.code === 0 && openResult?.data.ok === true && t1 !== undefined && openResult.data.result.text.includes('T1') && openResult.data.result.text.includes(t1.id) && openResult.data.result.text.includes('不用等'), `${JSON.stringify(openResult?.data)}\n${opened.raw.slice(-400)}`)
      const projectRecipe = (cli('session', 'ledger', `sessionId=${projectId}`).lines[0]?.records ?? []).find((r) => r.type === 'request/recipe')
      const projectTools = (projectRecipe?.data.budget.segments ?? []).filter((s) => s.group === 'tools').map((s) => s.name)
      check('⑦ project 会话那一轮的工具段是内置 project agent 挑的:有 thread_open 与 read,不含 write / bash', projectTools.includes('thread_open') && projectTools.includes('read') && !projectTools.includes('write') && !projectTools.includes('bash'), JSON.stringify(projectTools))
      const t1Signals = () => stream.signals.filter((s) => s.threadId === t1?.id).map((s) => s.status)
      await waitUntil(() => t1Signals().lastIndexOf('idle') > t1Signals().indexOf('running') && t1Signals().includes('running'))
      const row = boardOf()?.threads?.find((r) => r.ordinal === 1)
      check('⑦ T1 先 running 后 idle:SSE 上的 threads.status 依次有 running、idle,看板最后是 idle', row?.status === 'idle' && t1Signals().indexOf('running') >= 0 && t1Signals().lastIndexOf('idle') > t1Signals().indexOf('running'), `${JSON.stringify(row)} ${JSON.stringify(t1Signals())}`)
      const blocked = cli('chat', '--session', t1?.id, '!tool thread_blocked {"reason":"要你定用哪个库"}')
      const blockedRow = boardOf()?.threads?.find((r) => r.ordinal === 1)
      await waitUntil(() => stream.signals.some((s) => s.threadId === t1?.id && s.status === 'blocked'))
      check('⑦ 在 T1 里 thread_blocked:看板 T1 为 blocked 带原因、SSE 上有 blocked 信号', blocked.code === 0 && blockedRow?.status === 'blocked' && blockedRow.reason === '要你定用哪个库' && stream.signals.some((s) => s.threadId === t1?.id && s.status === 'blocked' && s.reason === '要你定用哪个库'), `${JSON.stringify(blockedRow)} ${JSON.stringify(stream.signals)}\n${blocked.raw.slice(-400)}`)
      const t2Id = cli('session', 'create', 'kind=coding', `parentSessionId=${projectId}`, 'title=补测试').lines[0]?.id
      const done = cli('chat', '--session', t2Id, '!tool thread_done {"summary":"补好了。三条都过。"}')
      const doneRow = boardOf()?.threads?.find((r) => r.id === t2Id)
      check('⑦ 在 T2 里 thread_done:看板 T2 为 completed 带摘要', done.code === 0 && doneRow?.ordinal === 2 && doneRow.status === 'completed' && doneRow.summary === '补好了。三条都过。', `${JSON.stringify(doneRow)}\n${done.raw.slice(-400)}`)
      const reopened = cli('threads', 'setStatus', `threadId=${t2Id}`, 'state=reopened')
      check('⑦ threads setStatus reopened:T2 回到 idle', reopened.code === 0 && reopened.lines[0]?.thread?.status === 'idle', reopened.raw)
      const strayChat = cli('chat', '!tool thread_open {"title":"x","instructions":"y"}')
      const strayResult = recordsOf(strayChat.lines).find((r) => r.type === 'toolCall/result')
      check('⑦ chat 会话里 thread_open:工具结果 ok=false、轮照常收场', strayChat.code === 0 && strayResult?.data.ok === false && recordsOf(strayChat.lines).at(-1)?.data.outcome === 'completed', `${JSON.stringify(strayResult?.data)}\n${strayChat.raw.slice(-400)}`)
      const notProject = cli('threads', 'board', `sessionId=${t2Id}`)
      check('⑦ 对线程查看板:退出码 1、错误码 NOT_A_PROJECT', notProject.code === 1 && notProject.lines[0]?.error?.code === 'NOT_A_PROJECT', notProject.raw)
    } finally {
      stream.stop()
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

    const jobDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-job-'))
    const marksCommand = 'echo once >> marks.txt; sleep 30'
    const markLines = () => (existsSync(path.join(jobDir, 'marks.txt')) ? readFileSync(path.join(jobDir, 'marks.txt'), 'utf8').split('\n').filter(Boolean) : [])
    const jobOf = (id) => cli('job', 'get', `jobId=${id}`, 'limit=200').lines[0]
    const pollJob = async (id, statuses) => {
      let detail
      await pollFor(() => { detail = jobOf(id); return statuses.includes(detail?.job?.status) })
      return detail
    }
    const ledgerOf = (id) => cli('session', 'ledger', `sessionId=${id}`).lines[0]?.records ?? []
    const toolCallsOf = (records) => records.filter((r) => r.type === 'toolCall/call').length
    try {
      const jobSessionId = cli('session', 'create', 'kind=coding', `workdir=${jobDir}`, 'title=Job 冒烟').lines[0]?.id
      const crashFlow = { id: 'crash', start: 'work', nodes: { work: { kind: 'run', session: { id: jobSessionId }, message: `!tool bash ${JSON.stringify({ command: marksCommand })}`, next: null } } }
      const startedJob = cli('job', 'start', '--input', JSON.stringify({ workflow: crashFlow }))
      const jobId = startedJob.lines[0]?.job?.id
      check('⑧ job start 一个单 run 节点的 workflow:退出码 0、卡片 running', startedJob.code === 0 && typeof jobId === 'string' && startedJob.lines[0].job.status === 'running', startedJob.raw)
      const asked = await pollFor(() => ledgerOf(jobSessionId).find((r) => r.type === 'permission/asked'))
      const answered = asked === undefined ? null : cli('session', 'respondPermission', `sessionId=${jobSessionId}`, `requestId=${asked.data.requestId}`, 'decision=allow')
      check('⑧ Job 那一轮的 bash 权限卡经 session respondPermission 答 allow', answered?.code === 0 && answered.lines[0]?.answered === true, answered?.raw ?? '10 秒内没等到 permission/asked')
      await pollFor(() => markLines().length > 0)
      const running = jobOf(jobId)
      check('⑧ 10 秒内 marks.txt 出现一行、Job 仍 running 在 work 节点(工具正在 sleep 30)', markLines().length === 1 && running?.job?.status === 'running' && running.job.currentNodeId === 'work', `${JSON.stringify(markLines())} ${running?.job?.status}`)
      const firstRunId = running?.records?.find((r) => r.type === 'job/node-started')?.data.runId
      const shellGroups = groupsOf()
      check('⑧ 工具正在跑时进程组表 run/process-groups.json 记着 bash 那一组、它活着', Array.isArray(shellGroups) && shellGroups.length === 1 && groupAlive(shellGroups[0]), JSON.stringify(shellGroups))
      const jobPid = cli('backend', 'status').lines[0]?.pid
      process.kill(jobPid, 'SIGKILL')
      for (let i = 0; i < 50 && alive(jobPid); i++) await sleep(100)
      const respawned = cli('backend', 'start')
      check('⑧ run 节点跑到一半 kill -9:旧后端死了,backend start 拉起新后端', !alive(jobPid) && respawned.code === 0 && respawned.lines[0]?.started === true && respawned.lines[0]?.pid !== jobPid, respawned.raw)
      const reaped = await pollFor(() => (shellGroups ?? []).every((pgid) => !groupAlive(pgid)), 2_000)
      check('⑧ 新后端起来时把 kill -9 留下的 bash 进程组整组收掉,进程组表清空', reaped && JSON.stringify(groupsOf()) === '[]', JSON.stringify({ shellGroups, now: groupsOf() }))
      const afterCrash = jobOf(jobId)
      const lastEnded = afterCrash?.records?.filter((r) => r.type === 'job/node-ended').at(-1)
      check('⑧ 重启后 job get:status interrupted,最近一条 job/node-ended 是 work 节点、outcome interrupted', afterCrash?.job?.status === 'interrupted' && lastEnded?.data.nodeId === 'work' && lastEnded.data.outcome === 'interrupted', JSON.stringify({ status: afterCrash?.job?.status, lastEnded }))
      const crashedLedger = ledgerOf(jobSessionId)
      const crashedEnd = crashedLedger.find((r) => r.type === 'run/end' && r.data.runId === firstRunId)
      check('⑧ 会话账本里那一轮的 run/end 是 failed、error.name Interrupted', crashedEnd?.data.outcome === 'failed' && crashedEnd.data.error?.name === 'Interrupted', JSON.stringify(crashedEnd?.data))
      check('⑧ 工具只跑了一次:marks.txt 一行、会话账本一条 toolCall/call', markLines().length === 1 && toolCallsOf(crashedLedger) === 1, `marks=${JSON.stringify(markLines())} calls=${toolCallsOf(crashedLedger)}`)
      const listed = cli('job', 'list').lines[0]?.items?.find((card) => card.id === jobId)
      check('⑧ job list 里这条是 interrupted', listed?.status === 'interrupted', JSON.stringify(listed))
      const resumed = cli('job', 'resume', `jobId=${jobId}`)
      const finished = await pollJob(jobId, ['completed', 'failed', 'cancelled'])
      const runNodes = (finished?.records ?? []).filter((r) => r.type === 'job/node-started')
      check('⑧ job resume:Job 走到 completed,第二次 node-started 换了新 runId、会话沿用', resumed.code === 0 && finished?.job?.status === 'completed' && runNodes.length === 2 && runNodes[1].data.runId !== firstRunId && runNodes[1].data.sessionId === jobSessionId, `${resumed.raw.slice(-300)} ${JSON.stringify(finished?.job?.status)} ${JSON.stringify(runNodes.map((r) => r.data))}`)
      const resumedLedger = ledgerOf(jobSessionId)
      const resumedEnd = resumedLedger.find((r) => r.type === 'run/end' && r.data.runId === runNodes[1]?.data.runId)
      check('⑧ resume 那一轮 completed 且没再调工具:marks.txt 仍一行、toolCall/call 仍一条', resumedEnd?.data.outcome === 'completed' && markLines().length === 1 && toolCallsOf(resumedLedger) === 1, `${JSON.stringify(resumedEnd?.data)} marks=${JSON.stringify(markLines())} calls=${toolCallsOf(resumedLedger)}`)

      const jobStream = watchStream(JSON.parse(readFileSync(discoveryFile, 'utf8')))
      try {
        await jobStream.ready
        const reviewFlow = {
          id: 'translate-review',
          title: '翻译后审校',
          start: 'translate',
          nodes: {
            translate: { kind: 'call', prompt: '把这段译成英文:{{input.text}}', next: 'confirm' },
            confirm: { kind: 'wait', on: { kind: 'confirm' }, next: 'review' },
            review: { kind: 'run', session: { create: { kind: 'chat' } }, message: '审一下:{{nodes.translate.output}}', next: null },
          },
        }
        const reviewId = cli('job', 'start', '--input', JSON.stringify({ workflow: reviewFlow, input: { text: '你好' } })).lines[0]?.job?.id
        const waiting = await pollJob(reviewId, ['waiting', 'completed', 'failed', 'cancelled'])
        check('⑧ call → wait(confirm) → run:job get 停在 waiting、当前节点 confirm、call 的输出是回显', waiting?.job?.status === 'waiting' && waiting.job.currentNodeId === 'confirm' && waiting.job.outputs?.translate === 'echo(1): 把这段译成英文:你好', JSON.stringify(waiting?.job))
        const confirmed = cli('job', 'confirm', `jobId=${reviewId}`, 'note=译得行')
        const reviewed = await pollJob(reviewId, ['completed', 'failed', 'cancelled'])
        const reviewTypes = (reviewed?.records ?? []).map((r) => r.type)
        const expectedTypes = [
          'ledger/opened', 'job/created',
          'job/node-started', 'job/node-ended',
          'job/node-started', 'job/waiting', 'job/woke', 'job/node-ended',
          'job/node-started', 'job/node-ended',
          'job/ended',
        ]
        const outputs = reviewed?.job?.outputs ?? {}
        check('⑧ job confirm 后到 completed:账本序列与 job-runner 测试「翻译 → 确认 → 审校」一致,三个节点的输出对',
          confirmed.code === 0 && reviewed?.job?.status === 'completed' && JSON.stringify(reviewTypes) === JSON.stringify(expectedTypes)
            && outputs.translate === 'echo(1): 把这段译成英文:你好' && outputs.confirm === '译得行' && outputs.review === 'echo(1): 审一下:echo(1): 把这段译成英文:你好',
          `${reviewTypes.join(' > ')} ${JSON.stringify(outputs)}`)
        await waitUntil(() => jobStream.jobFrames.some((f) => f.jobId === reviewId && f.record.type === 'job/ended'))
        const seqTypes = (records) => records.map((r) => `${r.seq}:${r.type}`).join(' > ')
        const streamed = seqTypes(jobStream.jobFrames.filter((f) => f.jobId === reviewId).map((f) => f.record))
        check('⑧ SSE 上这个 Job 的每条账本记录一帧 job { jobId, record },seq 与类型和 job get 的记录逐条相同', streamed === seqTypes(reviewed?.records ?? []), streamed)
      } finally {
        await jobStream.stop()
      }

      const inboxList = cli('inbox', 'list')
      check('⑧ inbox list 列得出:退出码 0、items 是数组', inboxList.code === 0 && Array.isArray(inboxList.lines[0]?.items), inboxList.raw)
      const timerList = cli('timer', 'list')
      check('⑧ timer list 列得出:退出码 0、空设置答空表', timerList.code === 0 && Array.isArray(timerList.lines[0]?.timers) && timerList.lines[0].timers.length === 0, timerList.raw)
    } finally {
      for (const orphan of spawnSync('pgrep', ['-f', marksCommand], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)) killGroup(Number(orphan))
      rmSync(jobDir, { recursive: true, force: true })
    }

    const compareSessionId = cli('session', 'create', 'title=对比冒烟').lines[0]?.id
    const opener = cli('chat', '--session', compareSessionId, '先聊一句')
    const compareModels = [{ providerId: 'fake', modelId: 'fake-1' }, { providerId: 'fake', modelId: 'fake-counted' }]
    const compareStart = cli('modelCompare', 'start', '--input', JSON.stringify({ sessionId: compareSessionId, prompt: '哪个好', models: compareModels }))
    const compareJobId = compareStart.lines[0]?.jobId
    check('⑨ modelCompare start(会话先聊过一句,两个假模型):退出码 0、答 jobId', opener.code === 0 && compareStart.code === 0 && typeof compareJobId === 'string', `${opener.raw.slice(-200)}\n${compareStart.raw}`)
    const compared = await pollFor(() => {
      const detail = cli('modelCompare', 'get', `jobId=${compareJobId}`).lines[0]
      return ['completed', 'failed', 'cancelled'].includes(detail?.status) ? detail : null
    })
    const expectedAnswers = compareModels.map((model) => ({ ...model, text: 'echo(2): 哪个好' }))
    check('⑨ 轮询 modelCompare get 到 completed:answers 两条、按模型顺序、是假服务商的回显,verdict 是缺省模型对那份对比请求的回显',
      compared?.status === 'completed' && JSON.stringify(compared.answers) === JSON.stringify(expectedAnswers) && typeof compared.verdict === 'string' && compared.verdict.startsWith('echo(1): Message:\n哪个好'),
      JSON.stringify(compared))
    const comparedSession = cli('session', 'get', `sessionId=${compareSessionId}`).lines[0]
    const forks = Object.values(comparedSession?.branches ?? {}).filter((branch) => branch.id !== 'main')
    const rootMessages = (comparedSession?.messages ?? []).filter((message) => message.branchId === 'main')
    check('⑨ session get 的 branches 多两条(父分支 main、标题 fake/fake-1 与 fake/fake-counted、落点是根分支最后一条),根分支仍是先前那两条消息',
      forks.length === 2 && JSON.stringify(forks.map((branch) => [branch.parentBranchId, branch.title, branch.fromMessageId])) === JSON.stringify([['main', 'fake/fake-1', rootMessages.at(-1)?.id], ['main', 'fake/fake-counted', rootMessages.at(-1)?.id]]) && rootMessages.length === 2,
      JSON.stringify(comparedSession?.branches))

    const retrySessionId = cli('session', 'create', 'title=重试冒烟').lines[0]?.id
    const retryChats = ['第一句', '第二句', '第三句', '第四句', '第五句'].map((text) => cli('chat', '--session', retrySessionId, text).code)
    const textOfParts = (message) => (message?.parts ?? []).filter((part) => part.kind === 'text').map((part) => part.content).join('')
    const retryBefore = cli('session', 'get', `sessionId=${retrySessionId}`).lines[0]
    const retryAsks = (retryBefore?.messages ?? []).filter((message) => message.role === 'user')
    const retried = cli('session', 'retry', `sessionId=${retrySessionId}`, `messageId=${retryAsks[1]?.id}`)
    const retryRun = retried.lines[0]
    const retryAnswer = await pollFor(() => {
      const message = cli('session', 'get', `sessionId=${retrySessionId}`).lines[0]?.messages?.find((m) => m.id === retryRun?.runId)
      return message !== undefined && message.status !== 'streaming' ? message : null
    })
    const retryAfter = cli('session', 'get', `sessionId=${retrySessionId}`).lines[0]
    const retryBranch = retryAfter?.branches?.[retryRun?.branchId]
    check('⑳ CLI session retry(U47 A-2):答 branchId、messageId(第二句)与 runId;新分支父分支 main、落点是第二句;那一轮在新分支上 completed、回显 echo(2): 第二句(模型看到的历史到第二句为止);根分支的消息一条没多',
      retryChats.every((code) => code === 0) && retried.code === 0 && retryRun?.messageId === retryAsks[1]?.id && typeof retryRun?.runId === 'string'
        && retryBranch?.parentBranchId === 'main' && retryBranch?.fromMessageId === retryAsks[1]?.id
        && retryAnswer?.branchId === retryRun.branchId && retryAnswer.status === 'completed' && textOfParts(retryAnswer) === 'echo(2): 第二句'
        && retryAfter.messages.filter((message) => message.branchId === 'main').length === retryBefore.messages.length,
      `${retried.raw}\n${JSON.stringify(retryAnswer)}`)
    const notUser = cli('session', 'retry', `sessionId=${retrySessionId}`, `messageId=${retryRun?.runId}`)
    check('⑳ session retry 给模型的回答:退出码 1、NOT_A_USER_MESSAGE', notUser.code === 1 && notUser.lines[0]?.error?.code === 'NOT_A_USER_MESSAGE', notUser.raw)
    const fromStart = cli('session', 'branch', `sessionId=${retrySessionId}`, 'fromMessageId=null', 'title=改第一句')
    const fromStartId = fromStart.lines[0]?.branchId
    const resent = cli('session', 'send', `sessionId=${retrySessionId}`, `branchId=${fromStartId}`, 'text=改过的第一句')
    const resentAnswer = await pollFor(() => {
      const message = cli('session', 'get', `sessionId=${retrySessionId}`).lines[0]?.messages?.find((m) => m.id === resent.lines[0]?.runId)
      return message !== undefined && message.status !== 'streaming' ? message : null
    })
    const fromStartBranch = cli('session', 'get', `sessionId=${retrySessionId}`).lines[0]?.branches?.[fromStartId]
    check('⑳ 第一条用户消息改了再发(U47 A-2b):session branch fromMessageId=null 从会话开头开分支(父分支 main、落点 null),往它 send 改过的第一句,那一轮回显 echo(1): 改过的第一句(历史只有这一句)',
      fromStart.code === 0 && fromStartBranch?.parentBranchId === 'main' && fromStartBranch?.fromMessageId === null
        && resent.code === 0 && resentAnswer?.branchId === fromStartId && resentAnswer.status === 'completed' && textOfParts(resentAnswer) === 'echo(1): 改过的第一句',
      `${fromStart.raw}\n${resent.raw}\n${JSON.stringify(resentAnswer)}`)

    const manualCompact = cli('historyCompact', 'compact', `sessionId=${retrySessionId}`)
    const firstAnswer = retryBefore?.messages?.find((message) => message.role === 'assistant')
    const manualRecord = (cli('session', 'ledger', `sessionId=${retrySessionId}`).lines[0]?.records ?? []).filter((record) => record.type === 'session/compacted').at(-1)
    const compactAgain = cli('historyCompact', 'compact', `sessionId=${retrySessionId}`)
    check('⑳ CLI historyCompact compact(手动压一次,根分支 5 轮、不到阈值):退出码 0、strategy summary、落点是第一轮的回答、摘要带「[此前对话的摘要]」;账本 session/compacted by ext:history-compact、reason manual;再压一次退出码 1、NOTHING_TO_COMPACT(只剩最近 4 轮)',
      manualCompact.code === 0 && manualCompact.lines[0]?.strategy === 'summary' && manualCompact.lines[0]?.throughMessageId === firstAnswer?.id && manualCompact.lines[0]?.summary?.startsWith('[此前对话的摘要]')
        && manualRecord?.data?.by === 'ext:history-compact' && manualRecord.data.reason === 'manual' && manualRecord.data.throughMessageId === firstAnswer?.id
        && compactAgain.code === 1 && compactAgain.lines[0]?.error?.code === 'NOTHING_TO_COMPACT',
      `${manualCompact.raw}\n${JSON.stringify(manualRecord)}\n${compactAgain.raw}`)
    const indexProjectId = cli('session', 'create', 'kind=project', `workdir=${workdir}`, 'title=手动目录冒烟').lines[0]?.id
    const indexChats = ['甲', '乙', '丙', '丁', '戊'].map((text) => cli('chat', '--session', indexProjectId, text).code)
    const indexCompact = cli('historyCompact', 'compact', `sessionId=${indexProjectId}`)
    check('⑳ project 会话手动压:按目录压(strategy index),目录头一行「此前 1 轮已滚出上下文。」',
      indexChats.every((code) => code === 0) && indexCompact.code === 0 && indexCompact.lines[0]?.strategy === 'index' && indexCompact.lines[0]?.summary?.split('\n')[0] === '此前 1 轮已滚出上下文。',
      indexCompact.raw)

    const credentialsBefore = cli('credentials', 'status')
    check('⑩ credentials status(file 档、还没有池子文件):{ keyring: file, state: absent }', credentialsBefore.code === 0 && JSON.stringify(credentialsBefore.lines[0]) === JSON.stringify({ keyring: 'file', state: 'absent' }), credentialsBefore.raw)
    const addedCredential = cli('credentials', 'add', 'providerId=fake', 'secret=sk-test')
    const credentialList = cli('credentials', 'list')
    const credentialCards = credentialList.lines[0]
    check('⑩ credentials add 后 list 一张卡、last4 是 test、add 与 list 的输出里都没有完整密文',
      addedCredential.code === 0 && credentialList.code === 0 && Array.isArray(credentialCards) && credentialCards.length === 1 && credentialCards[0].last4 === 'test' && credentialCards[0].providerId === 'fake' && !addedCredential.raw.includes('sk-test') && !credentialList.raw.includes('sk-test'),
      `${addedCredential.raw}\n${credentialList.raw}`)
    const poolText = existsSync(path.join(store, 'credentials.json')) ? readFileSync(path.join(store, 'credentials.json'), 'utf8') : ''
    const keyFile = path.join(store, 'credentials-master.key')
    check('⑩ credentials.json 是 aes-256-gcm、文件里搜不到 sk-test;主密钥文件 credentials-master.key 是 0600',
      poolText.length > 0 && JSON.parse(poolText).encryption === 'aes-256-gcm' && !poolText.includes('sk-test') && existsSync(keyFile) && (statSync(keyFile).mode & 0o777) === 0o600,
      poolText.slice(0, 200))
    const exported = cli('credentials', 'export', 'passphrase=smoke-pass')
    const bundle = exported.lines[0]?.bundle
    check('⑩ credentials export 答一段 bundle(version 1、kdf scrypt)、里面没有 sk-test', exported.code === 0 && typeof bundle === 'string' && JSON.parse(bundle).kdf === 'scrypt' && JSON.parse(bundle).version === 1 && !exported.raw.includes('sk-test'), exported.raw)
    const otherStore = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-store-b-'))
    try {
      const otherStarted = cliAt(otherStore, 'backend', 'start')
      const wrongPassphrase = cliAt(otherStore, 'credentials', 'import', '--input', JSON.stringify({ bundle, passphrase: 'not-it' }))
      const imported = cliAt(otherStore, 'credentials', 'import', '--input', JSON.stringify({ bundle, passphrase: 'smoke-pass' }))
      const otherList = cliAt(otherStore, 'credentials', 'list')
      check('⑩ 换一个临时 store 的后端 import:口令错退出码 1、CREDENTIALS_BAD_PASSPHRASE;口令对 imported 1、list 与原 store 逐条相等',
        otherStarted.code === 0 && wrongPassphrase.code === 1 && wrongPassphrase.lines[0]?.error?.code === 'CREDENTIALS_BAD_PASSPHRASE' && imported.code === 0 && imported.lines[0]?.imported === 1 && JSON.stringify(otherList.lines[0]) === JSON.stringify(credentialCards),
        `${otherStarted.raw}\n${wrongPassphrase.raw}\n${imported.raw}\n${otherList.raw}`)
      const otherStatus = cliAt(otherStore, 'credentials', 'status')
      check('⑩ 导入后那台的 status 是 { keyring: file, state: ready }', JSON.stringify(otherStatus.lines[0]) === JSON.stringify({ keyring: 'file', state: 'ready' }), otherStatus.raw)
    } finally {
      cliAt(otherStore, 'backend', 'stop')
      rmSync(otherStore, { recursive: true, force: true })
    }
    const credentialsAfter = cli('credentials', 'status')
    check('⑩ 原 store 的 status 是 { keyring: file, state: ready }', JSON.stringify(credentialsAfter.lines[0]) === JSON.stringify({ keyring: 'file', state: 'ready' }), credentialsAfter.raw)

    const usageSessionId = cli('session', 'create', 'title=用量冒烟').lines[0]?.id
    const usageChats = ['用量第一句', '用量第二句'].map((text) => cli('chat', '--session', usageSessionId, text))
    const now = new Date()
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const byModel = cli('cost', 'usage', 'by=model')
    const fakeOne = byModel.lines[0]?.rows?.find((row) => row.key === 'fake/fake-1')
    check('⑪ 聊两轮后 cost usage by=model:有 fake/fake-1 一行、requests ≥ 2、usd 是数(fake-1 的目录单价是 0,unpriced 0)',
      usageChats.every((chat) => chat.code === 0) && byModel.code === 0 && fakeOne?.requests >= 2 && typeof fakeOne.usd === 'number' && fakeOne.unpriced === 0,
      `${usageChats.map((chat) => chat.raw.slice(-200)).join('\n')}\n${byModel.raw}`)
    const byDay = cli('cost', 'usage', 'by=day')
    check('⑪ by=day 只有今天一行,合计与 by=model 相等', byDay.code === 0 && byDay.lines[0]?.rows?.length === 1 && byDay.lines[0].rows[0].key === today && JSON.stringify(byDay.lines[0].total) === JSON.stringify(byModel.lines[0]?.total), `${today}\n${byDay.raw}`)
    const byProvider = cli('cost', 'usage', 'by=provider')
    check('⑪ by=provider 只有 fake 一行,合计与 by=model 相等', byProvider.code === 0 && JSON.stringify(byProvider.lines[0]?.rows?.map((row) => row.key)) === JSON.stringify(['fake']) && JSON.stringify(byProvider.lines[0].total) === JSON.stringify(byModel.lines[0]?.total), byProvider.raw)
    const usageFile = path.join(store, 'ext', 'cost', 'derived', 'usage.json')
    const usageJson = existsSync(usageFile) ? JSON.parse(readFileSync(usageFile, 'utf8')) : null
    check('⑪ ext/cost/derived/usage.json:version 2、今天一格先按空间再按模型分,default 里有 fake/fake-1、throughSessions 有这个会话', usageJson?.version === 2 && usageJson.days?.[today]?.default?.['fake/fake-1']?.requests === fakeOne?.requests && typeof usageJson.throughSessions?.[usageSessionId] === 'number', JSON.stringify(usageJson))
    const rebuildWarnings = () => readFileSync(path.join(store, 'log', 'backend.log'), 'utf8').split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line) } catch { return null } })
      .filter((row) => row?.level === 'warn' && row.msg === 'cost usage rebuilding from every session ledger')
    const warningsBefore = rebuildWarnings()
    cli('backend', 'stop')
    const resumed = cli('backend', 'start')
    const afterResume = cli('cost', 'usage', 'by=model')
    check('⑪ backend stop / start 后 by=model 逐字相等(按游标续上,不重算也不重复计)', resumed.code === 0 && afterResume.code === 0 && JSON.stringify(afterResume.lines[0]) === JSON.stringify(byModel.lines[0]), `${resumed.raw}\n${afterResume.raw}`)
    cli('backend', 'stop')
    rmSync(usageFile, { force: true })
    const rebuiltStart = cli('backend', 'start')
    const rebuilt = cli('cost', 'usage', 'by=model')
    check('⑪ 删掉 usage.json 后 stop / start:从全部会话的账本重建,by=model 逐字相等', rebuiltStart.code === 0 && rebuilt.code === 0 && JSON.stringify(rebuilt.lines[0]) === JSON.stringify(byModel.lines[0]), `${byModel.raw}\n${rebuilt.raw}`)
    const warningsAfter = rebuildWarnings()
    check('⑪ 重建时 backend.log 多一行 warn(reason missing)', warningsAfter.length === warningsBefore.length + 1 && warningsAfter.at(-1)?.reason === 'missing', JSON.stringify(warningsAfter))

    cli('spaces', 'create', 'id=smoke-ext', 'name=扩展空间')
    const extSessionId = cli('session', 'create', 'title=空间里的用量', '--space', 'smoke-ext').lines[0]?.id
    const extChat = cli('chat', '--session', extSessionId, '空间里聊一句')
    const bySpace = cli('cost', 'usage', 'by=space').lines[0]
    const extUsage = cli('cost', 'usage', 'by=model', '--space', 'smoke-ext').lines[0]
    const extRow = bySpace?.rows?.find((row) => row.key === 'smoke-ext')
    const holdingFlow = { id: 'smoke-ext-hold', start: 'go', nodes: { go: { kind: 'run', session: { create: { kind: 'chat', title: 'Job 在空间里开的' } }, message: '开张', next: 'hold' }, hold: { kind: 'wait', on: { kind: 'confirm' }, next: null } } }
    const extJob = cli('job', 'start', '--input', JSON.stringify({ workflow: holdingFlow }), '--space', 'smoke-ext').lines[0]?.job
    const extHeld = await pollFor(() => {
      const detail = cli('job', 'get', `jobId=${extJob?.id}`).lines[0]
      return detail?.job?.status === 'waiting' ? detail.job : null
    })
    const extSessions = cli('session', 'list', '--space', 'smoke-ext').lines[0]?.items?.map((item) => item.id) ?? []
    const extJobs = cli('job', 'list', '--space', 'smoke-ext').lines[0]?.items?.map((card) => [card.id, card.spaceId])
    const extTimers = cli('timer', 'list', '--space', 'smoke-ext')
    const extAgents = cli('agent', 'list', '--space', 'smoke-ext')
    const extDeleted = cli('spaces', 'delete', '--space', 'smoke-ext')
    const extJobAfter = cli('job', 'get', `jobId=${extJob?.id}`).lines[0]?.job
    const extTimersAfter = cli('timer', 'list', '--space', 'smoke-ext')
    check('⑪ 扩展跟着空间(SP-3):--space 填进 cost usage / job start / job list / timer list / agent list;by=space 有 default 与 smoke-ext 两行,smoke-ext 那行与 --space smoke-ext 的合计相等;Job 带 spaceId、它开的会话落在这个空间;删空间后在等的 Job 记成取消(原因写明空间删了),timer list 答 SPACE_NOT_FOUND',
      extChat.code === 0 && extRow?.requests >= 1 && bySpace?.rows?.some((row) => row.key === 'default') && JSON.stringify({ key: 'smoke-ext', ...extUsage?.total }) === JSON.stringify(extRow)
        && extJob?.spaceId === 'smoke-ext' && typeof extHeld?.sessions?.go === 'string' && extSessions.includes(extHeld.sessions.go) && extSessions.includes(extSessionId)
        && JSON.stringify(extJobs) === JSON.stringify([[extJob.id, 'smoke-ext']]) && extTimers.code === 0 && extTimers.lines[0]?.timers?.length === 0
        && extAgents.code === 0 && extAgents.lines[0]?.active?.chat === null && extDeleted.code === 0
        && extJobAfter?.status === 'cancelled' && extJobAfter.endedReason === '空间 smoke-ext 删了,Job 跟着取消'
        && extTimersAfter.code === 1 && extTimersAfter.lines[0]?.error?.code === 'SPACE_NOT_FOUND',
      JSON.stringify({ extChat: extChat.raw.slice(-200), bySpace, extUsage, extJob, extHeld, extSessions, extJobs, extTimers: extTimers.raw, extAgents: extAgents.raw.slice(0, 200), extDeleted: extDeleted.raw, extJobAfter, extTimersAfter: extTimersAfter.raw }))
    cli('spaces', 'create', 'id=smoke-ext2', 'name=扩展空间二')
    const crossFlow = { id: 'smoke-cross', start: 'ask', nodes: { ask: { kind: 'run', session: { id: usageSessionId }, message: '串门', next: null } } }
    const crossed = cli('job', 'start', '--input', JSON.stringify({ workflow: crossFlow }), '--space', 'smoke-ext2')
    const timerStateFile = path.join(store, 'spaces', 'smoke-ext2', 'ext', 'timer', 'derived', 'jobs.json')
    const timerState = existsSync(timerStateFile) ? JSON.parse(readFileSync(timerStateFile, 'utf8')) : null
    const ext2Deleted = cli('spaces', 'delete', '--space', 'smoke-ext2')
    check('⑪ 空间收尾(SP-3b):job start --space smoke-ext2 的图里写了缺省空间的会话,退出码 1、WORKFLOW_INVALID,problems 写明节点 ask、那个会话与它在空间 default;定时器在 smoke-ext2 的状态落在按空间的文件 spaces/smoke-ext2/ext/timer/derived/jobs.json,删空间后整个 spaces/smoke-ext2/ 不在盘上',
      crossed.code === 1 && crossed.lines[0]?.error?.code === 'WORKFLOW_INVALID' && JSON.stringify(crossed.lines[0].error.details?.problems) === JSON.stringify([`节点 ask 写的会话 ${usageSessionId} 在空间 default,Job 在空间 smoke-ext2`])
        && typeof timerState?.since === 'number' && JSON.stringify(timerState.lastJobIds) === '{}' && ext2Deleted.code === 0 && !existsSync(path.join(store, 'spaces', 'smoke-ext2')),
      JSON.stringify({ crossed: crossed.raw, timerState, ext2Deleted: ext2Deleted.raw }))

    const mcpDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-mcp-'))
    try {
      const mcpPidFile = path.join(mcpDir, 'gate-mcp.pid')
      const mcpScript = path.join(mcpDir, 'gate-mcp-server.mjs')
      writeFileSync(mcpScript, [
        "import { writeFileSync } from 'node:fs'",
        `import { Server } from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server'))}`,
        `import { StdioServerTransport } from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))}`,
        `writeFileSync(${JSON.stringify(mcpPidFile)}, String(process.pid))`,
        "const server = new Server({ name: 'gate', version: '1.0.0' }, { capabilities: { tools: {} } })",
        "server.setRequestHandler('tools/list', async () => ({ tools: [{ name: 'gate_echo', description: '回显 text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] }))",
        "server.setRequestHandler('tools/call', async (request) => ({ content: [{ type: 'text', text: 'echo:' + request.params.arguments.text }] }))",
        'await server.connect(new StdioServerTransport())',
      ].join('\n'))
      const mcpConfigured = cli('settings', 'patch', '--input', JSON.stringify({ id: 'mcp', patch: { servers: [{ id: 'gate', transport: 'stdio', command: process.execPath, args: [mcpScript] }] } }))
      const gateCard = await pollFor(() => cli('mcp', 'servers').lines[0]?.servers?.find((server) => server.id === 'gate' && server.status === 'connected'))
      check('⑫ settings patch 把假 stdio MCP 服务器配进 mcp.servers:mcp servers 答 connected、tools 含 mcp__gate__gate_echo', mcpConfigured.code === 0 && gateCard?.tools?.includes('mcp__gate__gate_echo') === true, `${mcpConfigured.raw}\n${cli('mcp', 'servers').raw}`)

      const loading = cli('chat', '--workdir', workdir, '!tool tools_load {"names":["mcp:gate"]}')
      const loadingId = loading.lines.find((l) => l?.kind === 'session')?.sessionId
      const loadingLedger = cli('session', 'ledger', `sessionId=${loadingId}`).lines[0]?.records ?? []
      const loadingTask = cli('task', 'describe', `id=${loadingId}`).lines[0]
      check('⑫ coding 会话里模型调 tools_load { names: [mcp:gate] }:工具 ok、账本 tools/loaded by model、会话的工具面多了 mcp__gate__gate_echo',
        loading.code === 0 && loadingLedger.find((r) => r.type === 'toolCall/result')?.data.ok === true && loadingLedger.find((r) => r.type === 'tools/loaded')?.data.by === 'model' && loadingTask?.settings?.tools?.includes('mcp__gate__gate_echo') === true,
        `${loading.raw.slice(-400)}\n${JSON.stringify(loadingTask?.settings?.tools)}`)
      const mcpBlock = loadingTask?.memory?.turn?.find((block) => block.key === 'mcp')?.text
      check('⑫ 环境块 mcp 一行:gate 已连接,1 个工具(集合 mcp:gate):mcp__gate__gate_echo', mcpBlock === 'gate 已连接,1 个工具(集合 mcp:gate):mcp__gate__gate_echo', JSON.stringify(mcpBlock))

      const callerId = cli('session', 'create', 'kind=coding', `workdir=${workdir}`, 'title=MCP 冒烟').lines[0]?.id
      const loadedByUser = cli('session', 'loadTools', `sessionId=${callerId}`, 'names=["mcp:gate"]')
      const echoed = cli('chat', '--session', callerId, '--answer', 'allow', '!tool mcp__gate__gate_echo {"text":"hi"}')
      const echoRecords = recordsOf(echoed.lines)
      const echoAsked = echoRecords.find((r) => r.type === 'permission/asked')
      const echoResult = echoRecords.find((r) => r.type === 'toolCall/result')
      check('⑫ 另一个 coding 会话 session loadTools 后调 mcp__gate__gate_echo { text: hi }:权限卡(效果 mcp_call)答 allow、工具 ok、结果含 echo:hi、一轮 completed',
        loadedByUser.code === 0 && echoed.code === 0 && JSON.stringify(echoAsked?.data.effects) === JSON.stringify(['mcp_call']) && echoRecords.find((r) => r.type === 'permission/answered')?.data.decision === 'allow' && echoResult?.data.ok === true && String(echoResult.data.result?.text).includes('echo:hi') && echoRecords.at(-1)?.data.outcome === 'completed',
        `${loadedByUser.raw}\n${echoed.raw.slice(-600)}`)
      const mcpCaller = (title) => {
        const id = cli('session', 'create', 'kind=coding', `workdir=${workdir}`, `title=${title}`).lines[0]?.id
        cli('session', 'loadTools', `sessionId=${id}`, 'names=["mcp:gate"]')
        return id
      }
      const alwaysEchoed = cli('chat', '--session', mcpCaller('MCP 以后自动'), '--answer', 'always', '!tool mcp__gate__gate_echo {"text":"always"}')
      const alwaysRecords = recordsOf(alwaysEchoed.lines)
      const alwaysAnswered = alwaysRecords.find((r) => r.type === 'permission/answered')?.data
      const gateApproval = cli('settings', 'get', 'id=mcp').lines[0]?.value?.servers?.find((server) => server.id === 'gate')?.approval
      const autoEchoed = cli('chat', '--session', mcpCaller('MCP 自动之后'), '--answer', 'deny', '!tool mcp__gate__gate_echo {"text":"auto"}')
      const autoRecords = recordsOf(autoEchoed.lines)
      check('⑫ 新会话里调 mcp__gate__gate_echo、chat --answer always 答卡上的「这台以后自动」:permission/answered 记 decision allow 加 always true、工具 ok;settings get mcp 里 gate 的 approval 成了 auto;再开一个会话调它不出卡(没有 permission/* 记录)、结果含 echo:auto、一轮 completed',
        alwaysEchoed.code === 0 && alwaysAnswered?.decision === 'allow' && alwaysAnswered?.always === true && alwaysRecords.find((r) => r.type === 'toolCall/result')?.data.ok === true
          && gateApproval === 'auto'
          && autoEchoed.code === 0 && !typesOf(autoEchoed.lines).some((type) => type.startsWith('permission/')) && String(autoRecords.find((r) => r.type === 'toolCall/result')?.data.result?.text).includes('echo:auto') && autoRecords.at(-1)?.data.outcome === 'completed',
        JSON.stringify({ approval: gateApproval, always: alwaysRecords.filter((r) => r.type.startsWith('permission/') || r.type.startsWith('toolCall/')), auto: autoRecords.filter((r) => r.type.startsWith('permission/') || r.type.startsWith('toolCall/')), stderr: [alwaysEchoed.raw.slice(-300), autoEchoed.raw.slice(-300)] }))
      const unpickedId = cli('session', 'create', 'title=没挑 tools_load').lines[0]?.id
      const unpickedLoad = cli('session', 'loadTools', `sessionId=${unpickedId}`, 'names=["mcp:gate"]')
      const unpicked = cli('task', 'describe', `id=${unpickedId}`).lines[0]
      const picked = cli('task', 'describe', `id=${callerId}`).lines[0]
      check('⑰ 挑选里没有 tools_load 的会话(内置 chat,配着一台假 MCP 服务器):面上没有 tools_load、session loadTools 照样落账但加载的工具不进面、环境里没有 mcp 块;挑了它的 coding 会话两样都有',
        unpickedLoad.code === 0 && JSON.stringify(unpicked?.settings?.tools) === '[]' && !(unpicked?.memory?.turn ?? []).some((block) => block.key === 'mcp')
          && picked?.settings?.tools?.includes('tools_load') === true && (picked?.memory?.turn ?? []).some((block) => block.key === 'mcp'),
        JSON.stringify({ unpicked: { tools: unpicked?.settings?.tools, blocks: unpicked?.memory?.turn?.map((b) => b.key) }, picked: { tools: picked?.settings?.tools, blocks: picked?.memory?.turn?.map((b) => b.key) } }))

      const mcpPid = Number(readFileSync(mcpPidFile, 'utf8'))
      const mcpAliveBeforeStop = alive(mcpPid)
      const mcpStopped = cli('backend', 'stop')
      await waitUntil(() => !alive(mcpPid), 5_000)
      const gone = (() => { try { process.kill(mcpPid, 0); return false } catch (err) { return err.code === 'ESRCH' } })()
      check('⑫ backend stop 后假 MCP 服务器进程不在(停机前活着,之后 kill(pid, 0) 抛 ESRCH)', mcpStopped.code === 0 && mcpAliveBeforeStop && gone, `pid=${mcpPid} before=${mcpAliveBeforeStop}`)
      const mcpRestarted = cli('backend', 'start')
      const mcpCleared = cli('settings', 'patch', '--input', JSON.stringify({ id: 'mcp', patch: { servers: [] } }))
      const restartedPid = mcpRestarted.lines[0]?.pid
      await waitUntil(() => typeof restartedPid === 'number' && children(restartedPid).length === 0, 5_000)
      check('⑫ 重起后端、清空 mcp.servers:重连起的那个子进程也收掉了', mcpRestarted.code === 0 && mcpCleared.code === 0 && children(restartedPid).length === 0, `${mcpRestarted.raw}\n${mcpCleared.raw}\n${JSON.stringify(children(restartedPid ?? -1))}`)
    } finally {
      rmSync(mcpDir, { recursive: true, force: true })
    }

    const compatDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-compatible-'))
    const compatScript = path.join(compatDir, 'fake-openai-chat.mjs')
    const compatPortFile = path.join(compatDir, 'port')
    const compatLog = path.join(compatDir, 'requests.jsonl')
    writeFileSync(compatScript, [
      "import { appendFileSync, writeFileSync } from 'node:fs'",
      "import { createServer } from 'node:http'",
      'const [portFile, logFile] = process.argv.slice(2)',
      'const server = createServer((req, res) => {',
      "  let body = ''",
      "  req.on('data', (chunk) => { body += chunk })",
      "  req.on('end', () => {",
      "    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404); res.end(); return }",
      "    appendFileSync(logFile, JSON.stringify({ authorization: req.headers.authorization ?? null, model: JSON.parse(body).model, reasoningEffort: JSON.parse(body).reasoning_effort ?? null }) + '\\n')",
      "    res.writeHead(200, { 'content-type': 'text/event-stream' })",
      "    for (const text of ['你好,', '我是假端点']) res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] }) + '\\n\\n')",
      "    res.end('data: [DONE]\\n\\n')",
      '  })',
      '})',
      "server.listen(0, '127.0.0.1', () => { writeFileSync(portFile, String(server.address().port)) })",
    ].join('\n'))
    const compatServer = spawn(process.execPath, [compatScript, compatPortFile, compatLog], { stdio: 'ignore' })
    try {
      const compatPort = await pollFor(() => (existsSync(compatPortFile) ? readFileSync(compatPortFile, 'utf8') : null))
      const compatRequests = () => (existsSync(compatLog) ? parseLines(readFileSync(compatLog, 'utf8')) : [])
      const compatEndpoint = (baseUrl) => ({
        id: 'local-fake', name: '冒烟假端点', baseUrl, apiKeyEnv: 'ONETHING_NEXT_SMOKE_COMPATIBLE_KEY', thinkingWire: 'reasoning_effort',
        models: [{ id: 'm1', contextWindow: 8_000, maxOutputTokens: 1_000 }, { id: 'm2', contextWindow: 8_000, maxOutputTokens: 1_000, thinking: { levels: ['low', 'medium', 'high'], default: 'medium' } }],
      })
      env.ONETHING_NEXT_SMOKE_COMPATIBLE_KEY = 'sk-smoke-env'
      cli('backend', 'stop')
      const compatStarted = cli('backend', 'start')
      const compatConfigured = cli('settings', 'patch', '--input', JSON.stringify({ id: 'openai-compatible', patch: { endpoints: [compatEndpoint(`http://127.0.0.1:${compatPort}/v1`)] } }))
      const compatCards = cli('openaiCompatible', 'endpoints')
      const compatModels = cli('models', 'list', 'providerId=local-fake').lines[0]
      check('⑬ settings patch 把 127.0.0.1 上的假 OpenAI Chat 端点配成 local-fake:openaiCompatible endpoints 一张卡(思考写法 reasoning_effort)problem null,models list 有 local-fake/m1(单价 0、没写思考档的照这个端点的写法认关低中高四档、缺省中)与 m2(自己写的低中高三档、缺省中、没配档)',
        compatStarted.code === 0 && compatConfigured.code === 0 && JSON.stringify(compatCards.lines[0]?.endpoints) === JSON.stringify([{ id: 'local-fake', name: '冒烟假端点', baseUrl: `http://127.0.0.1:${compatPort}/v1`, thinkingWire: 'reasoning_effort', models: ['m1', 'm2'], problem: null }])
          && JSON.stringify(compatModels?.models?.map((model) => [model.providerId, model.id, model.pricePerMillionTokens, model.thinking])) === JSON.stringify([
            ['local-fake', 'm1', { input: 0, output: 0 }, { levels: ['off', 'low', 'medium', 'high'], default: 'medium', configured: null }],
            ['local-fake', 'm2', { input: 0, output: 0 }, { levels: ['low', 'medium', 'high'], default: 'medium', configured: null }],
          ]),
        `${compatConfigured.raw}\n${compatCards.raw}\n${JSON.stringify(compatModels)}`)
      const compatKey = cli('credentials', 'add', 'providerId=local-fake', 'secret=sk-local-pool')
      const compatSessionId = cli('session', 'create', 'title=兼容端点冒烟', useModel('local-fake', 'm1')).lines[0]?.id
      const compatChat = cli('chat', '--session', compatSessionId, '你好')
      const compatSeen = compatRequests()
      check('⑬ credentials add providerId=local-fake 后在 local-fake/m1 的会话里聊一句:回复上屏、run/end completed;假端点收到的每次请求都是 Bearer <池子钥匙>(不是环境变量那把)、model m1',
        compatKey.code === 0 && compatChat.code === 0 && chunksOf(compatChat.lines) === '你好,我是假端点' && recordsOf(compatChat.lines).at(-1)?.data.outcome === 'completed'
          && compatSeen.length >= 1 && compatSeen.every((request) => request.authorization === 'Bearer sk-local-pool' && request.model === 'm1'),
        `${compatChat.raw.slice(-600)}\n${JSON.stringify(compatSeen)}`)
      const compatUrl = `http://127.0.0.1:${compatPort}/v1`
      cli('spaces', 'create', 'id=smoke-chat', 'name=聊天空间')
      cli('spaces', 'create', 'id=smoke-bare', 'name=没钥匙的空间')
      const spaceEndpointSet = ['smoke-chat', 'smoke-bare'].map((spaceId) => cli('settings', 'patch', '--input', JSON.stringify({ id: 'openai-compatible', patch: { endpoints: [compatEndpoint(compatUrl)] }, spaceId })))
      const spaceChatKey = cli('credentials', 'add', 'providerId=local-fake', 'secret=sk-space-chat', '--space', 'smoke-chat')
      const requestsBeforeSpaces = compatRequests().length
      const spaceChatSessionId = cli('session', 'create', 'title=空间里聊', useModel('local-fake', 'm1'), '--space', 'smoke-chat').lines[0]?.id
      const spaceChat = cli('chat', '--session', spaceChatSessionId, '你好')
      const bareSessionId = cli('session', 'create', 'title=没钥匙', useModel('local-fake', 'm1'), '--space', 'smoke-bare').lines[0]?.id
      const bareChat = cli('chat', '--session', bareSessionId, '你好')
      const bareError = recordsOf(bareChat.lines).find((record) => record.type === 'request/error')?.data.error
      const spaceRequests = compatRequests().slice(requestsBeforeSpaces)
      const spacesCleaned = ['smoke-chat', 'smoke-bare'].map((spaceId) => cli('spaces', 'delete', '--space', spaceId).code)
      check('⑬ 服务商按空间(U51 SP-2c):新空间 smoke-chat 里配上同一个端点、加一把钥匙,在它的会话里聊一句,假端点收到的是这把钥匙;另一个空间 smoke-bare 配了端点但没钥匙,聊一句 run/end failed、request/error 是 401 没有钥匙,缺省空间的钥匙与环境变量都不回落,假端点一次都没收到它的请求',
        spaceEndpointSet.every((result) => result.code === 0) && spaceChatKey.code === 0 && spaceChat.code === 0 && chunksOf(spaceChat.lines) === '你好,我是假端点'
          && recordsOf(spaceChat.lines).at(-1)?.data.outcome === 'completed' && recordsOf(bareChat.lines).at(-1)?.data.outcome === 'failed'
          && bareError?.name === 'ProviderHttpError' && bareError.status === 401 && spaceRequests.length >= 1 && spaceRequests.every((request) => request.authorization === 'Bearer sk-space-chat')
          && spacesCleaned.every((code) => code === 0),
        `${spaceChat.raw.slice(-400)}\n${bareChat.raw.slice(-400)}\n${JSON.stringify(spaceRequests)}`)
      const thinkingSet = cli('models', 'setThinking', 'providerId=local-fake', 'modelId=m2', 'level=high')
      const thinkingUndeclared = cli('models', 'setThinking', 'providerId=local-fake', 'modelId=m2', 'level=off')
      const thinkingSessionId = cli('session', 'create', 'title=思考档位冒烟', useModel('local-fake', 'm2')).lines[0]?.id
      const thinkingChat = cli('chat', '--session', thinkingSessionId, '想一想')
      const thinkingSeen = compatRequests().filter((request) => request.model === 'm2')
      check('⑬ models setThinking local-fake/m2 level=high:退 0、答的模型卡 configured high;level=off(m2 没声明)退 1、THINKING_LEVEL_NOT_DECLARED;在 m2 的会话里聊一句,假端点收到的 m2 请求里恰好一次 reasoning_effort high(这一轮;扩展的辅助请求如起标题不带档),m1 那几次都没有',
        thinkingSet.code === 0 && thinkingSet.lines[0]?.thinking?.configured === 'high' && thinkingUndeclared.code === 1 && thinkingUndeclared.lines.at(-1)?.error?.code === 'THINKING_LEVEL_NOT_DECLARED'
          && thinkingChat.code === 0 && thinkingSeen.filter((request) => request.reasoningEffort === 'high').length === 1 && compatSeen.every((request) => request.reasoningEffort === null),
        `${thinkingSet.raw}\n${thinkingUndeclared.raw}\n${JSON.stringify(thinkingSeen)}`)
      const compatCost = cli('cost', 'session', `sessionId=${compatSessionId}`).lines[0]
      check('⑬ cost session:requests ≥ 1、usd 0、unpriced 0(设置里没写单价时目录记 0,花费记 0 而不是 unpriced)', compatCost?.requests >= 1 && compatCost.usd === 0 && compatCost.unpriced === 0, JSON.stringify(compatCost))
      const closedPort = await (async () => {
        const { createServer } = await import('node:net')
        const probe = createServer()
        await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
        const port = probe.address().port
        await new Promise((resolve) => probe.close(resolve))
        return port
      })()
      const compatMoved = cli('settings', 'patch', '--input', JSON.stringify({ id: 'openai-compatible', patch: { endpoints: [compatEndpoint(`http://127.0.0.1:${closedPort}/v1`)] } }))
      const requestsBeforeMove = compatRequests().length
      const compatFailed = cli('chat', '--session', compatSessionId, '再说一句')
      const compatFailedRecords = recordsOf(compatFailed.lines)
      const compatRequestError = compatFailedRecords.find((record) => record.type === 'request/error')?.data.error
      check('⑬ baseUrl 换成关着的端口后再聊:run/end failed;request/error 是服务商错 ProviderHttpError(连不上,status 0,不是 500);假端点没多收请求',
        compatMoved.code === 0 && compatFailedRecords.at(-1)?.type === 'run/end' && compatFailedRecords.at(-1).data.outcome === 'failed' && compatRequestError?.name === 'ProviderHttpError' && compatRequestError.status === 0 && compatRequests().length === requestsBeforeMove,
        `${JSON.stringify(compatRequestError)}\n${compatFailed.raw.slice(-600)}`)
      const compatRemoved = cli('settings', 'patch', '--input', JSON.stringify({ id: 'openai-compatible', patch: { endpoints: [] } }))
      const compatGoneCards = cli('openaiCompatible', 'endpoints').lines[0]
      const compatGoneModels = cli('models', 'list', 'providerId=local-fake').lines[0]
      const orphanCreated = cli('session', 'create', 'title=端点删了', useModel('local-fake', 'm1'))
      const orphanChat = cli('chat', '--session', compatSessionId, '还在吗')
      const orphanEnd = recordsOf(orphanChat.lines).at(-1)
      check('⑬ 删掉这个端点:endpoints 空、models list 没有 local-fake;拿它的模型建会话被拒 MODEL_NOT_FOUND;原来用它的会话再聊一句 run/end failed、error UnknownProviderError',
        compatRemoved.code === 0 && JSON.stringify(compatGoneCards?.endpoints) === '[]' && JSON.stringify(compatGoneModels?.providers) === '[]' && orphanCreated.code === 1 && orphanCreated.lines[0]?.error?.code === 'MODEL_NOT_FOUND' && orphanEnd?.type === 'run/end' && orphanEnd.data.outcome === 'failed' && orphanEnd.data.error?.name === 'UnknownProviderError',
        `${JSON.stringify(compatGoneModels)}\n${orphanCreated.raw}\n${orphanChat.raw.slice(-600)}`)
    } finally {
      compatServer.kill('SIGKILL')
      rmSync(compatDir, { recursive: true, force: true })
    }

    const oauthDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-oauth-'))
    const oauthScript = path.join(oauthDir, 'fake-oauth-issuer.mjs')
    const oauthPortFile = path.join(oauthDir, 'port')
    const oauthLogFile = path.join(oauthDir, 'requests.jsonl')
    writeFileSync(oauthScript, [
      "import { appendFileSync, writeFileSync } from 'node:fs'",
      "import { createServer } from 'node:http'",
      'const [portFile, logFile] = process.argv.slice(2)',
      "const state = { issued: 0, refresh: 'ok', expiresIn: 60 }",
      "const log = (entry) => appendFileSync(logFile, JSON.stringify(entry) + '\\n')",
      'const issue = (res, grant) => {',
      '  state.issued += 1',
      "  const accessToken = 'fake-at-' + state.issued",
      "  const refreshToken = 'fake-rt-' + state.issued",
      "  log({ kind: 'issued', grant, accessToken, refreshToken })",
      "  res.writeHead(200, { 'content-type': 'application/json' })",
      "  res.end(JSON.stringify({ access_token: accessToken, refresh_token: refreshToken, expires_in: state.expiresIn, sub: 'smoke-user', email: 'smoke@example.test' }))",
      '}',
      'const server = createServer((req, res) => {',
      "  let body = ''",
      "  req.on('data', (chunk) => { body += chunk })",
      "  req.on('end', () => {",
      "    const url = new URL(req.url, 'http://127.0.0.1')",
      "    if (req.method === 'GET' && url.pathname === '/authorize') {",
      "      log({ kind: 'authorize', loginHint: url.searchParams.get('login_hint') })",
      "      const target = new URL(url.searchParams.get('redirect_uri'))",
      "      target.searchParams.set('code', 'code-' + (state.issued + 1))",
      "      target.searchParams.set('state', url.searchParams.get('state') ?? '')",
      "      res.writeHead(302, { location: target.toString() })",
      '      res.end()',
      '      return',
      '    }',
      "    if (req.method !== 'POST') { res.writeHead(404); res.end(); return }",
      "    if (url.pathname === '/control') { Object.assign(state, JSON.parse(body)); res.writeHead(200); res.end('{}'); return }",
      '    const form = Object.fromEntries(new URLSearchParams(body))',
      "    if (url.pathname === '/token' && form.grant_type === 'authorization_code') { log({ kind: 'token', grant: 'authorization_code', code: form.code }); issue(res, 'authorization_code'); return }",
      "    if (url.pathname === '/token' && form.grant_type === 'refresh_token') {",
      "      log({ kind: 'token', grant: 'refresh_token', refreshToken: form.refresh_token })",
      "      if (state.refresh === 'invalid_grant') { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'invalid_grant' })); return }",
      "      issue(res, 'refresh_token')",
      '      return',
      '    }',
      "    if (url.pathname === '/revoke') { log({ kind: 'revoke', token: form.token, hint: form.token_type_hint }); res.writeHead(200); res.end('{}'); return }",
      "    if (url.pathname === '/v1/chat/completions') {",
      "      log({ kind: 'chat', authorization: req.headers.authorization ?? null, model: JSON.parse(body).model })",
      "      res.writeHead(200, { 'content-type': 'text/event-stream' })",
      "      for (const text of ['你好,', '我是登录后的假端点']) res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] }) + '\\n\\n')",
      "      res.end('data: [DONE]\\n\\n')",
      '      return',
      '    }',
      '    res.writeHead(404)',
      '    res.end()',
      '  })',
      '})',
      "server.listen(0, '127.0.0.1', () => { writeFileSync(portFile, String(server.address().port)) })",
    ].join('\n'))
    const oauthServer = spawn(process.execPath, [oauthScript, oauthPortFile, oauthLogFile], { stdio: 'ignore' })
    try {
      const oauthPort = await pollFor(() => (existsSync(oauthPortFile) ? readFileSync(oauthPortFile, 'utf8') : null))
      const issuerUrl = `http://127.0.0.1:${oauthPort}`
      const oauthLog = () => (existsSync(oauthLogFile) ? parseLines(readFileSync(oauthLogFile, 'utf8')) : [])
      const oauthControl = (body) => fetch(`${issuerUrl}/control`, { method: 'POST', body: JSON.stringify(body) })
      const loginRun = async (...extra) => {
        const pages = []
        const run = cliStreaming(['login', 'fake-oauth', ...extra, '--no-browser'], (line) => {
          if (line?.kind === 'login') pages.push(fetch(line.url).then(async (response) => ({ status: response.status, text: await response.text() }), (err) => ({ status: 0, text: String(err) })))
        })
        const guard = setTimeout(() => run.proc.kill('SIGKILL'), 30_000)
        const done = await run.done
        clearTimeout(guard)
        return { ...done, page: await pages[0], raw: `${done.lines.map((line) => JSON.stringify(line)).join('\n')}\n${done.stderr}` }
      }
      const oauthCards = () => cli('credentials', 'list')
      const oauthOnly = (listed) => (Array.isArray(listed.lines[0]) ? listed.lines[0].filter((card) => card.kind === 'oauth') : [])
      const tokenLike = /fake-at-|fake-rt-|accessToken|refreshToken|idToken/
      env.ONETHING_NEXT_FAKE_OAUTH_ISSUER = issuerUrl
      cli('backend', 'stop')
      const oauthStarted = cli('backend', 'start')
      const translateMuted = cli('settings', 'patch', 'id=translate', 'patch={"enabled":false}')
      const oauthProviders = cli('login')
      const firstLogin = await loginRun()
      const loginLine = firstLogin.lines.find((line) => line?.kind === 'login')
      const credentialId = firstLogin.lines.at(-1)?.credentialId
      const listedAfterLogin = oauthCards()
      const oauthCard = listedAfterLogin.lines[0]?.find?.((card) => card.id === credentialId)
      check('⑭ 把假授权服务器配进 ONETHING_NEXT_FAKE_OAUTH_ISSUER 重起后端(关掉自动翻译,免得它在背后多发请求、多刷新令牌):login 不带参数列出 fake-oauth;login fake-oauth --no-browser 打出 { kind: login, flowId, url, expiresAt },url 在假授权服务器上;冒烟 GET 它(302 到 127.0.0.1 回调)页面说登录完成;CLI 打 login/completed 带 credentialId、退 0',
        oauthStarted.code === 0 && translateMuted.code === 0 && oauthProviders.code === 0 && oauthProviders.lines[0]?.providers?.includes('fake-oauth') === true
          && firstLogin.code === 0 && typeof loginLine?.flowId === 'string' && typeof loginLine?.expiresAt === 'number' && String(loginLine?.url).startsWith(`${issuerUrl}/authorize?`)
          && firstLogin.page?.status === 200 && firstLogin.page.text.includes('登录完成') && firstLogin.lines.at(-1)?.kind === 'login/completed' && typeof credentialId === 'string',
        `${oauthProviders.raw}\n${firstLogin.raw}\n${JSON.stringify(firstLogin.page)}`)
      check('⑭ credentials list 有一张 oauth 卡:account 是假邮箱、needsLogin false、带到期时刻;list 的输出里没有任何令牌字样',
        listedAfterLogin.code === 0 && oauthOnly(listedAfterLogin).length === 1 && oauthCard?.kind === 'oauth' && oauthCard.account === 'smoke@example.test' && oauthCard.needsLogin === false && typeof oauthCard.expiresAt === 'number' && !tokenLike.test(listedAfterLogin.raw),
        listedAfterLogin.raw)
      const beforeChat = oauthLog().length
      const oauthSessionId = cli('session', 'create', 'title=OAuth 冒烟', useModel('fake-oauth', 'fake-oauth-m1')).lines[0]?.id
      const oauthChat = cli('chat', '--session', oauthSessionId, '你好')
      const chatTraffic = oauthLog().slice(beforeChat)
      const refreshedTo = chatTraffic.find((entry) => entry.kind === 'issued' && entry.grant === 'refresh_token')?.accessToken
      check('⑭ 登录发的 expires_in 60(小于 5 分钟提前量):在 fake-oauth/fake-oauth-m1 会话里聊一句,假服务器先收到一次 refresh grant(带登录时的刷新令牌 fake-rt-1),聊天请求的 Bearer 是刷新后那把;回复上屏、run/end completed',
        oauthChat.code === 0 && chunksOf(oauthChat.lines) === '你好,我是登录后的假端点' && recordsOf(oauthChat.lines).at(-1)?.data.outcome === 'completed'
          && JSON.stringify(chatTraffic.map((entry) => entry.kind === 'token' ? `token ${entry.grant} ${entry.refreshToken}` : entry.kind === 'chat' ? `chat ${entry.authorization} ${entry.model}` : `issued ${entry.grant}`)) === JSON.stringify(['token refresh_token fake-rt-1', 'issued refresh_token', `chat Bearer ${refreshedTo} fake-oauth-m1`]),
        `${JSON.stringify(chatTraffic)}\n${oauthChat.raw.slice(-600)}`)
      await oauthControl({ refresh: 'invalid_grant' })
      const beforeDead = oauthLog().length
      const deadChat = cli('chat', '--session', oauthSessionId, '再说一句')
      const deadRecords = recordsOf(deadChat.lines)
      const deadError = deadRecords.find((record) => record.type === 'request/error')?.data.error
      const deadTraffic = oauthLog().slice(beforeDead)
      const deadCard = oauthCards().lines[0]?.find?.((card) => card.id === credentialId)
      check('⑭ 下一次刷新答 400 invalid_grant 再聊:run/end failed、request/error 是 ProviderHttpError 401(登录已失效);假服务器只收到那次刷新、没收到聊天请求;卡片 needsLogin true',
        deadRecords.at(-1)?.type === 'run/end' && deadRecords.at(-1).data.outcome === 'failed' && deadError?.name === 'ProviderHttpError' && deadError.status === 401 && String(deadError.message).includes('登录已失效')
          && deadTraffic.length >= 1 && deadTraffic.every((entry) => entry.kind === 'token' && entry.grant === 'refresh_token') && deadCard?.needsLogin === true && deadCard.expiresAt === null,
        `${JSON.stringify(deadError)}\n${JSON.stringify(deadTraffic)}\n${JSON.stringify(deadCard)}`)
      await oauthControl({ refresh: 'ok' })
      const relogin = await loginRun('--account', credentialId)
      const listedAfterRelogin = oauthCards()
      const reloggedCard = listedAfterRelogin.lines[0]?.find?.((card) => card.id === credentialId)
      const hint = oauthLog().filter((entry) => entry.kind === 'authorize').at(-1)?.loginHint
      const againChat = cli('chat', '--session', oauthSessionId, '登录回来了')
      check('⑭ login fake-oauth --account <id> --no-browser 重新登录:授权地址带 login_hint、退 0、completed 的 credentialId 还是那一条;条目数不变、needsLogin false;再聊一句成功',
        relogin.code === 0 && relogin.lines.at(-1)?.kind === 'login/completed' && relogin.lines.at(-1)?.credentialId === credentialId && relogin.page?.text.includes('登录完成') && hint === 'smoke@example.test'
          && oauthOnly(listedAfterRelogin).length === 1 && reloggedCard?.needsLogin === false
          && againChat.code === 0 && recordsOf(againChat.lines).at(-1)?.data.outcome === 'completed',
        `${relogin.raw}\n${listedAfterRelogin.raw}\n${againChat.raw.slice(-400)}`)
      const latestRefresh = oauthLog().filter((entry) => entry.kind === 'issued').at(-1)?.refreshToken
      const loggedOut = cli('credentials', 'logout', `id=${credentialId}`)
      const revoked = oauthLog().filter((entry) => entry.kind === 'revoke')
      const outCard = oauthCards().lines[0]?.find?.((card) => card.id === credentialId)
      check('⑭ credentials logout:假服务器收到一次 revoke,带的是当时的刷新令牌;答 remoteRevoked true、卡片 needsLogin true(条目留着);输出里没有令牌字样',
        loggedOut.code === 0 && loggedOut.lines[0]?.remoteRevoked === true && loggedOut.lines[0]?.card?.needsLogin === true && revoked.length === 1 && revoked[0].token === latestRefresh && revoked[0].hint === 'refresh_token'
          && outCard?.needsLogin === true && !tokenLike.test(loggedOut.raw),
        `${loggedOut.raw}\n${JSON.stringify(revoked)} latest=${latestRefresh}`)
      const loginSpaceMade = cli('spaces', 'create', 'id=smoke-login', 'name=登录空间')
      const spaceLogin = await loginRun('--space', 'smoke-login')
      const spaceLoginFlow = spaceLogin.lines.find((line) => line?.kind === 'login')?.flowId
      const oauthInSpace = oauthOnly(cli('credentials', 'list', '--space', 'smoke-login'))
      const oauthAtDefault = oauthOnly(oauthCards())
      const loginRows = cli('credentials', 'logins').lines[0]
      const loginSpaceDeleted = cli('spaces', 'delete', '--space', 'smoke-login')
      check('⑭ login fake-oauth --space <id>:登进那个空间的池子(credentials list --space 有这一张 oauth 卡),缺省空间的 oauth 卡还是那一张;credentials logins 那一行带 spaceId;删这个空间后 spaces/<id>/ 不在盘上、logins 里它那几行没了',
        loginSpaceMade.code === 0 && spaceLogin.code === 0 && spaceLogin.lines.at(-1)?.kind === 'login/completed'
          && oauthInSpace.length === 1 && oauthInSpace[0].id === spaceLogin.lines.at(-1)?.credentialId && oauthAtDefault.length === 1 && oauthAtDefault[0].id === credentialId
          && loginRows?.find?.((row) => row.flowId === spaceLoginFlow)?.spaceId === 'smoke-login'
          && loginSpaceDeleted.code === 0 && !existsSync(path.join(store, 'spaces', 'smoke-login'))
          && cli('credentials', 'logins').lines[0]?.every?.((row) => row.spaceId !== 'smoke-login') === true,
        `${spaceLogin.raw}\n${JSON.stringify({ oauthInSpace, oauthAtDefault, loginRows, deleted: loginSpaceDeleted.raw })}`)
      const backendLog = existsSync(path.join(store, 'log', 'backend.log')) ? readFileSync(path.join(store, 'log', 'backend.log'), 'utf8') : ''
      check('⑭ 后端日志记了登录的阶段(login phase),但没有授权地址、回调地址、授权码与任何令牌',
        backendLog.includes('"login phase"') && !/fake-at-|fake-rt-|\/authorize|\/callback|code-\d/.test(backendLog),
        backendLog.split('\n').filter((line) => /login|oauth|fake-/.test(line)).slice(-10).join('\n'))
    } finally {
      delete env.ONETHING_NEXT_FAKE_OAUTH_ISSUER
      oauthServer.kill('SIGKILL')
      rmSync(oauthDir, { recursive: true, force: true })
    }

    const proxyDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-proxy-'))
    const proxyScript = path.join(proxyDir, 'blackhole-proxy.mjs')
    const proxyPortFile = path.join(proxyDir, 'port')
    const proxyLogFile = path.join(proxyDir, 'connects.jsonl')
    writeFileSync(proxyScript, [
      "import { appendFileSync, writeFileSync } from 'node:fs'",
      "import { createServer } from 'node:net'",
      'const [portFile, logFile] = process.argv.slice(2)',
      'const server = createServer((socket) => {',
      "  socket.on('error', () => {})",
      "  socket.once('data', (data) => { appendFileSync(logFile, JSON.stringify({ line: data.toString('utf8').split('\\r\\n')[0] }) + '\\n'); socket.end('HTTP/1.1 502 Bad Gateway\\r\\nContent-Length: 0\\r\\n\\r\\n') })",
      '})',
      "server.listen(0, '127.0.0.1', () => { writeFileSync(portFile, String(server.address().port)) })",
    ].join('\n'))
    const proxyServer = spawn(process.execPath, [proxyScript, proxyPortFile, proxyLogFile], { stdio: 'ignore' })
    const savedNoProxy = { NO_PROXY: env.NO_PROXY, no_proxy: env.no_proxy }
    try {
      const proxyPort = await pollFor(() => (existsSync(proxyPortFile) ? readFileSync(proxyPortFile, 'utf8') : null))
      const connects = () => (existsSync(proxyLogFile) ? parseLines(readFileSync(proxyLogFile, 'utf8')).map((entry) => entry.line) : [])
      delete env.NO_PROXY
      delete env.no_proxy
      env.HTTPS_PROXY = `http://127.0.0.1:${proxyPort}`
      cli('backend', 'stop')
      const proxiedStart = cli('backend', 'start')
      const planProviders = cli('login')
      const chatgptSessionId = cli('session', 'create', 'title=ChatGPT 订阅冒烟', useModel('chatgpt', 'gpt-6.1-sol')).lines[0]?.id
      const chatStartedAt = Date.now()
      const planChat = cli('chat', '--session', chatgptSessionId, '你好')
      const planChatMs = Date.now() - chatStartedAt
      const planRecords = recordsOf(planChat.lines)
      const planError = planRecords.find((record) => record.type === 'request/error')?.data.error
      const outbound = connects()
      check('⑮ 后端经一台只记不转的 HTTPS 代理重起(HTTPS_PROXY;后端用 node 起、带 --use-env-proxy,fetch 认它):login 不带参数列出 chatgpt;没登录时在 chatgpt/gpt-6.1-sol 上聊一句 run/end failed,request/error 是 ProviderHttpError 401「没有登录这家服务商:onething-next login chatgpt」;代理一条 CONNECT 都没收到(没有任何出网)',
        proxiedStart.code === 0 && planProviders.code === 0 && planProviders.lines[0]?.providers?.includes('chatgpt') === true && typeof chatgptSessionId === 'string'
          && planRecords.at(-1)?.type === 'run/end' && planRecords.at(-1).data.outcome === 'failed'
          && planError?.name === 'ProviderHttpError' && planError.status === 401 && String(planError.message).includes('没有登录这家服务商:onething-next login chatgpt')
          && outbound.length === 0,
        `${planProviders.raw}\n${JSON.stringify(planError)}\nconnects=${JSON.stringify(outbound)} chatMs=${planChatMs}\n${planChat.raw.slice(-600)}`)
      const controlEndpoint = { id: 'local-fake', name: '代理对照端点', baseUrl: 'https://proxy-control.invalid/v1', apiKeyEnv: 'ONETHING_NEXT_SMOKE_COMPATIBLE_KEY', thinkingWire: 'none', models: [{ id: 'm1', contextWindow: 8_000, maxOutputTokens: 1_000 }] }
      const controlConfigured = cli('settings', 'patch', '--input', JSON.stringify({ id: 'openai-compatible', patch: { endpoints: [controlEndpoint] } }))
      const controlSessionId = cli('session', 'create', 'title=代理对照', useModel('local-fake', 'm1')).lines[0]?.id
      const controlChat = cli('chat', '--session', controlSessionId, '你好')
      const controlConnects = connects()
      const controlRemoved = cli('settings', 'patch', '--input', JSON.stringify({ id: 'openai-compatible', patch: { endpoints: [] } }))
      check('⑮ 对照:同一台后端在 https://proxy-control.invalid 的兼容端点上聊一句,代理收到 CONNECT proxy-control.invalid:443(证明上一条的「零 CONNECT」不是代理没生效);对照端点随后删掉',
        controlConfigured.code === 0 && controlRemoved.code === 0 && recordsOf(controlChat.lines).at(-1)?.data.outcome === 'failed'
          && controlConnects.length >= 1 && controlConnects.every((line) => line.startsWith('CONNECT proxy-control.invalid:443 ')),
        `connects=${JSON.stringify(controlConnects)}\n${controlChat.raw.slice(-400)}`)
    } finally {
      delete env.HTTPS_PROXY
      for (const [key, value] of Object.entries(savedNoProxy)) if (value !== undefined) env[key] = value
      proxyServer.kill('SIGKILL')
      rmSync(proxyDir, { recursive: true, force: true })
    }
    const wechatDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-wechat-'))
    const wechatScript = path.join(wechatDir, 'fake-ilink.mjs')
    const wechatPortFile = path.join(wechatDir, 'port')
    const wechatLogFile = path.join(wechatDir, 'requests.jsonl')
    const wechatToken = 'smoke-wechat-bot-token-7f3a'
    writeFileSync(wechatScript, [
      "import { createDecipheriv } from 'node:crypto'",
      "import { appendFileSync, writeFileSync } from 'node:fs'",
      "import { createServer } from 'node:http'",
      'const [portFile, logFile, botToken] = process.argv.slice(2)',
      'const state = { confirmed: false, batches: [], cursor: 0, base: "", hold: null, uploads: new Map(), downloads: 0 }',
      "const log = (entry) => appendFileSync(logFile, JSON.stringify(entry) + '\\n')",
      "const json = (res, value) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }",
      'const server = createServer((req, res) => {',
      '  const chunks = []',
      "  req.on('data', (chunk) => { chunks.push(chunk) })",
      "  req.on('end', () => {",
      '    const raw = Buffer.concat(chunks)',
      "    const body = raw.toString('utf8')",
      "    const url = new URL(req.url, 'http://127.0.0.1')",
      "    const bearer = req.headers.authorization === 'Bearer ' + botToken",
      "    if (url.pathname === '/control') { const control = JSON.parse(body); if (control.confirm) state.confirmed = true; if (control.deliver) state.batches.push(control.deliver); if ('hold' in control) state.hold = control.hold; return json(res, {}) }",
      "    if (url.pathname === '/ilink/bot/get_bot_qrcode') { log({ kind: 'qrcode' }); return json(res, { qrcode: 'smoke-qr', qrcode_img_content: 'https://smoke.weixin.test/qr/smoke-qr' }) }",
      "    if (url.pathname === '/ilink/bot/get_qrcode_status') {",
      "      log({ kind: 'qrcode-status' })",
      "      if (state.confirmed) return json(res, { status: 'confirmed', bot_token: botToken, baseurl: state.base, ilink_bot_id: 'smoke-bot@im.bot', ilink_user_id: 'smoke-owner' })",
      "      return setTimeout(() => json(res, { status: 'wait' }), 200)",
      '    }',
      "    if (url.pathname === '/ilink/bot/getupdates') {",
      "      const parsed = JSON.parse(body)",
      "      log({ kind: 'getupdates', cursor: parsed.get_updates_buf, bearer })",
      '      const batch = state.batches.shift()',
      "      if (batch !== undefined) { state.cursor += 1; return json(res, { ret: 0, msgs: batch, get_updates_buf: 'smoke-buf-' + state.cursor }) }",
      "      return setTimeout(() => json(res, { ret: 0, msgs: [], get_updates_buf: 'smoke-buf-' + state.cursor }), 200)",
      '    }',
      "    if (url.pathname === '/ilink/bot/getuploadurl') {",
      '      const request = JSON.parse(body)',
      "      const param = 'smoke-up-' + (state.uploads.size + 1)",
      '      state.uploads.set(param, { filekey: request.filekey, aeskey: request.aeskey, to: request.to_user_id, mediaType: request.media_type, rawsize: request.rawsize })',
      "      log({ kind: 'getuploadurl', to: request.to_user_id, mediaType: request.media_type, rawsize: request.rawsize, filesize: request.filesize, bearer })",
      '      return json(res, { upload_param: param })',
      '    }',
      "    if (url.pathname === '/c2c/upload') {",
      "      const upload = state.uploads.get(url.searchParams.get('encrypted_query_param'))",
      "      if (upload === undefined || upload.filekey !== url.searchParams.get('filekey')) { res.writeHead(400); return res.end() }",
      "      const decipher = createDecipheriv('aes-128-ecb', Buffer.from(upload.aeskey, 'hex'), null)",
      '      const plain = Buffer.concat([decipher.update(raw), decipher.final()])',
      '      state.downloads += 1',
      "      const download = 'smoke-dl-' + state.downloads",
      "      log({ kind: 'upload', to: upload.to, mediaType: upload.mediaType, download, aeskey: upload.aeskey, cipherBytes: raw.length, plain: plain.toString('base64') })",
      "      res.writeHead(200, { 'x-encrypted-param': download })",
      '      return res.end()',
      '    }',
      "    if (url.pathname === '/ilink/bot/sendmessage') {",
      '      const msg = JSON.parse(body).msg',
      "      if (state.hold !== null) { log({ kind: 'send-held' }); res.writeHead(state.hold); return res.end() }",
      '      const item = msg.item_list[0]',
      '      const media = item.image_item ?? item.file_item ?? null',
      "      log({ kind: 'send', to: msg.to_user_id, contextToken: msg.context_token, text: item.text_item?.text ?? '', media: media === null ? null : { type: item.type, download: media.media.encrypt_query_param, aesKey: media.media.aes_key, name: media.file_name ?? null, len: media.len ?? null }, bearer })",
      '      return json(res, { ret: 0 })',
      '    }',
      '    res.writeHead(404)',
      '    res.end()',
      '  })',
      '})',
      "server.listen(0, '127.0.0.1', () => { state.base = 'http://127.0.0.1:' + server.address().port; writeFileSync(portFile, String(server.address().port)) })",
    ].join('\n'))
    const wechatServer = spawn(process.execPath, [wechatScript, wechatPortFile, wechatLogFile, wechatToken], { stdio: 'ignore' })
    try {
      const wechatPort = await pollFor(() => (existsSync(wechatPortFile) ? readFileSync(wechatPortFile, 'utf8') : null))
      const ilinkBase = `http://127.0.0.1:${wechatPort}`
      const ilinkLog = () => (existsSync(wechatLogFile) ? parseLines(readFileSync(wechatLogFile, 'utf8')) : [])
      const ilinkControl = (body) => fetch(`${ilinkBase}/control`, { method: 'POST', body: JSON.stringify(body) })
      const sentToWechat = () => ilinkLog().filter((entry) => entry.kind === 'send')
      const polls = () => ilinkLog().filter((entry) => entry.kind === 'getupdates').length
      const wechatMessage = (id, text) => ({ message_id: id, from_user_id: 'wx-smoke', to_user_id: 'smoke-bot@im.bot', message_type: 1, context_token: `smoke-ctx-${id}`, nickname: '冒烟联系人', item_list: [{ type: 1, text_item: { text } }] })
      const wechatSessions = () => cli('session', 'list', '--input', JSON.stringify({ channel: { id: 'wechat' } })).lines[0]?.items ?? []
      const wechatEvents = () => (cli('inbox', 'list', 'limit=200').lines[0]?.items ?? []).filter((record) => record.type === 'event/received' && record.data.source === 'ext:wechat')
      const wechatStatus = () => cli('wechat', 'status').lines[0]
      const storeFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? storeFiles(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))
      env.ONETHING_NEXT_WECHAT_ILINK_BASE = ilinkBase
      cli('backend', 'stop')
      const wechatStarted = cli('backend', 'start')
      const wechatEnabled = cli('settings', 'patch', 'id=wechat', 'patch={"enabled":true}')
      const loginAnswer = cli('wechat', 'login')
      await pollFor(() => ilinkLog().some((entry) => entry.kind === 'qrcode-status'))
      const beforeScan = wechatStatus()
      await ilinkControl({ confirm: true })
      const afterScan = await pollFor(() => { const s = wechatStatus(); return s?.loggedIn === true && s.polling === true ? s : null })
      const credentialCards = cli('credentials', 'list')
      const wechatSecrets = (credentialCards.lines[0] ?? []).filter((card) => card.kind === 'secret' && card.owner === 'ext:wechat')
      const plainHits = storeFiles(store).filter((file) => readFileSync(file).includes(wechatToken))
      check('⑯ 假 iLink 配进 ONETHING_NEXT_WECHAT_ILINK_BASE 重起后端、设置开 wechat.enabled:wechat login 答假 iLink 的二维码内容与到期时刻;扫码前 loggedIn false;假服务器标成已扫后 status.loggedIn 真、polling 真、account 是机器人账号,新会话落在 space default、spaceProblem 为空',
        wechatStarted.code === 0 && wechatEnabled.code === 0 && loginAnswer.code === 0 && loginAnswer.lines[0]?.qrcode === 'https://smoke.weixin.test/qr/smoke-qr' && typeof loginAnswer.lines[0]?.expiresAt === 'number'
          && beforeScan?.loggedIn === false && afterScan?.account?.id === 'smoke-bot@im.bot' && afterScan.lastError === null && afterScan.space === 'default' && afterScan.spaceProblem === null,
        `${loginAnswer.raw}\n${JSON.stringify(beforeScan)}\n${JSON.stringify(afterScan)}`)
      check('⑯ 凭证池里多了 ext:wechat 的 secret 卡片(bot_token 与 base_url),输出里没有令牌原文;store 里任何文件都搜不到令牌明文;getupdates 带的是这把令牌',
        credentialCards.code === 0 && JSON.stringify(wechatSecrets.map((card) => card.name).sort()) === JSON.stringify(['base_url', 'bot_token']) && !credentialCards.raw.includes(wechatToken) && plainHits.length === 0
          && ilinkLog().filter((entry) => entry.kind === 'getupdates').every((entry) => entry.bearer === true),
        `${credentialCards.raw}\nplain=${JSON.stringify(plainHits)}`)
      const pollsBeforeStranger = polls()
      await ilinkControl({ deliver: [wechatMessage(1, '名单外的悄悄话')] })
      await pollFor(() => polls() >= pollsBeforeStranger + 3)
      check('⑯ 白名单里没人时投一条消息:收件账本里没有微信事件、没建微信会话、没发回复',
        wechatEvents().length === 0 && wechatSessions().length === 0 && sentToWechat().length === 0,
        `${JSON.stringify(wechatEvents())}\n${JSON.stringify(wechatSessions())}`)
      const allowed = cli('settings', 'patch', 'id=wechat', 'patch={"allowlist":["wx-smoke"]}')
      const longText = `${'长'.repeat(1500)}。${'短'.repeat(800)}`
      await ilinkControl({ deliver: [wechatMessage(2, longText)] })
      const firstReply = await pollFor(() => (sentToWechat().length >= 2 ? sentToWechat() : null))
      const firstSessions = wechatSessions()
      const firstSession = firstSessions[0]
      check('⑯ 把联系人加进白名单再投一条(2300 多字):收件账本有这一条,建了一个渠道为微信的 chat 会话(标题「微信 · 冒烟联系人」);假服务商的回显经 sendmessage 发回、带那条消息的 context_token、按 2000 字分成两段(在句号处切)',
        allowed.code === 0 && wechatEvents().length === 1 && firstSessions.length === 1 && firstSession?.kind === 'chat' && firstSession.title === '微信 · 冒烟联系人'
          && firstSession.channel?.id === 'wechat' && firstSession.channel.peer.id === 'wx-smoke'
          && firstReply?.length === 2 && firstReply.every((entry) => entry.to === 'wx-smoke' && entry.contextToken === 'smoke-ctx-2' && entry.bearer === true)
          && firstReply.map((entry) => entry.text).join('') === `echo(1): ${longText}` && firstReply[0].text.endsWith('。') && firstReply.every((entry) => Array.from(entry.text).length <= 2000),
        `${JSON.stringify(firstSessions)}\n${JSON.stringify((firstReply ?? sentToWechat()).map((entry) => ({ ...entry, text: `${entry.text.slice(0, 20)}…(${entry.text.length})` })))}`)
      await ilinkControl({ deliver: [wechatMessage(3, '新会话')] })
      const opened = await pollFor(() => sentToWechat().find((entry) => entry.text === '已开新会话') ?? null)
      await ilinkControl({ deliver: [wechatMessage(4, '新会话之后的一句')] })
      const intoNew = await pollFor(() => sentToWechat().find((entry) => entry.text.includes('新会话之后的一句')) ?? null)
      const twoSessions = wechatSessions()
      const newest = twoSessions.find((card) => card.id !== firstSession?.id)
      check('⑯ 再投「新会话」:回「已开新会话」(带那条的 context_token),另起一个会话、旧的留着;后续消息进新会话(回显计数从 1 起)',
        opened?.contextToken === 'smoke-ctx-3' && twoSessions.length === 2 && newest !== undefined && intoNew?.text === 'echo(1): 新会话之后的一句' && intoNew.contextToken === 'smoke-ctx-4',
        `${JSON.stringify(twoSessions)}\n${JSON.stringify(sentToWechat().slice(2))}`)
      const desktop = cli('chat', '--session', newest?.id, '桌面上打的一句')
      const desktopReply = await pollFor(() => sentToWechat().find((entry) => entry.text === 'echo(2): 桌面上打的一句') ?? null)
      check('⑯ 在桌面(CLI chat --session <微信会话>)打一句:这一轮 completed,模型的回复也发回微信(带对方最近一条消息的 context_token),桌面打的那句本身没发',
        desktop.code === 0 && recordsOf(desktop.lines).at(-1)?.data.outcome === 'completed' && desktopReply?.contextToken === 'smoke-ctx-4' && !sentToWechat().some((entry) => entry.text === '桌面上打的一句'),
        `${desktop.raw.slice(-400)}\n${JSON.stringify(sentToWechat().slice(-2))}`)
      const wechatTask = cli('task', 'describe', `id=${newest?.id}`).lines[0]
      const wechatRecipe = (cli('session', 'ledger', `sessionId=${newest?.id}`).lines[0]?.records ?? []).filter((r) => r.type === 'request/recipe').at(-1)
      const wechatTools = (wechatRecipe?.data.budget.segments ?? []).filter((s) => s.group === 'tools').map((s) => s.name)
      check('⑯ 这个会话走 agent 的 channel 那一格:设置里没有任何本机工具、只有 project_send,channel 是微信;最近一次请求的工具段也只有 project_send',
        JSON.stringify(wechatTask?.settings?.tools) === '["project_send"]' && newest?.channel?.id === 'wechat' && wechatRecipe !== undefined && JSON.stringify(wechatTools) === '["project_send"]',
        `${JSON.stringify({ tools: wechatTask?.settings?.tools, channel: newest?.channel })} ${JSON.stringify(wechatTools)}`)
      cli('spaces', 'create', 'id=smoke-wx', 'name=微信空间')
      const wxSpaceSet = cli('settings', 'patch', 'id=wechat', 'patch={"space":"smoke-wx"}')
      await ilinkControl({ deliver: [wechatMessage(5, '换空间之后的一句')] })
      const intoSpace = await pollFor(() => sentToWechat().find((entry) => entry.text.includes('换空间之后的一句')) ?? null)
      const spacedWechat = cli('session', 'list', '--input', JSON.stringify({ channel: { id: 'wechat' }, spaceId: 'smoke-wx' })).lines[0]?.items ?? []
      const statusInSpace = wechatStatus()
      const wxBack = cli('settings', 'patch', 'id=wechat', 'patch={"space":"default"}')
      await ilinkControl({ deliver: [wechatMessage(6, '换回来之后的一句')] })
      const backReply = await pollFor(() => sentToWechat().find((entry) => entry.text.includes('换回来之后的一句')) ?? null)
      const wxSpaceDeleted = cli('spaces', 'delete', '--space', 'smoke-wx')
      check('⑯ wechat.space 改成新空间 smoke-wx 当场生效:同一位联系人下一句进 smoke-wx 里新建的会话(回显从 1 数起),status.space 是它;改回 default 又进他在缺省空间的那个会话(回显接着数)',
        wxSpaceSet.code === 0 && intoSpace?.text === 'echo(1): 换空间之后的一句' && spacedWechat.length === 1 && spacedWechat[0].channel?.peer?.id === 'wx-smoke' && statusInSpace?.space === 'smoke-wx' && statusInSpace.spaceProblem === null
          && wxBack.code === 0 && backReply?.text === 'echo(3): 换回来之后的一句' && wxSpaceDeleted.code === 0,
        JSON.stringify({ intoSpace, spacedWechat, statusInSpace, backReply, sent: sentToWechat().slice(-3) }))
      const loggedOutWechat = cli('wechat', 'logout')
      const afterLogout = wechatStatus()
      const secretsLeft = (cli('credentials', 'list').lines[0] ?? []).filter((card) => card.kind === 'secret' && card.owner === 'ext:wechat')
      const pollsAtLogout = polls()
      await sleep(1_000)
      check('⑯ wechat logout:答 loggedOut true,secret 条目没了,status 不再登录、不在轮询,假 iLink 再没收到 getupdates',
        loggedOutWechat.code === 0 && loggedOutWechat.lines[0]?.loggedOut === true && secretsLeft.length === 0 && afterLogout?.loggedIn === false && afterLogout.polling === false && polls() <= pollsAtLogout + 1,
        `${loggedOutWechat.raw}\n${JSON.stringify(afterLogout)} polls ${pollsAtLogout} → ${polls()}`)
      const wechatBackendLog = existsSync(path.join(store, 'log', 'backend.log')) ? readFileSync(path.join(store, 'log', 'backend.log'), 'utf8') : ''
      check('⑯ 后端日志记了微信的条数与阶段,但没有令牌、context_token 与消息正文',
        wechatBackendLog.includes('"wechat messages dropped"') && !wechatBackendLog.includes(wechatToken) && !/smoke-ctx-|名单外的悄悄话|新会话之后的一句|桌面上打的一句|长长长/.test(wechatBackendLog),
        wechatBackendLog.split('\n').filter((line) => /wechat/.test(line)).slice(-10).join('\n'))

      const wxLedger = (id) => cli('session', 'ledger', `sessionId=${id}`).lines[0]?.records ?? []
      const ownerMessage = (id, text) => ({ ...wechatMessage(id, text), from_user_id: 'smoke-owner', context_token: `smoke-owner-ctx-${id}`, nickname: '扫码人' })
      const toOwner = () => sentToWechat().filter((entry) => entry.to === 'smoke-owner')
      const ownerTexts = () => toOwner().map((entry) => entry.text)
      const countOf = (text) => ownerTexts().filter((sent) => sent === text).length
      const outboxFiles = () => { const dir = path.join(store, 'ext', 'wechat', 'truth'); return existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith('outbox-')).map((name) => JSON.parse(readFileSync(path.join(dir, name), 'utf8'))) : [] }
      const wxRoot = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-wxproject-'))
      const wxProjectDir = path.join(wxRoot, 'project')
      mkdirSync(wxProjectDir)
      try {
        const relogin = cli('wechat', 'login')
        const relogged = await pollFor(() => { const s = wechatStatus(); return s?.loggedIn === true && s.polling === true ? s : null })
        const wechatSettings = cli('settings', 'get', 'id=wechat').lines[0]?.value
        check('⑱ 再扫一次码登录:扫码那位(假 iLink 给的 ilink_user_id smoke-owner)自动进了 wechat.allowlist(原有的 wx-smoke 不动),status 的白名单计数含他',
          relogin.code === 0 && relogged?.allowlist === 2 && JSON.stringify(wechatSettings?.allowlist) === '["wx-smoke","smoke-owner"]',
          `${JSON.stringify(relogged)}\n${JSON.stringify(wechatSettings)}`)
        const wxProject = cli('session', 'create', 'kind=project', `workdir=${wxProjectDir}`, 'title=微信项目').lines[0]?.id
        const wxInstructions = ['!tool write {"path":"wx.txt","content":"微信里要的文件"}', '!tool write {"path":"../wx.txt","content":"微信里要的文件"}', '!tool send_file {"path":"wx.txt","caption":"做好的文件"}', '!tool thread_done {"summary":"写好并发回去了。细节略。"}'].join('\n')
        const wxOrder = ['!tool project_send {"project":"微信项目"}', `!tool thread_open ${JSON.stringify({ title: '微信线程', instructions: wxInstructions })}`].join('\n')
        const forwardedText = '已转给 微信项目,它的回复会自动发回这里'
        const prompt1 = '【微信线程】要写文件:write {"path":"../wx.txt","content":"微信里要的文件"}。回 1 允许,回 2 拒绝'
        await ilinkControl({ deliver: [ownerMessage(11, wxOrder)] })
        await pollFor(() => countOf(prompt1) === 1, 30_000)
        const ownerChat = wechatSessions().find((card) => card.channel?.peer.id === 'smoke-owner')
        check('⑱ 扫码人不用手动加白名单,在微信里发一句多行指令:微信会话 C 调 project_send 转给项目「微信项目」,微信先收到 C 的「已转给 微信项目,…」;P 用 thread_open 开出线程 T1,T1 把文件写进工作目录(不问)再往工作目录外留一份,微信接着收到授权提示「【微信线程】要写文件:…。回 1 允许,回 2 拒绝」',
          typeof wxProject === 'string' && ownerChat !== undefined && countOf(forwardedText) === 1 && ownerTexts().indexOf(forwardedText) < ownerTexts().indexOf(prompt1)
            && toOwner().every((entry) => entry.bearer === true && entry.contextToken === 'smoke-owner-ctx-11'),
          JSON.stringify(ownerTexts()))
        await ilinkControl({ hold: 503 })
        await ilinkControl({ deliver: [ownerMessage(12, '1')] })
        const wxThread = await pollFor(() => cli('threads', 'board', `sessionId=${wxProject}`).lines[0]?.threads?.find((row) => row.title === '微信线程' && row.status === 'completed'), 30_000)
        const threadReplyPosted = await pollFor(() => wxLedger(ownerChat?.id).some((r) => r.type === 'notice/posted' && r.data.kind === 'reply' && r.data.from.sessionId === wxThread?.id), 30_000)
        await pollFor(() => ilinkLog().filter((entry) => entry.kind === 'send-held').length >= 2, 20_000)
        const firstAnswers = wxLedger(wxThread?.id).filter((r) => r.type === 'permission/answered')
        const heldTexts = outboxFiles().flatMap((queue) => queue.pending.map((entry) => (entry.kind === 'text' ? entry.text : `file:${entry.file.name}:${entry.caption}`)))
        const caption = '【微信线程】\n做好的文件'
        const statusText = '【微信线程】\nT1 已完成:写好并发回去了。'
        const replyText = '【微信线程】\n已记成完成,摘要进了项目的看板。'
        check('⑱ 回 1 后 T1 接着跑完(T1 的 permission/answered 记 decision allow、by ext:wechat;「1」这句没进会话 C);此时假 iLink 的 sendmessage 卡在 HTTP 503,回执、文件、状态与 T1 的回复都还在待发队列文件里(一人一个 outbox-*.json),微信一条都没收到',
          wxThread !== undefined && threadReplyPosted === true && JSON.stringify(firstAnswers.map((r) => [r.data.decision, r.data.by])) === '[["allow","ext:wechat"]]'
            && !wxLedger(ownerChat?.id).some((r) => r.type === 'message/user' && r.data.content === '1')
            && ['已允许', statusText, replyText, `file:wx.txt:${caption}`].every((text) => heldTexts.includes(text)) && !ownerTexts().includes('已允许'),
          `${JSON.stringify(heldTexts)}\n${JSON.stringify(ownerTexts())}`)
        const stoppedForRestart = cli('backend', 'stop')
        const restartedWechat = cli('backend', 'start')
        await ilinkControl({ hold: null })
        const afterRestart = await pollFor(() => (['已允许', caption, statusText, replyText].every((text) => countOf(text) === 1) && toOwner().some((entry) => entry.media !== null) ? ownerTexts() : null), 60_000)
        await sleep(1_500)
        const fileSend = toOwner().find((entry) => entry.media !== null)
        const fileUpload = ilinkLog().find((entry) => entry.kind === 'upload' && entry.download === fileSend?.media.download)
        const fileBytes = existsSync(path.join(wxProjectDir, 'wx.txt')) ? readFileSync(path.join(wxProjectDir, 'wx.txt')) : null
        const sentOrder = toOwner().map((entry) => (entry.media === null ? entry.text : 'media'))
        check('⑱ 在两条通知之间重启后端(backend stop / start),放开 sendmessage:重启后待发里的回执「已允许」、文件说明、状态与 T1 的回复照发、各只一次,之前发过的「已转给」与授权提示没重发;通知开头都有来源一行【微信线程】;状态在回复之前',
          stoppedForRestart.code === 0 && restartedWechat.code === 0 && afterRestart !== null && countOf(forwardedText) === 1 && countOf(prompt1) === 1
            && sentOrder.indexOf(caption) + 1 === sentOrder.indexOf('media') && sentOrder.indexOf(statusText) < sentOrder.indexOf(replyText) && sentOrder.indexOf(prompt1) < sentOrder.indexOf('已允许')
            && outboxFiles().every((queue) => queue.pending.length === 0),
          JSON.stringify(sentOrder))
        check('⑱ 文件消息:file_item 带 wx.txt 与明文字节数,引用的是那次上传的下载参数、aes_key 解出的是那次上传的钥匙;假 iLink 用那把钥匙解开 CDN 收到的密文,与项目目录里的 wx.txt 逐字节相同;getuploadurl 带对方 id 与机器人令牌',
          fileSend?.media.type === 4 && fileSend.media.name === 'wx.txt' && fileSend.media.len === String(fileBytes?.length) && fileUpload !== undefined
            && Buffer.from(fileSend.media.aesKey, 'base64').toString('ascii') === fileUpload.aeskey && fileBytes !== null && Buffer.from(fileUpload.plain, 'base64').equals(fileBytes)
            && fileUpload.to === 'smoke-owner' && ilinkLog().filter((entry) => entry.kind === 'getuploadurl').every((entry) => entry.bearer === true && entry.to === 'smoke-owner' && entry.mediaType === 3),
          `${JSON.stringify(fileSend)}\n${JSON.stringify(fileUpload && { ...fileUpload, plain: fileUpload.plain.length })}`)
        const prompt2 = '【微信线程】要写文件:write {"path":"../wx2.txt","content":"第二份"}。回 1 允许,回 2 拒绝'
        const wxFollow = ['!tool project_send {"project":"微信项目"}', `!tool thread_send ${JSON.stringify({ thread: 'T1', text: ['!tool write {"path":"../wx2.txt","content":"第二份"}', '!tool thread_done {"summary":"第二份也写好了。"}'].join('\n') })}`].join('\n')
        await ilinkControl({ deliver: [ownerMessage(13, wxFollow)] })
        await pollFor(() => countOf(prompt2) === 1, 30_000)
        await ilinkControl({ deliver: [ownerMessage(14, '1 1')] })
        const expiredReply = await pollFor(() => countOf('这条授权已经处理过了') === 1, 20_000)
        const stillWaiting = wxLedger(wxThread?.id).filter((r) => r.type === 'permission/answered').length === 1
        await ilinkControl({ deliver: [ownerMessage(15, '1')] })
        const secondDone = await pollFor(() => countOf('【微信线程】\nT1 已完成:第二份也写好了。') === 1 && countOf('已允许') === 2, 30_000)
        const allAnswers = wxLedger(wxThread?.id).filter((r) => r.type === 'permission/answered').map((r) => [r.data.decision, r.data.by])
        check('⑱ 重启之后再经微信给 T1 派一件要授权的事(project_send → P 的 thread_send → T1):微信收到第二条授权提示(只有它在等,不带编号);回过期的编号「1 1」答「这条授权已经处理过了」、T1 照旧在等;再回 1 才放行(by ext:wechat),T1 写完推回状态',
          expiredReply === true && stillWaiting && secondDone === true && JSON.stringify(allAnswers) === '[["allow","ext:wechat"],["allow","ext:wechat"]]' && existsSync(path.join(wxRoot, 'wx2.txt')),
          `${JSON.stringify(ownerTexts())}\n${JSON.stringify(allAnswers)}`)
        const relayBackendLog = existsSync(path.join(store, 'log', 'backend.log')) ? readFileSync(path.join(store, 'log', 'backend.log'), 'utf8') : ''
        check('⑱ 后端日志里没有令牌、context_token、消息正文与文件内容',
          relayBackendLog.includes('"wechat message sent"') && !relayBackendLog.includes(wechatToken) && !/smoke-owner-ctx-|微信里要的文件|做好的文件|第二份|已转给|这条授权已经处理过了/.test(relayBackendLog),
          relayBackendLog.split('\n').filter((line) => /wechat/.test(line)).slice(-10).join('\n'))
        cli('wechat', 'logout')
      } finally {
        rmSync(wxRoot, { recursive: true, force: true })
      }
    } finally {
      delete env.ONETHING_NEXT_WECHAT_ILINK_BASE
      wechatServer.kill('SIGKILL')
      rmSync(wechatDir, { recursive: true, force: true })
    }

    const relayAgentDir = cli('agent', 'list').lines[0]?.dir
    mkdirSync(relayAgentDir, { recursive: true })
    writeFileSync(path.join(relayAgentDir, 'smoke-relay.md'), '---\nname: smoke-relay\nkind: chat\ntools: projects\n---\n冒烟用的转发 agent:要在项目里办的事用 project_send 转过去。\n')
    const relayReloaded = cli('agent', 'reload')
    const relayActivated = cli('agent', 'activate', 'kind=chat', 'name=smoke-relay')
    try {
      const relayLedger = (id) => cli('session', 'ledger', `sessionId=${id}`).lines[0]?.records ?? []
      const finalText = (message) => {
        const texts = (message?.parts ?? []).filter((part) => part.kind === 'text' && typeof part.content === 'string')
        const last = texts.at(-1)?.requestIndex
        return texts.filter((part) => part.requestIndex === last).map((part) => part.content).join('')
      }
      const relayProjectId = cli('session', 'create', 'kind=project', `workdir=${workdir}`, 'title=转发项目').lines[0]?.id
      const relayText = [
        '!tool project_send {"project":"转发项目"}',
        `!tool thread_open ${JSON.stringify({ title: '转发线程', instructions: '!tool thread_done {"summary":"转发线程做完了。细节略。"}' })}`,
      ].join('\n')
      const relayChat = cli('chat', '--title', '转发冒烟', relayText)
      const relayChatId = relayChat.lines.find((l) => l?.kind === 'session')?.sessionId
      const relayRecords = recordsOf(relayChat.lines)
      const relayUser = relayRecords.find((r) => r.type === 'message/user')
      const relaySent = relayRecords.find((r) => r.type === 'toolCall/result')
      const projectsBlock = relayRecords.find((r) => r.type === 'run/start')?.data.environment.blocks.find((block) => block.key === 'projects')?.text
      check('⑰ 一只测试 agent 文件(kind chat、tools: projects)激活到 chat 那一格,桌面上的 chat 会话 C 里调 project_send:工具 ok、答「已转给 转发项目,它的回复会自动发回这里」;这一轮 run/start 的环境块里有 projects 块列着转发项目',
        relayReloaded.code === 0 && relayActivated.code === 0 && relayChat.code === 0 && relaySent?.data.ok === true && relaySent.data.result.text === '已转给 转发项目,它的回复会自动发回这里'
          && typeof projectsBlock === 'string' && projectsBlock.includes(`转发项目(${workdir})`),
        `${relayActivated.raw}\n${relayChat.raw.slice(-600)}\n${JSON.stringify(projectsBlock)}`)
      const projectUser = await pollFor(() => relayLedger(relayProjectId).find((r) => r.type === 'message/user'))
      check('⑰ 项目 P 收到的那条用户消息是 C 的原话,origin 是 C 里那句话',
        projectUser?.data.content === relayText && projectUser.data.origin?.sessionId === relayChatId && projectUser.data.origin.messageId === relayUser?.data.id,
        JSON.stringify(projectUser?.data))
      const noticeIn = (kind, from) => relayLedger(relayChatId).find((r) => r.type === 'notice/posted' && r.data.kind === kind && r.data.from.sessionId === from)
      const projectNotice = await pollFor(() => noticeIn('reply', relayProjectId))
      const projectReply = (cli('session', 'get', `sessionId=${relayProjectId}`).lines[0]?.messages ?? []).find((m) => m.role === 'assistant')
      check('⑰ P 这一轮跑完:C 的账本里出现 notice/posted { kind: reply },正文是 P 的最终回复',
        projectReply?.status === 'completed' && finalText(projectReply).length > 0 && projectNotice?.data.text === finalText(projectReply),
        `${JSON.stringify(projectNotice?.data)}\n${finalText(projectReply)}`)
      const relayThread = await pollFor(() => cli('threads', 'board', `sessionId=${relayProjectId}`).lines[0]?.threads?.find((row) => row.ordinal === 1))
      const threadCreated = relayLedger(relayThread?.id).find((r) => r.type === 'session/created')
      check('⑰ P 用 thread_open 开出的线程 T1 的 session/created.origin 也是 C',
        relayThread?.title === '转发线程' && threadCreated?.data.origin?.sessionId === relayChatId && threadCreated.data.origin.messageId === relayUser?.data.id,
        JSON.stringify(threadCreated?.data))
      const threadStatus = await pollFor(() => noticeIn('status', relayThread?.id))
      const threadNotice = await pollFor(() => noticeIn('reply', relayThread?.id))
      const threadReply = (cli('session', 'get', `sessionId=${relayThread?.id}`).lines[0]?.messages ?? []).find((m) => m.role === 'assistant')
      check('⑰ T1 调 thread_done 后 C 收到 status 通知「T1 已完成:转发线程做完了。」(from 是 T1);T1 跑完 C 直接收到它的 reply 通知,正文是 T1 的最终回复',
        threadStatus?.data.text === 'T1 已完成:转发线程做完了。' && threadStatus.data.from.by === 'ext:threads'
          && threadReply?.status === 'completed' && threadNotice?.data.text === finalText(threadReply),
        `${JSON.stringify(threadStatus?.data)}\n${JSON.stringify(threadNotice?.data)}`)
    } finally {
      cli('agent', 'activate', 'kind=chat', 'name=null')
      rmSync(path.join(relayAgentDir, 'smoke-relay.md'), { force: true })
    }

    const deepseekDir = mkdtempSync(path.join(os.tmpdir(), 'onething-next-smoke-deepseek-'))
    const deepseekScript = path.join(deepseekDir, 'fake-deepseek.mjs')
    const deepseekPortFile = path.join(deepseekDir, 'port')
    const deepseekLogFile = path.join(deepseekDir, 'requests.jsonl')
    writeFileSync(deepseekScript, [
      "import { appendFileSync, writeFileSync } from 'node:fs'",
      "import { createServer } from 'node:http'",
      'const [portFile, logFile] = process.argv.slice(2)',
      'const server = createServer((req, res) => {',
      "  appendFileSync(logFile, JSON.stringify({ method: req.method, url: req.url, authorization: req.headers.authorization ?? null }) + '\\n')",
      "  if (req.method === 'GET' && req.url === '/user/balance' && req.headers.authorization === 'Bearer sk-smoke-deepseek-good') {",
      "    res.writeHead(200, { 'content-type': 'application/json' })",
      "    res.end(JSON.stringify({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }] }))",
      '    return',
      '  }',
      "  res.writeHead(401, { 'content-type': 'application/json' })",
      "  res.end(JSON.stringify({ error: { message: 'Authentication Fails', type: 'authentication_error' } }))",
      '})',
      "server.listen(0, '127.0.0.1', () => { writeFileSync(portFile, String(server.address().port)) })",
    ].join('\n'))
    const deepseekServer = spawn(process.execPath, [deepseekScript, deepseekPortFile, deepseekLogFile], { stdio: 'ignore' })
    try {
      const deepseekPort = await pollFor(() => (existsSync(deepseekPortFile) ? readFileSync(deepseekPortFile, 'utf8') : null))
      const deepseekLog = () => (existsSync(deepseekLogFile) ? parseLines(readFileSync(deepseekLogFile, 'utf8')) : [])
      env.ONETHING_NEXT_DEEPSEEK_BASE = `http://127.0.0.1:${deepseekPort}`
      cli('backend', 'stop')
      const balanceStarted = cli('backend', 'start')
      const goodKey = cli('credentials', 'add', 'providerId=deepseek', 'secret=sk-smoke-deepseek-good', 'label=冒烟余额')
      const goodId = goodKey.lines[0]?.id
      const good = cli('credentials', 'balance', `credentialId=${goodId}`)
      const goodBalance = good.lines[0]
      check('⑲ 假 DeepSeek 配进 ONETHING_NEXT_DEEPSEEK_BASE 重起后端,credentials add 一把 deepseek 钥匙后 credentials balance credentialId=<它>:退 0、state ok、available true,items 是官方样例原样的十进制字符串(110.00 / 10.00 / 100.00);假端点只收到一次 GET /user/balance,带 Bearer <这把钥匙>;输出里没有钥匙原文',
        balanceStarted.code === 0 && goodKey.code === 0 && good.code === 0 && goodBalance?.state === 'ok' && goodBalance.providerId === 'deepseek' && goodBalance.credentialId === goodId && goodBalance.available === true && typeof goodBalance.checkedAt === 'number'
          && JSON.stringify(goodBalance.items) === JSON.stringify([{ currency: 'CNY', total: '110.00', granted: '10.00', toppedUp: '100.00' }])
          && JSON.stringify(deepseekLog()) === JSON.stringify([{ method: 'GET', url: '/user/balance', authorization: 'Bearer sk-smoke-deepseek-good' }]) && !good.raw.includes('sk-smoke-deepseek-good'),
        `${good.raw}\n${JSON.stringify(deepseekLog())}`)
      const badId = cli('credentials', 'add', 'providerId=deepseek', 'secret=sk-smoke-deepseek-bad').lines[0]?.id
      const bad = cli('credentials', 'balance', `credentialId=${badId}`)
      check('⑲ 假端点不认的钥匙:退 0,答 state failed、failure unauthorized、httpStatus 401(结构化的结果,不是错误码)',
        bad.code === 0 && bad.lines[0]?.state === 'failed' && bad.lines[0].failure === 'unauthorized' && bad.lines[0].httpStatus === 401 && deepseekLog().length === 2,
        bad.raw)
      const fakeKeyId = cli('credentials', 'add', 'providerId=fake', 'secret=sk-smoke-fake').lines[0]?.id
      const unsupported = cli('credentials', 'balance', `credentialId=${fakeKeyId}`)
      check('⑲ 没登记查法的服务商(fake)的钥匙:退 1、错误码 BALANCE_NOT_SUPPORTED;假端点没多收请求',
        unsupported.code === 1 && unsupported.lines[0]?.error?.code === 'BALANCE_NOT_SUPPORTED' && deepseekLog().length === 2,
        unsupported.raw)
      for (const id of [goodId, badId, fakeKeyId]) cli('credentials', 'remove', `id=${id}`)
    } finally {
      delete env.ONETHING_NEXT_DEEPSEEK_BASE
      deepseekServer.kill('SIGKILL')
      rmSync(deepseekDir, { recursive: true, force: true })
    }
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
  rmSync(outsideDir, { recursive: true, force: true })
}

if (failures.length > 0) {
  console.error(`[chat-smoke] failed: ${failures.length} 条`)
  for (const f of failures) console.error(`  ✗ ${f}`)
  process.exit(1)
}
console.log(`[chat-smoke] ok —— ${real ? 'S0 完成标志(真 DeepSeek)' : 'S0、S2 与凭证池完成标志(假服务商)'}全部命中`)
