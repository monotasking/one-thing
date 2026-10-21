import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { Processes } from '@onething/backend-next/process'
import type { ToolResultData } from '@onething/contract/stages'
import { TOOL_RESULT_INLINE_LIMIT_BYTES } from '../toolkit-runner.js'
import type { ToolContext } from '../toolkit-tool.js'
import { BASH_DEFAULT_TIMEOUT_SECONDS, BASH_MAX_TIMEOUT_SECONDS, bashTool, readTool } from '../toolkit.js'
import { BASH_HEAD_BYTES } from '../tools/toolkit-tool-bash-output.js'

let root: string
let workdir: string
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-bash-'))
  workdir = path.join(root, 'workdir')
  await fs.mkdir(workdir)
})
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

interface Run {
  readonly ctx: ToolContext
  readonly live: string[]
}

function context(patch: Partial<ToolContext> = {}): Run {
  const live: string[] = []
  const ctx: ToolContext = {
    sessionId: 's', runId: 'r', callId: 'c1', origin: { sessionId: 's', messageId: 'm' }, workdir, scratchDir: path.join(root, 'scratch', 's'),
    signal: new AbortController().signal, log: noopLogger, clock: systemClock, processGroups: { track: () => () => undefined },
    liveOutput: (text) => { live.push(text) },
    loadTools: () => Promise.reject(new Error('bash 不加载工具')), askPermission: () => Promise.reject(new Error('bash 不在跑到一半时问人')), deliver: () => Promise.reject(new Error('bash 不交文件')),
    ...patch,
  }
  return { ctx, live }
}

const bash = (args: Record<string, unknown>, run: Run = context()): Promise<string> => bashTool.run(bashTool.parse(args), run.ctx).then(text)

