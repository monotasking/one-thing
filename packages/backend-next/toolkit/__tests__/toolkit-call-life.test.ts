import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { ExtensionHost } from '@onething/backend-next/extension'
import type { HandleDraft } from '@onething/backend-next/handle'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk } from '@onething/backend-next/permission'
import { CALLS_PER_SESSION_LIMIT, DetachedCalls, type CallEnding } from '@onething/backend-next/process'
import { SignalBus } from '@onething/backend-next/signal'
import type { PermissionDecision } from '@onething/contract/session-records'
import type { ToolResultData } from '@onething/contract/stages'
import { ShellCommands } from '../toolkit-shell-commands.js'
import { Toolkit, type ToolkitRecorder, type ToolRunContext } from '../toolkit-runner.js'
import { TOOL_WAIT_DEFAULT_SECONDS, Tool, type ToolContext } from '../toolkit-tool.js'
import { ToolDeniedError } from '../toolkit-gate.js'
import { ToolOutputs } from '../toolkit-outputs.js'
import { coreTexts } from './toolkit-core-texts.js'

const texts = await coreTexts()

class SlowTool extends Tool {
  readonly id = 'slow'
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  ctx: ToolContext | null = null
  finish: (text: string) => void = () => {}
  constructor(private readonly waitFor = TOOL_WAIT_DEFAULT_SECONDS, private readonly queued = false) { super() }
  parse(args: unknown): unknown { return args }
  override waitSeconds(): number { return this.waitFor }
  run(_args: unknown, ctx: ToolContext): Promise<ToolResultData> {
    this.ctx = ctx
    if (this.queued) ctx.markQueued()
    return new Promise((resolve) => {
      this.finish = (text) => { resolve({ text }) }
      ctx.signal.addEventListener('abort', () => { resolve({ text: '被停了' }) }, { once: true })
    })
  }
}

let root: string
let clock: ManualClock
let calls: DetachedCalls
let opened: HandleDraft[]
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-call-life-'))
  clock = createManualClock(1_000_000)
  calls = new DetachedCalls({ clock, log: noopLogger })
  opened = []
})
afterEach(async () => {
  await calls.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

function toolkitOf(tool: Tool): Toolkit {
  return new Toolkit({
    coreTools: [tool], threadTools: [], texts, stages: new ExtensionHost({ clock, log: noopLogger, capabilities: [] }),
    permissions: new PermissionDesk({ clock, log: noopLogger, machine: { home: '/home-unused', platform: 'darwin', storePath: '/store-unused' }, settings: { get: () => ({ defaultYolo: false, commandRules: {} }), patch: () => Promise.resolve() } }),
    log: noopLogger, clock, signals: new SignalBus(), outputs: new ToolOutputs({ sessionsDir: path.join(root, 'sessions'), clock, log: noopLogger }), processGroups: { track: () => () => undefined }, commands: new ShellCommands({ dir: '/nowhere', log: noopLogger }), calls,
  })
}

function contextOf(signal: AbortSignal, detachable = true): ToolRunContext {
  return {
    sessionId: 's', spaceId: 'default', runId: 'r', branchId: 'main', origin: { sessionId: 'wechat', messageId: 'w1' }, detachable, workdir: root, tools: ['slow'],
    fileWrites: true, fileReads: true, askPolicy: { wait: 'forever', unanswered: 'reject' }, signal, stageContext: { sessionId: 's', spaceId: 'default', runId: 'r', providerId: 'p', signal, log: noopLogger }, yolo: () => true,
    keepBlob: () => Promise.reject(new Error('这里不存 blob')), exit: () => Promise.resolve(),
    handles: { open: (draft) => { opened.push(draft(opened.length + 1)); return Promise.resolve(opened.length) }, read: () => Promise.resolve(null), take: () => Promise.reject(new Error('没有')), write: () => Promise.reject(new Error('这里不写名字')), stop: () => Promise.reject(new Error('这里不停名字')) },
  }
}

function recording(): { readonly recorder: ToolkitRecorder; readonly results: Map<string, { readonly text: string; readonly ok: boolean }> } {
  const results = new Map<string, { readonly text: string; readonly ok: boolean }>()
  const recorder: ToolkitRecorder = {
    toolCall: () => Promise.resolve(),
    toolResult: (callId, result, ok) => { results.set(callId, { text: 'text' in result ? String(result.text) : '', ok }); return Promise.resolve() },
    asked: () => Promise.resolve(), answered: () => Promise.resolve(), waived: () => Promise.resolve(),
  }
  return { recorder, results }
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 2))
  expect(condition()).toBe(true)
}

const settledWithin = (promise: Promise<unknown>, ms: number): Promise<boolean> => Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))])

const endedOf = (number: number): Promise<unknown> => waitFor(() => calls.find('s', number)?.state === 'ended').then(() => calls.find('s', number)?.end ?? null)

