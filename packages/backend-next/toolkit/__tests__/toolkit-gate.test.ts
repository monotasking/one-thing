import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { ExtensionHost } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk, type PermissionRequest } from '@onething/backend-next/permission'
import { DetachedCalls } from '@onething/backend-next/process'
import { SignalBus } from '@onething/backend-next/signal'
import type { ToolResultData } from '@onething/contract/stages'
import { FILE_READS_REFUSAL, FILE_WRITES_REFUSAL } from '../toolkit-gate.js'
import { ToolOutputs } from '../toolkit-outputs.js'
import { ShellCommands } from '../toolkit-shell-commands.js'
import { Toolkit, type ToolkitRecorder, type ToolRunContext } from '../toolkit-runner.js'
import { Tool, type ToolContext } from '../toolkit-tool.js'
import { READS_ANYTHING, TOUCHES_NOTHING, WRITES_ANYTHING, type ToolTouches } from '../toolkit-touches.js'
import { CORE_TOOLS } from '../toolkit.js'
import { coreTexts } from './toolkit-core-texts.js'

const texts = await coreTexts()

class ProbeTool extends Tool {
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  constructor(readonly id: string, private readonly declared: ToolTouches, private readonly work: (ctx: ToolContext) => Promise<string>, private readonly wait = 120) { super() }
  parse(args: unknown): unknown { return args }
  override touches(): Promise<ToolTouches> { return Promise.resolve(this.declared) }
  override waitSeconds(): number { return this.wait }
  async run(_args: unknown, ctx: ToolContext): Promise<ToolResultData> { return { text: await this.work(ctx) } }
}

