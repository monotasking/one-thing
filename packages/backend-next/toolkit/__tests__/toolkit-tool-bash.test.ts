import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { Processes } from '@onething/backend-next/process'
import type { ToolResultData } from '@onething/contract/stages'
import type { ToolContext } from '../toolkit-tool.js'
import type { ShellPlace } from '../tools/toolkit-tool-bash-terminal.js'
import { bareSystem } from './toolkit-bare-system.js'
import { BASH_MAX_WAIT_SECONDS, TOOL_WAIT_DEFAULT_SECONDS, bashTool, ToolOutputs } from '../toolkit.js'

const LOGS_OPENED_AT = 1_800_000_000_000

let root: string
let workdir: string
let outputs: ToolOutputs
let handles: ToolContext['handles']
beforeEach(async () => {
  handles = countingHandles()
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-bash-'))
  workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir)
  outputs = new ToolOutputs({ sessionsDir: path.join(root, 'sessions'), clock: createManualClock(LOGS_OPENED_AT), log: noopLogger })
})
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

function countingHandles(): ToolContext['handles'] {
  const opened = { last: 0 }
  return { open: (draft) => { opened.last += 1; draft(opened.last); return Promise.resolve(opened.last) }, read: () => Promise.resolve(null), take: () => Promise.reject(new Error('没有')), write: () => Promise.reject(new Error('这里不写名字')), stop: () => Promise.reject(new Error('这里不停名字')) }
}

interface Run {
  readonly ctx: ToolContext
  readonly live: string[]
}

function context(patch: Partial<ToolContext> = {}, processGroups: ShellPlace['processGroups'] = { track: () => () => undefined }): Run {
  const live: string[] = []
  const signal = patch.signal ?? new AbortController().signal
  const ctx: ToolContext = {
    sessionId: 's', spaceId: 'default', runId: 'r', callId: 'c1', origin: { sessionId: 's', messageId: 'm' }, workdir, outputs: outputs.ofSession('s'), handles, clip: (text) => Promise.resolve(text),
    signal, log: noopLogger, clock: systemClock, sys: bareSystem(workdir, { signal, processGroups, output: (text) => { live.push(text) } }),
    output: (text) => { live.push(text) }, markQueued: () => undefined, markStarted: () => undefined, stopCall: () => Promise.resolve('missing' as const),
    text: () => { throw new Error('bash 跑的时候不读文字文件') },
    fileOf: () => Promise.reject(new Error('bash 不交文件')), keepMedia: () => Promise.reject(new Error('这里不存图')), attachMedia: () => undefined, exit: () => Promise.reject(new Error('不收场')),
    ...patch,
  }
  return { ctx, live }
}

const bash = (args: Record<string, unknown>, run: Run = context()): Promise<string> => bashTool.run(bashTool.parse({ desc: '跑命令', ...args }), run.ctx).then(text)