describe('工具调用有自己的寿命(task-model §2.5)', () => {
  it('一条要跑 200 秒的调用:120 秒时转到后台,在那之前的输出一行不丢;号的来源是 call;结束后输出文件是全部的行,登记表记收场', async () => {
    const tool = new SlowTool()
    const { recorder, results } = recording()
    const batch = toolkitOf(tool).runBatch([{ id: 'c1', toolId: 'slow', args: {}, requestIndex: 0 }], contextOf(new AbortController().signal), recorder)
    await waitFor(() => tool.ctx !== null)
    for (let line = 1; line <= 12; line++) {
      tool.ctx?.output(`line ${line}\r\n`)
      clock.advance(10_000)
    }
    await batch
    const detached = results.get('c1')
    expect(detached?.ok).toBe(true)
    expect(detached?.text).toBe(`还在跑,已 120 秒,记为 #1。结束时会告诉你;输出用 read #1 读。目前的输出:\n${Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n')}`)
    expect(opened).toMatchObject([{ source: { kind: 'call', ref: 's#1' }, label: 'slow {}' }])
    expect(calls.find('s', 1)).toMatchObject({ state: 'running', toolId: 'slow', branchId: 'main' })
    for (let line = 13; line <= 20; line++) tool.ctx?.output(`line ${line}\r\n`)
    tool.finish('跑完了')
    expect(await endedOf(1)).toEqual({ outcome: 'completed', code: null, summary: '跑完了' })
    expect(await fs.readFile(opened[0].file ?? '', 'utf8')).toBe(`${Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')}\n`)
  })

  it('转到后台之前按停止连它一起停;转到后台之后按停止不动它,只有它自己的停止停得了', async () => {
    const early = new SlowTool()
    const controller = new AbortController()
    const { recorder, results } = recording()
    const batch = toolkitOf(early).runBatch([{ id: 'c1', toolId: 'slow', args: {}, requestIndex: 0 }], contextOf(controller.signal), recorder)
    await waitFor(() => early.ctx !== null)
    controller.abort()
    await batch
    expect(results.get('c1')?.text).toBe('被停了')
    const late = new SlowTool(0)
    const lateController = new AbortController()
    await toolkitOf(late).runBatch([{ id: 'c2', toolId: 'slow', args: {}, requestIndex: 0 }], contextOf(lateController.signal), recorder)
    lateController.abort()
    expect(late.ctx?.signal.aborted).toBe(false)
    expect(await calls.stop('s', 1)).toMatchObject({ stopped: true, call: { end: { outcome: 'stopped' } } })
    expect(late.ctx?.signal.aborted).toBe(true)
  })

  it('一次性的对话(没有会话可叫醒)一直等,不转后台', async () => {
    const tool = new SlowTool()
    const { recorder, results } = recording()
    const batch = toolkitOf(tool).runBatch([{ id: 'c1', toolId: 'slow', args: {}, requestIndex: 0 }], contextOf(new AbortController().signal, false), recorder)
    await waitFor(() => tool.ctx !== null)
    clock.advance(3_600_000)
    expect(await settledWithin(batch, 50)).toBe(false)
    tool.finish('等到了')
    await batch
    expect(results.get('c1')?.text).toBe('等到了')
    expect(calls.list()).toEqual([])
  })

  it('转到后台之后再问人一律答拒', async () => {
    const tool = new SlowTool(0)
    const { recorder } = recording()
    await toolkitOf(tool).runBatch([{ id: 'c1', toolId: 'slow', args: {}, requestIndex: 0 }], contextOf(new AbortController().signal), recorder)
    await expect(tool.ctx?.sys.ask({ kind: 'probe', title: '可以吗' })).rejects.toBeInstanceOf(ToolDeniedError)
  })

  it('排着队还没开始的写「在排队」、登记表里是 queued;轮到了改成在跑', async () => {
    const tool = new SlowTool(0, true)
    const { recorder, results } = recording()
    await toolkitOf(tool).runBatch([{ id: 'c1', toolId: 'slow', args: {}, requestIndex: 0 }], contextOf(new AbortController().signal), recorder)
    expect(results.get('c1')?.text).toBe('在排队,前面同一台服务器的调用还没完,已 0 秒,记为 #1。结束时会告诉你;结果用 read #1 读。')
    expect(calls.find('s', 1)?.state).toBe('queued')
    tool.ctx?.markStarted()
    expect(calls.find('s', 1)?.state).toBe('running')
  })

  it(`一个会话已有 ${CALLS_PER_SESSION_LIMIT} 个在后台跑:再起的调用当场拒`, async () => {
    for (let number = 1; number <= CALLS_PER_SESSION_LIMIT; number++) {
      const ended = { resolve: (_ending: CallEnding) => {} }
      const ending = new Promise<CallEnding>((resolve) => { ended.resolve = resolve })
      calls.add({ sessionId: 's', number, label: 'x', toolId: 'slow', branchId: 'main', outputFile: '/x', startedAt: 0, queued: false, ending, stop: () => { ended.resolve({ ok: true, code: null, summary: '' }) }, remove: () => Promise.resolve() })
    }
    const tool = new SlowTool()
    const { recorder, results } = recording()
    await toolkitOf(tool).runBatch([{ id: 'c1', toolId: 'slow', args: {}, requestIndex: 0 }], contextOf(new AbortController().signal), recorder)
    expect(results.get('c1')).toEqual({ ok: false, text: `本会话已有 ${CALLS_PER_SESSION_LIMIT} 个调用在后台跑,先等它们结束或用 stop 停掉几个再起新的` })
    expect(tool.ctx).toBeNull()
  })
})
