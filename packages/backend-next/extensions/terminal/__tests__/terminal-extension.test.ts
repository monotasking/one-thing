import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { TERMINAL_REPLAY_MAX_CHARS, terminalContract, type Terminal, type TerminalChunk } from '@onething/contract/terminal'
import { systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { bashTool, ToolOutputs, type ToolContext } from '@onething/backend-next/toolkit'
import { assembleBackend, type Backend } from '../../../backend.js'
import { terminalExtension } from '../terminal-extension.js'
import { bareSystem } from '../../../toolkit/__tests__/toolkit-bare-system.js'

interface Frame {
  readonly name: string
  readonly payload: { readonly terminalId: string } & Record<string, unknown>
}

interface Watch {
  readonly frames: Frame[]
  stop(): Promise<void>
}

const ENV_KEYS = ['SHELL', 'HOME', 'BASH_SILENCE_DEPRECATION_WARNING', 'ELECTRON_RUN_AS_NODE', 'ONETHING_NEXT_TEST_MARK', 'PAGER', 'GIT_PAGER'] as const
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

let root: string
let home: string
let workdir: string
let backend: Backend
let transport: Transport
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'next-terminal-')))
  home = path.join(root, 'home')
  workdir = path.join(root, 'workdir')
  await fs.mkdir(path.join(home, 'login-bin'), { recursive: true })
  await fs.mkdir(workdir)
  await fs.writeFile(path.join(home, '.bash_profile'), 'export LOGIN_MARK=yes\nexport PATH="$HOME/login-bin:$PATH"\n')
  Object.assign(process.env, { SHELL: '/bin/bash', HOME: home, BASH_SILENCE_DEPRECATION_WARNING: '1', ELECTRON_RUN_AS_NODE: '1', ONETHING_NEXT_TEST_MARK: 'backend-only', PAGER: 'users-own-pager' })
  delete process.env.GIT_PAGER
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [terminalExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, http: {} })
  const address = backend.address()
  if (address === null) throw new Error('后端没在听')
  transport = new Transport({ baseUrl: address.baseUrl, token: address.token })
})
afterEach(async () => {
  await backend.dispose()
  for (const key of ENV_KEYS) {
    const value = savedEnv[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await fs.rm(root, { recursive: true, force: true })
})

const terminal = () => new Client(transport).of(terminalContract)
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
const goneWithin = async (pid: number, ms: number): Promise<boolean> => {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(20)) if (!alive(pid)) return true
  return !alive(pid)
}
const pgidOf = (pid: number): number => Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).trim())
const savedGroups = async (): Promise<number[]> => (JSON.parse(await fs.readFile(path.join(root, 'store', 'run', 'process-groups.json'), 'utf8')) as { groups: number[] }).groups

async function until<T>(probe: () => T | undefined | null | false | Promise<T | undefined | null | false>, what: string, ms = 10_000): Promise<T> {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(20)) {
    const value = await probe()
    if (value !== undefined && value !== null && value !== false) return value
  }
  throw new Error(`等不到:${what}`)
}

async function watch(): Promise<Watch> {
  const controller = new AbortController()
  const frames: Frame[] = []
  const ready = { mark: () => {} }
  const readied = new Promise<void>((resolve) => { ready.mark = resolve })
  const pump = (async () => {
    for await (const frame of transport.stream({ signal: controller.signal })) {
      if (frame.kind === 'ready') ready.mark()
      if (frame.kind === 'signal' && frame.name.startsWith('terminal.')) frames.push({ name: frame.name, payload: frame.payload as Frame['payload'] })
    }
  })().catch(() => { ready.mark() })
  await readied
  return { frames, stop: async () => { controller.abort(); await pump } }
}

const framesOf = (stream: Watch, terminalId: string): Frame[] => stream.frames.filter((frame) => frame.payload.terminalId === terminalId)
const outputOf = (stream: Watch, terminalId: string): TerminalChunk[] => framesOf(stream, terminalId).filter((frame) => frame.name === 'terminal.output').map((frame) => ({ seq: Number(frame.payload.seq), text: String(frame.payload.text) }))
const textOf = (stream: Watch, terminalId: string): string => outputOf(stream, terminalId).map((chunk) => chunk.text).join('')
const replayedText = async (terminalId: string, afterSeq = 0): Promise<string> => (await terminal().queries.replay({ terminalId, afterSeq })).chunks.map((chunk) => chunk.text).join('')
const write = (opened: Terminal, data: string): Promise<{ ok: true }> => terminal().commands.write({ terminalId: opened.terminalId, data })