describe('bash 在伪终端里跑(bash.md §2–§4)', () => {
  it('§7.1 伪终端:test -t 1 为真,终端 40 行 × 120 列,TERM / PAGER / GIT_PAGER 设好;实时输出是带颜色的原样字节,给模型的结果没有颜色代码,\\r 进度条只剩最后一帧', async () => {
    const run = context()
    const result = await bash({ command: "test -t 1 && echo tty; printf '\\033[31mred\\033[0m plain\\n'; for i in 1 2 3; do printf '\\rprogress %d%%' $((i*33)); done; echo; stty size; echo \"$TERM $PAGER $GIT_PAGER\"" }, run)
    expect(result).toBe('tty\nred plain\nprogress 99%\n40 120\nxterm-256color cat cat\n[exit 0]')
    expect(run.live.join('')).toContain('\u001b[31mred\u001b[0m plain\r\n')
    expect(run.live.join('')).toContain('\rprogress 33%\rprogress 66%\rprogress 99%')
    expect(await fs.readFile(path.join(root, 'scratch', 's', 'c1.log'), 'utf8')).toBe(result)
  })

  it('末尾一行是退出码;超过 120 列的行折回来拼成一行;宽字符照样;没有输出只有退出码那一行', async () => {
    expect(await bash({ command: "printf '%0250d\\n' 0 | tr 0 x; echo 你好世界; exit 3" })).toBe(`${'x'.repeat(250)}\n你好世界\n[exit 3]`)
    expect(await bash({ command: 'true' })).toBe('[exit 0]')
  })

  it('§7.3 渲染后超过 32KB:头 8KB + 中间一行(省略多少字节、完整输出的路径)+ 尾巴,总长不超过 32KB;完整输出存在 scratchDir 下以调用 id 命名的文件里,read 读得到', async () => {
    const result = await bash({ command: 'seq 1 9000' })
    const full = await fs.readFile(path.join(root, 'scratch', 's', 'c1.log'), 'utf8')
    expect(full).toBe(`${Array.from({ length: 9000 }, (_, i) => String(i + 1)).join('\n')}\n[exit 0]`)
    const [head, middle, ...tail] = result.split(/\n(?=\[中间省略)|(?<=\])\n/)
    expect(Buffer.byteLength(result, 'utf8')).toBeLessThanOrEqual(TOOL_RESULT_INLINE_LIMIT_BYTES)
    expect(head).toBe(full.slice(0, BASH_HEAD_BYTES))
    const omitted = Number(/^\[中间省略 (\d+) 字节,完整输出在 (.+)\]$/.exec(middle)?.[1])
    expect(middle).toBe(`[中间省略 ${omitted} 字节,完整输出在 ${path.join(root, 'scratch', 's', 'c1.log')}]`)
    expect(full.endsWith(tail.join('\n'))).toBe(true)
    expect(head.length + omitted + tail.join('\n').length).toBe(full.length)
    expect(tail.join('\n').endsWith('8999\n9000\n[exit 0]')).toBe(true)
    const page = text(await readTool.run(readTool.parse({ path: path.join(root, 'scratch', 's', 'c1.log'), offset: 9001 }), context().ctx))
    expect(page).toBe('9001\t[exit 0]\n[第 9001–9001 行,到文件末尾]')
  })

  it('输出超过终端能留的行数:结果第一行如实说更早的行没有留下,后面是最后那些行', async () => {
    const result = await bash({ command: 'seq 1 12000' })
    const full = await fs.readFile(path.join(root, 'scratch', 's', 'c1.log'), 'utf8')
    const lines = full.split('\n')
    expect(lines[0]).toBe('[输出超过 10040 行,终端只留下最后这些行,更早的没有留下]')
    expect(Number(lines[1])).toBeGreaterThan(1)
    expect(lines.slice(-2)).toEqual(['12000', '[exit 0]'])
    expect(result.startsWith(lines[0])).toBe(true)
  })

  it('§7.4 timeout 是秒:缺省 120,给了就用,超过 600 按 600,不是正数按缺省;旧参数 timeoutMs 不认', () => {
    expect(BASH_DEFAULT_TIMEOUT_SECONDS).toBe(120)
    expect(BASH_MAX_TIMEOUT_SECONDS).toBe(600)
    expect(bashTool.parse({ command: 'ls' })).toEqual({ command: 'ls', timeout: 120 })
    expect(bashTool.parse({ command: 'ls', timeout: 5 })).toEqual({ command: 'ls', timeout: 5 })
    expect(bashTool.parse({ command: 'ls', timeout: 601 })).toEqual({ command: 'ls', timeout: 600 })
    expect(bashTool.parse({ command: 'ls', timeout: 0 })).toEqual({ command: 'ls', timeout: 120 })
    expect(bashTool.parse({ command: 'ls', timeout: -3 })).toEqual({ command: 'ls', timeout: 120 })
    expect(bashTool.parse({ command: 'ls', timeoutMs: 1_000 })).toEqual({ command: 'ls', timeout: 120 })
    expect(bashTool.inputSchema).toEqual({ type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number' } }, required: ['command'] })
  })

  it('§7.4 到点整组杀掉:时钟走过 timeout 秒,命令和它 & 出去的进程一起死,结果末尾写「超时 N 秒,已杀掉」', async () => {
    const clock = createManualClock()
    const run = context({ clock })
    const pending = bash({ command: 'sleep 30 & echo $!; wait', timeout: 2 }, run)
    await waitFor(() => /\d+\r\n/.test(run.live.join('')))
    clock.advance(1_999)
    expect(await settledWithin(pending, 100)).toBe(false)
    clock.advance(1)
    const result = await pending
    const childPid = Number(result.split('\n')[0])
    expect(result.endsWith('\n[超时 2 秒,已杀掉]')).toBe(true)
    expect(childPid).toBeGreaterThan(0)
    expect(await goneWithin(childPid, 1_000)).toBe(true)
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
    const run = context({ signal: controller.signal, processGroups: { track: (pgid) => processes.trackGroup(pgid) } })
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
    const result = await bash({ command: 'git log --format=%s', timeout: 20 })
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(result).toBe(`${Array.from({ length: 50 }, (_, i) => `c${50 - i}`).join('\n')}\n[exit 0]`)
  }, 30_000)

  it('工作目录没了:不起进程,抛错说清楚', async () => {
    await fs.rm(workdir, { recursive: true })
    await expect(bash({ command: 'true' })).rejects.toThrow(`工作目录不在了:${workdir}`)
  })
})

const text = (r: ToolResultData): string => ('text' in r ? String(r.text) : '')

async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(condition()).toBe(true)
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