describe('bash 经管道跑(bash.md §2–§4)', () => {
  it('§7.1 管道不是伪终端:test -t 1 为假,COLUMNS / LINES 是 120 / 40,TERM / PAGER / GIT_PAGER 设好;实时输出是原样字节(\\n 换成 \\r\\n),给模型的结果没有颜色代码,\\r 进度条只剩最后一帧;stderr 也收进来', async () => {
    const run = context()
    const result = await bash({ command: "test -t 1 || echo pipe; printf '\\033[31mred\\033[0m plain\\n'; for i in 1 2 3; do printf '\\rprogress %d%%' $((i*33)); done; echo; echo \"$COLUMNS $LINES\"; echo \"$TERM $PAGER $GIT_PAGER\"; echo oops >&2" }, run)
    expect(result).toBe('pipe\nred plain\nprogress 99%\n120 40\nxterm-256color cat cat\noops\n[exit 0]')
    expect(run.live.join('')).toContain('\u001b[31mred\u001b[0m plain\r\n')
    expect(run.live.join('')).toContain('\rprogress 33%\rprogress 66%\rprogress 99%')
  })

  it('跑很多次也不攒文件描述符(10-28:伪终端那一版每次漏一个 /dev/ptmx,跑满系统上限后所有命令 posix_spawnp failed)', async () => {
    const openFds = async (): Promise<number> => (await fs.readdir('/dev/fd')).length
    await bash({ command: 'true' })
    const before = await openFds()
    for (let i = 0; i < 30; i++) await bash({ command: 'echo hi; echo err >&2' })
    expect(await openFds()).toBeLessThanOrEqual(before + 2)
  })

  it('桌面拉起后端时带的 ELECTRON_RUN_AS_NODE 不传给命令:命令里起的 Electron 应用(code 之类)不会被当成纯 node 跑', async () => {
    const before = process.env.ELECTRON_RUN_AS_NODE
    process.env.ELECTRON_RUN_AS_NODE = '1'
    try {
      expect(await bash({ command: 'echo "${ELECTRON_RUN_AS_NODE-unset}"' })).toBe('unset\n[exit 0]')
    } finally {
      if (before === undefined) delete process.env.ELECTRON_RUN_AS_NODE
      else process.env.ELECTRON_RUN_AS_NODE = before
    }
  })

  it('末尾一行是退出码;超过 120 列的行折回来拼成一行;宽字符照样;没有输出只有退出码那一行', async () => {
    expect(await bash({ command: "printf '%0250d\\n' 0 | tr 0 x; echo 你好世界; exit 3" })).toBe(`${'x'.repeat(250)}\n你好世界\n[exit 3]`)
    expect(await bash({ command: 'true' })).toBe('[exit 0]')
  })

  it('输出超过终端能留的行数:结果第一行如实说更早的行没有留下,后面是最后那些行', async () => {
    const lines = (await bash({ command: 'seq 1 12000' })).split('\n')
    expect(lines[0]).toBe('[输出超过 10040 行,终端只留下最后这些行,更早的没有留下]')
    expect(Number(lines[1])).toBeGreaterThan(1)
    expect(lines.slice(-2)).toEqual(['12000', '[exit 0]'])
  })

  it('wait 是秒:缺省 120,给了就用,0 是马上要号,超过 600 按 600,负数按缺省;timeout / background 不再认', () => {
    expect(TOOL_WAIT_DEFAULT_SECONDS).toBe(120)
    expect(BASH_MAX_WAIT_SECONDS).toBe(600)
    expect(bashTool.parse({ desc: '跑命令', command: 'ls' })).toEqual({ command: 'ls', wait: 120 })
    expect(bashTool.parse({ desc: '跑命令', command: 'ls', wait: 5 })).toEqual({ command: 'ls', wait: 5 })
    expect(bashTool.parse({ desc: '跑命令', command: 'ls', wait: 0 })).toEqual({ command: 'ls', wait: 0 })
    expect(bashTool.parse({ desc: '跑命令', command: 'ls', wait: 601 })).toEqual({ command: 'ls', wait: 600 })
    expect(bashTool.parse({ desc: '跑命令', command: 'ls', wait: -3 })).toEqual({ command: 'ls', wait: 120 })
    expect(bashTool.parse({ desc: '跑命令', command: 'ls', timeout: 5, background: true })).toEqual({ command: 'ls', wait: 120 })
    expect(bashTool.waitSeconds({ command: 'ls', wait: 7 })).toBe(7)
  })

  it('desc 排在 command 前面、可不写:漏写照样跑;确认和号上的标签仍是命令本身,不是 desc', () => {
    expect(bashTool.inputSchema).toEqual({ type: 'object', properties: { desc: { type: 'string' }, command: { type: 'string' }, wait: { type: 'number' } }, required: ['command'] })
    expect(Object.keys(bashTool.inputSchema.properties)).toEqual(['desc', 'command', 'wait'])
    expect(bashTool.parse({ command: 'rm -rf build' })).toEqual(bashTool.parse({ desc: '清掉构建产物', command: 'rm -rf build' }))
    expect(bashTool.callLabel(bashTool.parse({ desc: '看看目录', command: 'rm -rf build' }))).toBe('rm -rf build')
  })

  it('收场话从结果最后一行读:[exit N] 给退出码,[exit signal X] 给信号,别的退回第一行', () => {
    expect(bashTool.ending({ text: 'a\nb\n[exit 3]' }, true)).toEqual({ code: 3, summary: 'exit 3' })
    expect(bashTool.ending({ text: 'a\n[exit signal SIGKILL]' }, true)).toEqual({ code: null, summary: 'signal SIGKILL' })
    expect(bashTool.ending({ text: '工具执行失败:炸了' }, false)).toEqual({ code: null, summary: '工具执行失败:炸了' })
  })

  it('bash 自己不设时限:时钟走过十分钟,命令照跑,直到它自己结束', async () => {
    const clock = createManualClock()
    const controller = new AbortController()
    const run = context({ clock, signal: controller.signal })
    const pending = bash({ command: 'echo up; sleep 30' }, run)
    await waitFor(() => run.live.join('').includes('up'))
    clock.advance(600_000)
    expect(await settledWithin(pending, 200)).toBe(false)
    controller.abort()
    expect((await pending).endsWith('[exit signal SIGKILL]')).toBe(true)
  })

  it('被中止也整组杀掉,结果末尾照旧写 [exit signal SIGKILL]', async () => {
    const controller = new AbortController()
    const run = context({ signal: controller.signal })
    const pending = bash({ command: 'sleep 30 & echo $!; wait' }, run)
    await waitFor(() => /\d+\r\n/.test(run.live.join('')))
    controller.abort()
    const result = await pending
    expect(result.endsWith('\n[exit signal SIGKILL]')).toBe(true)
    expect(await goneWithin(Number(result.split('\n')[0]), 1_000)).toBe(true)
  })

  it('§7.5 命令正常结束:它 & 出去、还在跑的进程被整组杀掉,工具立刻返回', async () => {
    const started = Date.now()
    const result = await bash({ command: 'sleep 30 > /dev/null 2>&1 & echo $!' })
    const childPid = Number(result.split('\n')[0])
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(result.endsWith('\n[exit 0]')).toBe(true)
    expect(childPid).toBeGreaterThan(0)
    expect(await goneWithin(childPid, 1_000)).toBe(true)
  })

  it('跑着的时候它的进程组(组号 = bash 的 pid)记在进程组表上,收场后从表上删掉', async () => {
    const groupsFile = path.join(root, 'process-groups.json')
    const processes = new Processes({ clock: systemClock, log: noopLogger, groupsFile })
    const savedGroups = async (): Promise<number[]> => (JSON.parse(await fs.readFile(groupsFile, 'utf8')) as { groups: number[] }).groups
    const controller = new AbortController()
    const run = context({ signal: controller.signal }, { track: (pgid) => processes.trackGroup(pgid) })
    const pending = bash({ command: 'echo $$; sleep 30' }, run)
    await waitFor(() => /\d+\r\n/.test(run.live.join('')))
    const running = await savedGroups()
    expect(running).toEqual([Number(run.live.join('').trim())])
    expect(() => process.kill(-running[0], 0)).not.toThrow()
    controller.abort()
    await pending
    expect(await savedGroups()).toEqual([])
  })

  it('§7.8 git log 不卡:仓库里配了会卡住的翻页器(core.pager = sleep 30),GIT_PAGER=cat 盖过它,50 条提交一次打完', async () => {
    const git = (...args: string[]): void => { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: workdir, stdio: 'ignore' }) }
    git('init', '-q')
    git('config', 'core.pager', 'sleep 30')
    for (let i = 1; i <= 50; i++) git('commit', '-q', '--allow-empty', '-m', `c${i}`)
    const started = Date.now()
    const result = await bash({ command: 'git log --format=%s' })
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(result).toBe(`${Array.from({ length: 50 }, (_, i) => `c${50 - i}`).join('\n')}\n[exit 0]`)
  }, 30_000)

  it('工作目录没了:不起进程,抛错说清楚', async () => {
    await fs.rm(workdir, { recursive: true })
    await expect(bash({ command: 'true' })).rejects.toThrow(`工作目录不在了:${workdir}`)
  })
})

const text = (r: ToolResultData): string => ('text' in r ? String(r.text) : '')

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 500 && !(await condition()); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(await condition()).toBe(true)
}

async function settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([promise.then(() => true, () => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))])
}

async function goneWithin(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return false
}