describe('终端扩展(U47 A-4)', () => {
  it('开 → 写 → 带序号的 terminal.output → replay 按序号补齐 → 改尺寸 stty 看得到 → shell 自己退出发 exited(在最后一批输出之后)→ close 发 closed、列表里没了', async () => {
    const stream = await watch()
    const opened = await terminal().commands.open({ cwd: workdir, cols: 100, rows: 30 })
    expect(opened).toMatchObject({ shell: '/bin/bash', cwd: workdir, cols: 100, rows: 30, status: 'running', exitCode: null, signal: null })
    expect(alive(opened.pid)).toBe(true)
    await write(opened, 'echo "mark-$((6*7)) cwd=$PWD"\r')
    await until(() => textOf(stream, opened.terminalId).includes(`mark-42 cwd=${workdir}\r\n`), '第一行输出')
    await write(opened, 'stty size\r')
    await until(() => textOf(stream, opened.terminalId).includes('30 100'), '第一次 stty size')

    const whole = await terminal().queries.replay({ terminalId: opened.terminalId })
    await until(() => outputOf(stream, opened.terminalId).length >= whole.lastSeq, '流里收齐 replay 之前发出的各批')
    const signalled = outputOf(stream, opened.terminalId)
    expect(signalled.map((chunk) => chunk.seq)).toEqual(Array.from({ length: signalled.length }, (_, index) => index + 1))
    expect(whole).toEqual({ terminalId: opened.terminalId, chunks: signalled.slice(0, whole.lastSeq), lastSeq: whole.lastSeq, dropped: null })
    expect(whole.lastSeq).toBeGreaterThanOrEqual(2)
    expect(await terminal().queries.replay({ terminalId: opened.terminalId, afterSeq: 1 })).toEqual({ ...whole, chunks: whole.chunks.slice(1) })

    expect(await terminal().commands.resize({ terminalId: opened.terminalId, cols: 120, rows: 40 })).toMatchObject({ cols: 120, rows: 40, status: 'running' })
    await write(opened, 'stty size\r')
    await until(() => textOf(stream, opened.terminalId).includes('40 120'), '改尺寸后的 stty size')

    await write(opened, 'exit 3\r')
    const exited = await until(() => framesOf(stream, opened.terminalId).find((frame) => frame.name === 'terminal.exited'), 'terminal.exited')
    expect(exited.payload).toEqual({ terminalId: opened.terminalId, exitCode: 3, signal: null })
    const names = framesOf(stream, opened.terminalId).map((frame) => frame.name)
    expect(names.indexOf('terminal.exited')).toBe(names.lastIndexOf('terminal.output') + 1)
    expect(names[0]).toBe('terminal.opened')
    expect((await terminal().queries.list({})).items).toEqual([{ ...opened, cols: 120, rows: 40, status: 'exited', exitCode: 3, signal: null }])
    await expect(write(opened, 'ls\r')).rejects.toMatchObject({ code: 'TERMINAL_EXITED' })
    await expect(terminal().commands.resize({ terminalId: opened.terminalId, cols: 10, rows: 10 })).rejects.toMatchObject({ code: 'TERMINAL_EXITED' })
    expect((await terminal().queries.replay({ terminalId: opened.terminalId })).lastSeq).toBe(outputOf(stream, opened.terminalId).length)

    expect(await terminal().commands.close({ terminalId: opened.terminalId })).toMatchObject({ status: 'exited', exitCode: 3 })
    await until(() => framesOf(stream, opened.terminalId).some((frame) => frame.name === 'terminal.closed'), 'terminal.closed')
    expect((await terminal().queries.list({})).items).toEqual([])
    await expect(terminal().queries.replay({ terminalId: opened.terminalId })).rejects.toMatchObject({ code: 'TERMINAL_NOT_FOUND' })
    await expect(terminal().commands.close({ terminalId: opened.terminalId })).rejects.toMatchObject({ code: 'TERMINAL_NOT_FOUND' })
    await stream.stop()
  })

  it('跑的是用户的登录 shell 与环境:读了 ~/.bash_profile(PATH 由它定)、用户自己的 PAGER 照旧、没有拉起后端时加的变量、没有 bash 工具给模型设的 PAGER=cat / GIT_PAGER=cat;同一个后端里 bash 工具照旧是 cat', async () => {
    const opened = await terminal().commands.open({ cwd: workdir, cols: 500 })
    await write(opened, 'echo "login=$LOGIN_MARK|path=$PATH|pager=[$PAGER]|git=[$GIT_PAGER]|electron=[$ELECTRON_RUN_AS_NODE]|next=[$ONETHING_NEXT_TEST_MARK]|term=$TERM|color=$COLORTERM|"\r')
    const pattern = /login=(\w*)\|path=([^|]*)\|pager=\[([^\]]*)\]\|git=\[([^\]]*)\]\|electron=\[([^\]]*)\]\|next=\[([^\]]*)\]\|term=([^|]*)\|color=([^|]*)\|/
    const match = await until(async () => pattern.exec(await replayedText(opened.terminalId)), '环境那一行')
    const [, login, pathValue, pager, gitPager, electron, next, term, color] = match
    expect({ login, pager, gitPager, electron, next, term, color }).toEqual({ login: 'yes', pager: 'users-own-pager', gitPager: '', electron: '', next: '', term: 'xterm-256color', color: 'truecolor' })
    expect(pathValue.startsWith(`${home}/login-bin:`)).toBe(true)

    const ctx: ToolContext = {
      sessionId: 's', spaceId: 'default', runId: 'r', callId: 'c1', origin: { sessionId: 's', messageId: 'm' }, workdir, outputs: new ToolOutputs({ sessionsDir: path.join(root, 'outputs'), clock: systemClock, log: noopLogger }).ofSession('s'), handles: { open: () => Promise.reject(new Error('这里不开号')), read: () => Promise.resolve(null), take: () => Promise.reject(new Error('没有')), write: () => Promise.reject(new Error('这里不写名字')), stop: () => Promise.reject(new Error('这里不停名字')) }, clip: (text: string) => Promise.resolve(text),
      signal: new AbortController().signal, log: noopLogger, clock: systemClock, sys: bareSystem(workdir),
      output: () => undefined, markQueued: () => undefined, markStarted: () => undefined, stopCall: () => Promise.resolve('missing' as const), text: () => { throw new Error('bash 跑的时候不读文字文件') },
      loadTools: () => Promise.reject(new Error('不加载工具')), fileOf: () => Promise.reject(new Error('不交文件')), keepMedia: () => Promise.reject(new Error('这里不存图')), exit: () => Promise.reject(new Error('不收场')),
    }
    const result = await bashTool.run(bashTool.parse({ command: 'echo "[$PAGER][$GIT_PAGER]"' }), ctx)
    expect('text' in result ? result.text : result).toBe('[cat][cat]\n[exit 0]')
  })

  it('close 在跑的终端:先给 shell 的进程组发 SIGHUP,shell 把它转给自己起的作业(作业控制下作业在别的进程组);进程组记在进程组表里、关掉后删掉;发 exited(signal SIGHUP)再发 closed', async () => {
    const stream = await watch()
    const opened = await terminal().commands.open({ cwd: workdir, cols: 200 })
    await write(opened, 'sleep 300 &\r')
    const job = Number((await until(() => /\[1\] (\d+)/.exec(textOf(stream, opened.terminalId)), '作业号'))[1])
    expect(pgidOf(job)).not.toBe(opened.pid)
    expect(await savedGroups()).toContain(opened.pid)
    expect(backend.processes.list().map((row) => [row.owner, row.kind, row.pid])).toEqual([['ext:terminal', 'pty', opened.pid]])
    expect(await terminal().commands.close({ terminalId: opened.terminalId })).toMatchObject({ status: 'exited', exitCode: null, signal: 'SIGHUP' })
    expect(await goneWithin(job, 2_000)).toBe(true)
    expect(alive(opened.pid)).toBe(false)
    expect(await savedGroups()).not.toContain(opened.pid)
    expect(backend.processes.list()).toEqual([])
    await until(() => framesOf(stream, opened.terminalId).some((frame) => frame.name === 'terminal.closed'), 'terminal.closed')
    expect(framesOf(stream, opened.terminalId).filter((frame) => frame.name !== 'terminal.output').map((frame) => [frame.name, frame.payload.signal])).toEqual([
      ['terminal.opened', null], ['terminal.exited', 'SIGHUP'], ['terminal.closed', undefined],
    ])
    await stream.stop()
  })

  it('界面断开(事件流关掉)不结束终端,重新连上后 replay 从断开前看到的序号补齐;后端收尾时所有终端连同作业整组收干净', async () => {
    const first = await watch()
    const kept = await terminal().commands.open({ cwd: workdir })
    await write(kept, 'echo before-$((1+1))\r')
    await until(() => textOf(first, kept.terminalId).includes('before-2'), '断开前的输出')
    const seen = outputOf(first, kept.terminalId).at(-1)?.seq ?? 0
    await first.stop()
    await write(kept, 'echo after-$((2+2))\r')
    await until(async () => (await replayedText(kept.terminalId, seen)).includes('after-4'), '断开后的输出')
    const caughtUp = await terminal().queries.replay({ terminalId: kept.terminalId, afterSeq: seen })
    expect(caughtUp.chunks[0].seq).toBe(seen + 1)
    expect(caughtUp.dropped).toBeNull()
    expect((await terminal().queries.list({})).items.map((row) => row.status)).toEqual(['running'])

    const other = await terminal().commands.open({ cwd: workdir })
    await write(other, 'sleep 300 &\r')
    const job = Number((await until(async () => /\[1\] (\d+)/.exec(await replayedText(other.terminalId)), '作业号'))[1])
    await backend.dispose()
    expect(await goneWithin(job, 2_000)).toBe(true)
    expect(alive(kept.pid)).toBe(false)
    expect(alive(other.pid)).toBe(false)
    expect(await savedGroups()).toEqual([])
  })

  it(`回放环有上限:输出超过约 ${TERMINAL_REPLAY_MAX_CHARS} 个字符后,从头要答 dropped(第 1 批到第 k 批),留下的从 k + 1 起连续、除最新一批外不超过上限;从 k 之后要就没丢`, async () => {
    const stream = await watch()
    const opened = await terminal().commands.open({ cwd: workdir })
    await write(opened, "head -c 1300000 /dev/zero | tr '\\0' x; echo; echo done-$((5*5))\r")
    await until(() => textOf(stream, opened.terminalId).includes('done-25'), '1.3M 个 x 之后的收尾', 30_000)
    const answer = await terminal().queries.replay({ terminalId: opened.terminalId })
    expect(textOf(stream, opened.terminalId).length).toBeGreaterThan(TERMINAL_REPLAY_MAX_CHARS)
    expect(answer.dropped?.fromSeq).toBe(1)
    const droppedThrough = answer.dropped?.toSeq ?? 0
    expect(answer.chunks.map((chunk) => chunk.seq)).toEqual(Array.from({ length: answer.lastSeq - droppedThrough }, (_, index) => droppedThrough + 1 + index))
    expect(answer.chunks.slice(0, -1).reduce((sum, chunk) => sum + chunk.text.length, 0)).toBeLessThanOrEqual(TERMINAL_REPLAY_MAX_CHARS)
    expect(answer.chunks.map((chunk) => chunk.text).join('')).toContain('done-25')
    expect((await terminal().queries.replay({ terminalId: opened.terminalId, afterSeq: droppedThrough })).dropped).toBeNull()
    expect((await terminal().queries.replay({ terminalId: opened.terminalId, afterSeq: droppedThrough - 1 })).dropped).toEqual({ fromSeq: droppedThrough, toSeq: droppedThrough })
    await stream.stop()
  })

  it('cwd 要是存在的目录的绝对路径(相对路径、不存在、是文件都答 CWD_NOT_FOUND),不给就在家目录开;尺寸缺省 80 × 24、0 与超过上限答 INVALID_INPUT;没有的终端答 TERMINAL_NOT_FOUND', async () => {
    await fs.writeFile(path.join(workdir, 'a.txt'), '')
    for (const cwd of ['workdir', path.join(root, 'missing'), path.join(workdir, 'a.txt')]) {
      await expect(terminal().commands.open({ cwd })).rejects.toMatchObject({ code: 'CWD_NOT_FOUND' })
    }
    const atHome = await terminal().commands.open({})
    expect(atHome).toMatchObject({ cwd: home, cols: 80, rows: 24 })
    await write(atHome, 'echo "pwd=$PWD|"; stty size\r')
    await until(async () => (await replayedText(atHome.terminalId)).includes(`pwd=${home}|`), '家目录')
    await until(async () => (await replayedText(atHome.terminalId)).includes('24 80'), '缺省尺寸')
    for (const cols of [0, 1001]) await expect(terminal().commands.open({ cwd: workdir, cols })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(terminal().commands.write({ terminalId: 'nope', data: 'x' })).rejects.toMatchObject({ code: 'TERMINAL_NOT_FOUND' })
    await expect(terminal().commands.resize({ terminalId: 'nope', cols: 10, rows: 10 })).rejects.toMatchObject({ code: 'TERMINAL_NOT_FOUND' })
  })
})