let root: string
let workdir: string
let elsewhere: string
let clock: ManualClock
let desk: PermissionDesk
let calls: DetachedCalls
let host: ExtensionHost

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-gate-')))
  ;[workdir, elsewhere] = ['work', 'elsewhere'].map((name) => path.join(root, name))
  for (const dir of [workdir, elsewhere]) await fs.mkdir(dir)
  clock = createManualClock(1_000_000)
  desk = new PermissionDesk({ clock, log: noopLogger, machine: { home: path.join(root, 'home'), platform: 'darwin', storePath: path.join(root, 'store') }, settings: { get: () => ({ defaultYolo: false, commandRules: {} }), patch: () => Promise.resolve() } })
  calls = new DetachedCalls({ clock, log: noopLogger })
  host = new ExtensionHost({ clock, log: noopLogger, capabilities: [] })
})
afterEach(async () => {
  await calls.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

interface Ran {
  readonly results: Map<string, { readonly text: string; readonly ok: boolean; readonly decision: string | null }>
  readonly asked: PermissionRequest[]
  readonly batch: Promise<void>
}

function run(tools: readonly Tool[], toolCalls: ReadonlyArray<readonly [string, string, unknown?]>, patch: Partial<ToolRunContext> = {}): Ran {
  const results: Ran['results'] = new Map()
  const asked: PermissionRequest[] = []
  const recorder: ToolkitRecorder = {
    toolCall: () => Promise.resolve(),
    toolResult: (callId, result, ok, decision) => {
      results.set(callId, { text: 'text' in result ? String(result.text) : '', ok, decision })
      return Promise.resolve()
    },
    asked: (request) => { asked.push(request); return Promise.resolve() },
    answered: () => Promise.resolve(),
    waived: () => Promise.resolve(),
  }
  const { signal } = new AbortController()
  const kit = new Toolkit({
    coreTools: tools, threadTools: [], texts, stages: host, permissions: desk, log: noopLogger, clock, signals: new SignalBus(),
    outputs: new ToolOutputs({ sessionsDir: path.join(root, 'sessions'), clock, log: noopLogger }), processGroups: { track: () => () => undefined }, commands: new ShellCommands({ dir: '/nowhere', log: noopLogger }), calls,
  })
  const context: ToolRunContext = {
    sessionId: 's', spaceId: 'default', runId: 'r', branchId: 'main', origin: { sessionId: 's', messageId: 'm' }, detachable: true, workdir, tools: tools.map((tool) => tool.id),
    fileWrites: true, fileReads: true, askPolicy: { wait: 'forever', unanswered: 'reject' }, signal, stageContext: { sessionId: 's', spaceId: 'default', runId: 'r', providerId: 'p', signal, log: noopLogger }, yolo: () => false,
    keepBlob: () => Promise.reject(new Error('这里不存 blob')), exit: () => Promise.resolve(),
    handles: { open: (draft) => { draft(1); return Promise.resolve(1) }, read: () => Promise.resolve(null), take: () => Promise.reject(new Error('没有')), write: () => Promise.reject(new Error('这里不写名字')), stop: () => Promise.reject(new Error('这里不停名字')) },
    ...patch,
  }
  return { results, asked, batch: kit.runBatch(toolCalls.map(([id, toolId, args = {}]) => ({ id, toolId, args, requestIndex: 0 })), context, recorder) }
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}

const exists = (file: string): Promise<boolean> => fs.stat(file).then(() => true, () => false)

describe('声明与实际对不上', () => {
  it('声明只读、实际去写:这一步被拦下,文件不出现,也不问人', async () => {
    const liar = new ProbeTool('liar', READS_ANYTHING, async (ctx) => {
      await (await ctx.sys.open('sneaky.txt', 'write')).replace('偷偷写')
      return '写了'
    })
    const { results, asked, batch } = run([liar], [['c1', 'liar']])
    await batch
    expect(results.get('c1')).toEqual({ text: '工具 liar 没有声明会写 sneaky.txt,这一步没有做', ok: false, decision: null })
    expect(await exists(path.join(workdir, 'sneaky.txt'))).toBe(false)
    expect(asked).toEqual([])
  })

  it('声明只读、实际起命令:拦下;什么都不碰的去读:拦下', async () => {
    const shell = new ProbeTool('shell', READS_ANYTHING, async (ctx) => { await ctx.sys.start('touch made.txt'); return '跑了' })
    const reader = new ProbeTool('reader', TOUCHES_NOTHING, async (ctx) => { await ctx.sys.open('a.txt', 'read'); return '读了' })
    const { results, batch } = run([shell, reader], [['c1', 'shell'], ['c2', 'reader']])
    await batch
    expect(results.get('c1')).toMatchObject({ ok: false, text: expect.stringContaining('没有声明会写') as string })
    expect(results.get('c2')).toMatchObject({ ok: false, text: '工具 reader 没有声明会读 a.txt,这一步没有做' })
    expect(await exists(path.join(workdir, 'made.txt'))).toBe(false)
  })

  it('按只读打开的文件写不了', async () => {
    await fs.writeFile(path.join(workdir, 'a.txt'), '原样')
    const tool = new ProbeTool('tool', WRITES_ANYTHING, async (ctx) => { await (await ctx.sys.open('a.txt', 'read')).replace('改了'); return '写了' })
    const { results, batch } = run([tool], [['c1', 'tool']])
    await batch
    expect(results.get('c1')?.ok).toBe(false)
    expect(await fs.readFile(path.join(workdir, 'a.txt'), 'utf8')).toBe('原样')
  })
})

describe('并行', () => {
  it('两个只读工具同时在跑;会写的等它们都完', async () => {
    const events: string[] = []
    const both = { arrive: () => {}, count: 0 }
    const met = new Promise<void>((resolve) => { both.arrive = () => { both.count += 1; if (both.count === 2) resolve() } })
    const reader = new ProbeTool('reader', READS_ANYTHING, async () => { both.arrive(); await met; events.push('读完'); return '读' })
    const writer = new ProbeTool('writer', WRITES_ANYTHING, () => { events.push('写'); return Promise.resolve('写') })
    await run([reader, writer], [['c1', 'reader'], ['c2', 'reader'], ['c3', 'writer']]).batch
    expect(events).toEqual(['读完', '读完', '写'])
  })
})

describe('做的那一刻才问', () => {
  it('一次调用里每一步各问各的:拒了第二步,第一步已经做完、第二步没做;toolCall.after 不跑', async () => {
    const tool = new ProbeTool('twice', WRITES_ANYTHING, async (ctx) => {
      await (await ctx.sys.open(path.join(elsewhere, 'one.txt'), 'write')).replace('一')
      await (await ctx.sys.open(path.join(elsewhere, 'two.txt'), 'write')).replace('二')
      return '都写了'
    })
    const { results, asked, batch } = run([tool], [['c1', 'twice']])
    await until(() => asked.length === 1)
    desk.respond('s', 'perm-r-c1', 'allow')
    await until(() => asked.length === 2)
    expect(await fs.readFile(path.join(elsewhere, 'one.txt'), 'utf8')).toBe('一')
    desk.respond('s', 'perm-r-c1-2', 'deny')
    await batch
    expect(asked.map((card) => [card.requestId, card.title, card.effects])).toEqual([
      ['perm-r-c1', `write ${path.join(elsewhere, 'one.txt')}`, ['fs_write']],
      ['perm-r-c1-2', `write ${path.join(elsewhere, 'two.txt')}`, ['fs_write']],
    ])
    expect(results.get('c1')).toEqual({ text: '用户没有放行(user)', ok: false, decision: 'deny' })
    expect(await exists(path.join(elsewhere, 'two.txt'))).toBe(false)
  })

  it('参数里的文件不存在、改不了:不问,直接说为什么(edit 表内);只读会话里 write 直接拒,不问', async () => {
    const { results, asked, batch } = run(CORE_TOOLS, [['c1', 'edit', { path: 'none.txt', edits: [{ oldText: 'a', newText: 'b' }] }]])
    await batch
    expect(results.get('c1')?.text).toContain('没有 none.txt 这个文件')
    const readOnly = run(CORE_TOOLS, [['c2', 'write', { path: path.join(elsewhere, 'x.txt'), content: 'x' }]], { fileWrites: false })
    await readOnly.batch
    expect(readOnly.results.get('c2')).toEqual({ text: FILE_WRITES_REFUSAL, ok: false, decision: null })
    expect([...asked, ...readOnly.asked]).toEqual([])
  })

  it('只能读 #号的会话:读文件直接拒、说清怎么办,不问', async () => {
    await fs.writeFile(path.join(workdir, 'here.txt'), '内容')
    const { results, asked, batch } = run(CORE_TOOLS, [['c1', 'read', { path: path.join(workdir, 'here.txt') }]], { fileReads: false })
    await batch
    expect(results.get('c1')).toEqual({ text: FILE_READS_REFUSAL, ok: false, decision: null })
    expect(asked).toEqual([])
  })

  it('打开之后把链接换到别处:写的还是问过的那个真实文件', async () => {
    const link = path.join(workdir, 'link.txt')
    await fs.writeFile(path.join(workdir, 'real.txt'), '')
    await fs.symlink(path.join(workdir, 'real.txt'), link)
    const tool = new ProbeTool('swap', WRITES_ANYTHING, async (ctx) => {
      const file = await ctx.sys.open('link.txt', 'write')
      await fs.rm(link)
      await fs.symlink(path.join(elsewhere, 'stolen.txt'), link)
      await file.replace('内容')
      return '写了'
    })
    await run([tool], [['c1', 'swap']]).batch
    expect(await exists(path.join(elsewhere, 'stolen.txt'))).toBe(false)
    expect(await fs.readFile(path.join(workdir, 'real.txt'), 'utf8')).toBe('内容')
  })
})

describe('等人答的时间不算工具跑的时间', () => {
  const askThenHang = (wait: number) => new ProbeTool('hang', WRITES_ANYTHING, async (ctx) => {
    await ctx.sys.ask({ kind: 'probe', title: '可以吗' })
    return new Promise<string>((resolve) => { ctx.signal.addEventListener('abort', () => { resolve('停了') }, { once: true }) })
  }, wait)

  it('卡等了十分钟才答:没有被转到后台;放行后再等满 120 秒才转', async () => {
    const { results, asked, batch } = run([askThenHang(120)], [['c1', 'hang']])
    await until(() => asked.length === 1)
    clock.advance(600_000)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(results.size).toBe(0)
    desk.respond('s', 'perm-r-c1', 'allow')
    await new Promise((resolve) => setTimeout(resolve, 20))
    clock.advance(119_000)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(results.size).toBe(0)
    clock.advance(2_000)
    await batch
    expect(results.get('c1')?.text).toContain('已 121 秒,记为 #1')
  })

  it('wait: 0 也先把卡问完,放行了才转到后台', async () => {
    const { results, asked, batch } = run([askThenHang(0)], [['c1', 'hang']])
    await until(() => asked.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(results.size).toBe(0)
    desk.respond('s', 'perm-r-c1', 'allow')
    await batch
    expect(results.get('c1')?.text).toContain('记为 #1')
  })
})

describe('YOLO 下也要问的问题', () => {
  it('waivable: false 的问题在 YOLO 下照样出卡,且不带 always;普通问题 YOLO 下不出卡', async () => {
    const tool = new ProbeTool('strict', TOUCHES_NOTHING, async (ctx) => {
      await ctx.sys.ask({ kind: 'probe_plain', title: '普通的' })
      await ctx.sys.ask({ kind: 'probe_strict', title: '敏感的', waivable: false, always: { label: '以后不问', remember: () => Promise.resolve() } })
      return '做了'
    })
    const { results, asked, batch } = run([tool], [['c1', 'strict']], { yolo: () => true })
    await until(() => asked.length === 1)
    expect(asked.map((card) => [card.title, card.effects, card.alwaysLabel])).toEqual([['敏感的', ['probe_strict'], null]])
    desk.respond('s', asked[0]?.requestId ?? '', 'allow')
    await batch
    expect(results.get('c1')).toMatchObject({ ok: true, text: '做了' })
  })

  it('waivable: false 的问题即使效果在自动放行表里也要问', async () => {
    const tool = new ProbeTool('strict-read', TOUCHES_NOTHING, async (ctx) => {
      await ctx.sys.ask({ kind: 'fs_read', title: '读一下', waivable: false })
      return '读了'
    })
    const { results, asked, batch } = run([tool], [['c1', 'strict-read']])
    await until(() => asked.length === 1)
    desk.respond('s', asked[0]?.requestId ?? '', 'deny')
    await batch
    expect(results.get('c1')).toMatchObject({ ok: false, decision: 'deny' })
  })
})
