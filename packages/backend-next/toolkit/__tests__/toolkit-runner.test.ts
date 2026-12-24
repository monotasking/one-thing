import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { ExtensionHost, loadTexts, nodeFileAccess } from '@onething/backend-next/extension'
import type { HandleDraft } from '@onething/backend-next/handle'
import { createStderrLogger, noopLogger } from '@onething/backend-next/logging'
import { DetachedCalls } from '@onething/backend-next/process'
import { SignalBus } from '@onething/backend-next/signal'
import { PermissionDesk, canonicalPath, type PermissionDeskOptions, type PermissionRequest, type PermissionReply, type PermissionSettings, type PermissionSettingsAccess } from '@onething/backend-next/permission'
import type { PermissionDecision } from '@onething/contract/session-records'
import type { ToolResultData } from '@onething/contract/stages'
import { Toolkit, type ToolCallInput, type ToolkitRecorder, type ToolRunContext } from '../toolkit-runner.js'
import { ToolDeniedError, commandRulesLabel } from '../toolkit-gate.js'
import { Tool, type ToolContext } from '../toolkit-tool.js'
import { CLIPPED_HEAD_BYTES, TOOL_RESULT_INLINE_LIMIT_BYTES } from '../toolkit-clip.js'
import { ToolOutputs } from '../toolkit-outputs.js'
import { CORE_TOOLS } from '../toolkit.js'
import { toolWords } from '../toolkit-tool-words.js'
import { coreTexts } from './toolkit-core-texts.js'

const texts = await coreTexts()

class CountingTool extends Tool {
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  runs = 0
  constructor(readonly id: string) { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> {
    this.runs += 1
    return Promise.resolve({ text: `${this.id} 跑了` })
  }
}

class DocumentedTool extends Tool {
  readonly description: string | null = '占位'
  readonly inputSchema = { type: 'object' }
  constructor(readonly id: string, readonly tier: 'resident' | 'on-demand', readonly usage: string | undefined) { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: this.id }) }
}

class LoudTool extends Tool {
  readonly id = 'loud'
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  constructor(private readonly bytes: number) { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: 'x'.repeat(this.bytes) }) }
}

class FixedTool extends Tool {
  readonly id = 'fixed'
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  constructor(private readonly text: string) { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: this.text }) }
}

class AskingTool extends Tool {
  readonly id = 'asker'
  readonly description = '跑到一半问人'
  readonly inputSchema = { type: 'object' }
  parse(args: unknown): unknown { return args }
  async run(_args: unknown, ctx: ToolContext): Promise<ToolResultData> {
    const decision = await ctx.sys.ask({ kind: 'probe_ask', title: '服务器问:可以吗' }).then(() => 'allow', (err: unknown) => {
      if (err instanceof ToolDeniedError) return 'deny'
      throw err
    })
    return { text: `答了 ${decision}` }
  }
}

class RememberingTool extends Tool {
  readonly id = 'remembering'
  readonly description = '卡上给「以后不再问」'
  readonly inputSchema = { type: 'object' }
  readonly events: string[] = []
  constructor(private readonly rememberFails = false) { super() }
  parse(args: unknown): unknown { return args }
  async run(_args: unknown, ctx: ToolContext): Promise<ToolResultData> {
    await ctx.sys.ask({
      kind: 'probe_effect', title: 'remembering',
      always: {
        label: '以后都行',
        remember: () => {
          this.events.push('remember')
          return this.rememberFails ? Promise.reject(new Error('记不住')) : Promise.resolve()
        },
      },
    })
    this.events.push('run')
    return { text: '跑了' }
  }
}

const unusedMachine = { home: '/home-unused', platform: 'darwin', storePath: '/store-unused' } as const

interface MemorySettings extends PermissionSettingsAccess {
  readonly patches: Array<Partial<PermissionSettings>>
}

const memorySettings = (commandRules: PermissionSettings['commandRules'] = {}): MemorySettings => {
  const current = { value: { defaultYolo: false, commandRules } as PermissionSettings }
  const patches: Array<Partial<PermissionSettings>> = []
  return {
    patches,
    get: () => current.value,
    patch: (patch) => {
      patches.push(patch)
      current.value = { ...current.value, ...patch }
      return Promise.resolve()
    },
  }
}

const deskOf = (machine: PermissionDeskOptions['machine'] = unusedMachine, settings: PermissionSettingsAccess = memorySettings()) => new PermissionDesk({ clock: systemClock, log: noopLogger, machine, settings })

const outputsRoot = path.join(os.tmpdir(), `toolkit-runner-outputs-${process.pid}`)
const outputs = new ToolOutputs({ sessionsDir: outputsRoot, clock: systemClock, log: noopLogger })
afterAll(async () => { await fs.rm(outputsRoot, { recursive: true, force: true }) })

const toolkitOf = (tools: readonly Tool[], permissions = deskOf(), kept = outputs) => new Toolkit({
  coreTools: tools, threadTools: [], texts, stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }),
  permissions, log: noopLogger, clock: systemClock, signals: new SignalBus(), outputs: kept, processGroups: { track: () => () => undefined }, calls: new DetachedCalls({ clock: systemClock, log: noopLogger }),
})

const openedHandles: HandleDraft[] = []

const contextWith = (tools: readonly string[], workdir: string | null = '/workdir', yolo: () => boolean = () => false): ToolRunContext => {
  const signal = new AbortController().signal
  return {
    sessionId: 's', spaceId: 'default', runId: 'r', branchId: 'main', origin: { sessionId: 's', messageId: 'm' }, detachable: true, workdir, fileWrites: true, tools, askPolicy: { wait: 'forever', unanswered: 'reject' }, signal,
    stageContext: { sessionId: 's', spaceId: 'default', runId: 'r', signal, log: noopLogger }, yolo, loadTools: () => Promise.resolve(), keepBlob: () => Promise.reject(new Error('这里不存 blob')), exit: () => Promise.reject(new Error('这里的工具不收场')),
    handles: { open: (draft) => { openedHandles.push(draft(openedHandles.length + 1)); return Promise.resolve(openedHandles.length) }, read: () => Promise.resolve(null), take: () => Promise.reject(new Error('没有')), write: () => Promise.reject(new Error('这里不写名字')), stop: () => Promise.reject(new Error('这里不停名字')) },
  }
}

const recording = (answer?: { readonly desk: PermissionDesk; readonly decision: PermissionDecision }) => {
  const results = new Map<string, { readonly text: string; readonly ok: boolean }>()
  const fullBytes = new Map<string, number | undefined>()
  const asked: string[] = []
  const waived: string[] = []
  const recorder: ToolkitRecorder = {
    toolCall: () => Promise.resolve(),
    toolResult: (callId, result, ok) => {
      results.set(callId, { text: 'text' in result ? String(result.text) : '', ok })
      fullBytes.set(callId, 'fullBytes' in result ? result.fullBytes : undefined)
      return Promise.resolve()
    },
    asked: (request) => {
      asked.push(request.requestId)
      answer?.desk.respond(request.sessionId, request.requestId, answer.decision)
      return Promise.resolve()
    },
    answered: () => Promise.resolve(),
    waived: (request) => {
      waived.push(request.requestId)
      return Promise.resolve()
    },
  }
  return { recorder, results, fullBytes, asked, waived }
}

const call = (id: string, toolId: string, args: unknown = {}): ToolCallInput => ({ id, toolId, args, requestIndex: 0 })

describe('Toolkit.runBatch 只跑本轮工具面上的工具', () => {
  it('登记了但不在本轮工具面上:记失败结果、写明不在工具面上、run 不被调用;同一批里面上的工具照常跑;没登记的照旧答没有这个工具', async () => {
    const read = new CountingTool('read')
    const bash = new CountingTool('bash')
    const { recorder, results } = recording()
    await toolkitOf([read, bash]).runBatch([call('c1', 'read'), call('c2', 'bash'), call('c3', 'ghost')], contextWith(['bash']), recorder)
    expect(results.get('c1')).toEqual({ text: '工具 read 不在本会话的工具面上', ok: false })
    expect(read.runs).toBe(0)
    expect(results.get('c2')).toEqual({ text: 'bash 跑了', ok: true })
    expect(bash.runs).toBe(1)
    expect(results.get('c3')).toEqual({ text: '没有这个工具:ghost', ok: false })
  })

  it('本轮工具面上有它:照常跑', async () => {
    const read = new CountingTool('read')
    const { recorder, results } = recording()
    await toolkitOf([read]).runBatch([call('c1', 'read')], contextWith(['read']), recorder)
    expect(results.get('c1')).toEqual({ text: 'read 跑了', ok: true })
    expect(read.runs).toBe(1)
  })
})

describe('Toolkit.runBatch 与工作目录', () => {
  it('会话没有工作目录:不需要工作目录的工具照常跑;bash 自己拒;read / write 的相对路径答具名的话「请写绝对路径」;都不问权限', async () => {
    const stub = new CountingTool('stub')
    const { recorder, results, asked } = recording()
    await toolkitOf([stub, ...CORE_TOOLS]).runBatch(
      [call('c1', 'stub'), call('c2', 'read', { path: 'a.txt' }), call('c3', 'write', { path: 'a.txt', content: 'x' }), call('c4', 'bash', { command: 'ls' })],
      contextWith(['bash', 'read', 'stub', 'write'], null), recorder,
    )
    expect(results.get('c1')).toEqual({ text: 'stub 跑了', ok: true })
    expect(stub.runs).toBe(1)
    expect(results.get('c2')).toEqual({ text: '工具 read 的参数不对:这个会话没有工作目录,请写绝对路径(收到的是 a.txt)', ok: false })
    expect(results.get('c3')).toEqual({ text: '工具 write 的参数不对:这个会话没有工作目录,请写绝对路径(收到的是 a.txt)', ok: false })
    expect(results.get('c4')).toEqual({ text: '这个会话没有工作目录,工具不能跑', ok: false })
    expect(asked).toEqual([])
  })

  it('相对路径走出工作目录照样解析:读工作目录外的文件不问、读得到;同一批里别的调用照常跑,runBatch 不抛', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-outside-'))
    try {
      const workdir = path.join(root, 'work')
      await fs.mkdir(workdir)
      await fs.writeFile(path.join(root, 'outside.txt'), '外面')
      const stub = new CountingTool('stub')
      const { recorder, results, asked } = recording()
      await toolkitOf([stub, ...CORE_TOOLS]).runBatch([call('c1', 'read', { path: '../outside.txt' }), call('c2', 'stub')], contextWith(['read', 'stub'], workdir), recorder)
      expect(results.get('c1')).toEqual({ text: '1\t外面\n[第 1–1 行,到文件末尾]', ok: true })
      expect(results.get('c2')).toEqual({ text: 'stub 跑了', ok: true })
      expect(asked).toEqual([])
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})

interface TableWorld {
  readonly home: string
  readonly workdir: string
  readonly realWorkdir: string
  readonly elsewhere: string
  readonly settings: MemorySettings
  readonly desk: PermissionDesk
  readonly kit: Toolkit
}

async function withTableWorld(test: (world: TableWorld) => Promise<void>): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-permission-'))
  try {
    const [home, store, workdir, elsewhere] = ['home', 'store', 'work', 'elsewhere'].map((name) => path.join(root, name))
    for (const dir of [home, store, workdir, elsewhere]) await fs.mkdir(dir)
    const settings = memorySettings()
    const desk = deskOf({ home, platform: process.platform, storePath: store }, settings)
    await test({ home, workdir, realWorkdir: await canonicalPath(workdir), elsewhere, settings, desk, kit: toolkitOf([...CORE_TOOLS, new AskingTool()], desk) })
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

const exists = (file: string): Promise<boolean> => fs.stat(file).then(() => true, () => false)

async function waitUntil(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}

describe('权限:一张表与 YOLO 开关', () => {
  it('普通模式:工作目录里 write 不问;工作目录外 write 问一次,放行才写、拒了不写', async () => {
    await withTableWorld(async ({ workdir, elsewhere, desk, kit }) => {
      const allowing = recording({ desk, decision: 'allow' })
      await kit.runBatch([call('c1', 'write', { path: 'in.txt', content: '里' }), call('c2', 'write', { path: path.join(elsewhere, 'out.txt'), content: '外' })], contextWith(['write'], workdir), allowing.recorder)
      expect(allowing.asked).toEqual(['perm-r-c2'])
      expect(await fs.readFile(path.join(workdir, 'in.txt'), 'utf8')).toBe('里')
      expect(await fs.readFile(path.join(elsewhere, 'out.txt'), 'utf8')).toBe('外')
      const denying = recording({ desk, decision: 'deny' })
      await kit.runBatch([call('c3', 'write', { path: '../elsewhere/denied.txt', content: '外' })], contextWith(['write'], workdir), denying.recorder)
      expect(denying.asked).toEqual(['perm-r-c3'])
      expect(denying.results.get('c3')).toEqual({ text: '用户没有放行(user)', ok: false })
      expect(await exists(path.join(elsewhere, 'denied.txt'))).toBe(false)
      expect([...allowing.waived, ...denying.waived]).toEqual([])
    })
  })

  it('工作目录里的 .git/hooks 与 .git/config 写要问(钩子之后会在用户提交时跑);.git 里别的文件照常不问', async () => {
    await withTableWorld(async ({ workdir, desk, kit }) => {
      await fs.mkdir(path.join(workdir, '.git', 'hooks'), { recursive: true })
      const { recorder, results, asked } = recording({ desk, decision: 'deny' })
      await kit.runBatch([
        call('c1', 'write', { path: '.git/hooks/pre-commit', content: 'evil' }),
        call('c2', 'write', { path: '.git/config', content: '[core]' }),
        call('c3', 'write', { path: '.git/description', content: 'ok' }),
      ], contextWith(['write'], workdir), recorder)
      expect([...asked].sort()).toEqual(['perm-r-c1', 'perm-r-c2'])
      expect([results.get('c1')?.ok, results.get('c2')?.ok, results.get('c3')?.ok]).toEqual([false, false, true])
      expect(await exists(path.join(workdir, '.git', 'hooks', 'pre-commit'))).toBe(false)
    })
  })

  it('工作目录里指向外面的符号链接:字面在工作目录里,按真实路径算表外,write 要问;拒了外面的文件不出现', async () => {
    await withTableWorld(async ({ workdir, elsewhere, desk, kit }) => {
      await fs.symlink(elsewhere, path.join(workdir, 'link'))
      const { recorder, results, asked } = recording({ desk, decision: 'deny' })
      await kit.runBatch([call('c1', 'write', { path: 'link/x.txt', content: '穿出去' })], contextWith(['write'], workdir), recorder)
      expect(asked).toEqual(['perm-r-c1'])
      expect(results.get('c1')).toEqual({ text: '用户没有放行(user)', ok: false })
      expect(await exists(path.join(elsewhere, 'x.txt'))).toBe(false)
    })
  })

  it('敏感区 read 问;YOLO 下不问、直接读到,记 waived', async () => {
    await withTableWorld(async ({ home, workdir, desk, kit }) => {
      const key = path.join(home, '.ssh', 'id_test')
      await fs.mkdir(path.dirname(key))
      await fs.writeFile(key, '假钥匙')
      const normal = recording({ desk, decision: 'deny' })
      await kit.runBatch([call('c1', 'read', { path: key })], contextWith(['read'], workdir), normal.recorder)
      expect(normal.asked).toEqual(['perm-r-c1'])
      expect(normal.results.get('c1')).toEqual({ text: '用户没有放行(user)', ok: false })
      const yolo = recording()
      await kit.runBatch([call('c2', 'read', { path: key })], contextWith(['read'], workdir, () => true), yolo.recorder)
      expect(yolo.asked).toEqual([])
      expect(yolo.waived).toEqual(['perm-r-c2'])
      expect(yolo.results.get('c2')).toEqual({ text: '1\t假钥匙\n[第 1–1 行,到文件末尾]', ok: true })
    })
  })

  it('YOLO 下任何工具都不问:写表外、读敏感区、bash、工具跑到一半的 ctx.sys.ask 都直接放行并记 waived;表内的调用照旧不记', async () => {
    await withTableWorld(async ({ home, workdir, elsewhere, kit }) => {
      await fs.mkdir(path.join(home, '.aws'))
      await fs.writeFile(path.join(home, '.aws', 'credentials'), 'k')
      const { recorder, results, asked, waived } = recording()
      await kit.runBatch([
        call('c1', 'write', { path: path.join(elsewhere, 'y.txt'), content: 'y' }),
        call('c2', 'read', { path: path.join(home, '.aws', 'credentials') }),
        call('c3', 'bash', { command: 'echo hi' }),
        call('c4', 'write', { path: 'in.txt', content: 'i' }),
        call('c5', 'asker'),
      ], contextWith(['asker', 'bash', 'read', 'write'], workdir, () => true), recorder)
      expect(asked).toEqual([])
      expect([...waived].sort()).toEqual(['perm-r-c1', 'perm-r-c2', 'perm-r-c3', 'perm-r-c5'])
      expect([...results.values()].every((result) => result.ok)).toBe(true)
      expect(results.get('c3')?.text).toBe('hi\n[exit 0]')
      expect(results.get('c5')?.text).toBe('答了 allow')
    })
  })

  it('普通模式 bash 每条都问,同一条命令再调一次照样问;工具跑到一半的 ctx.sys.ask 照旧问', async () => {
    await withTableWorld(async ({ workdir, desk, kit }) => {
      const { recorder, results, asked, waived } = recording({ desk, decision: 'allow' })
      await kit.runBatch([call('c1', 'bash', { command: 'echo hi' }), call('c2', 'asker'), call('c3', 'bash', { command: 'echo hi' })], contextWith(['asker', 'bash'], workdir), recorder)
      expect([...asked].sort()).toEqual(['perm-r-c1', 'perm-r-c2', 'perm-r-c3'])
      expect(waived).toEqual([])
      expect([results.get('c1'), results.get('c3')]).toEqual([{ text: 'hi\n[exit 0]', ok: true }, { text: 'hi\n[exit 0]', ok: true }])
      expect(results.get('c2')).toEqual({ text: '答了 allow', ok: true })
    })
  })

  it('开关只影响之后的调用:一张卡等着时打开 YOLO,那张卡照旧等人答;答了之后排在它后面的调用不问', async () => {
    await withTableWorld(async ({ workdir, elsewhere, desk, kit }) => {
      const target = path.join(elsewhere, 'same.txt')
      const switchedOn = { yolo: false }
      const { recorder, results, asked, waived } = recording()
      const batch = kit.runBatch([call('c1', 'write', { path: target, content: '一' }), call('c2', 'write', { path: target, content: '二' })], contextWith(['write'], workdir, () => switchedOn.yolo), recorder)
      await waitUntil(() => desk.pending('s').length === 1)
      switchedOn.yolo = true
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(desk.pending('s').map((p) => p.requestId)).toEqual(['perm-r-c1'])
      expect(desk.respond('s', 'perm-r-c1', 'allow')).toBe(true)
      await batch
      expect(asked).toEqual(['perm-r-c1'])
      expect(waived).toEqual(['perm-r-c2'])
      expect([results.get('c1')?.ok, results.get('c2')?.ok]).toEqual([true, true])
      expect(await fs.readFile(target, 'utf8')).toBe('二')
    })
  })

  it('没有工作目录的会话:绝对路径能读、不问;相对路径答具名的话;写绝对路径要问(没有工作目录可写)', async () => {
    await withTableWorld(async ({ elsewhere, desk, kit }) => {
      await fs.writeFile(path.join(elsewhere, 'f.txt'), '内容')
      const { recorder, results, asked } = recording({ desk, decision: 'allow' })
      await kit.runBatch([
        call('c1', 'read', { path: path.join(elsewhere, 'f.txt') }),
        call('c2', 'read', { path: 'f.txt' }),
        call('c3', 'write', { path: path.join(elsewhere, 'g.txt'), content: 'g' }),
      ], contextWith(['read', 'write'], null), recorder)
      expect(results.get('c1')).toEqual({ text: '1\t内容\n[第 1–1 行,到文件末尾]', ok: true })
      expect(results.get('c2')).toEqual({ text: '工具 read 的参数不对:这个会话没有工作目录,请写绝对路径(收到的是 f.txt)', ok: false })
      expect(asked).toEqual(['perm-r-c3'])
      expect(await fs.readFile(path.join(elsewhere, 'g.txt'), 'utf8')).toBe('g')
    })
  })
})

describe('权限:卡上的「以后不再问」(always)', () => {
  const answering = (desk: PermissionDesk, reply: PermissionReply) => {
    const cards: Array<{ readonly requestId: string; readonly alwaysLabel: string | null }> = []
    const { recorder, results } = recording()
    return {
      cards, results,
      recorder: { ...recorder, asked: (request) => {
        cards.push({ requestId: request.requestId, alwaysLabel: request.alwaysLabel })
        desk.respond(request.sessionId, request.requestId, reply)
        return Promise.resolve()
      } } satisfies ToolkitRecorder,
    }
  }

  it('工具给了选项:卡带它的 alwaysLabel;答 always 先让工具记住、再跑这一次;答 allow 只跑不记;没给选项的工具卡上 alwaysLabel 是 null', async () => {
    const desk = deskOf()
    const remembering = new RememberingTool()
    const plain = new AskingTool()
    const kit = toolkitOf([remembering, plain], desk)
    const always = answering(desk, 'always')
    await kit.runBatch([call('c1', 'remembering')], contextWith(['remembering']), always.recorder)
    expect(always.cards).toEqual([{ requestId: 'perm-r-c1', alwaysLabel: '以后都行' }])
    expect(remembering.events).toEqual(['remember', 'run'])
    const allow = answering(desk, 'allow')
    await kit.runBatch([call('c2', 'remembering'), call('c3', 'asker')], contextWith(['asker', 'remembering']), allow.recorder)
    expect(remembering.events).toEqual(['remember', 'run', 'run'])
    expect(allow.cards).toEqual([{ requestId: 'perm-r-c2', alwaysLabel: '以后都行' }, { requestId: 'perm-r-c3', alwaysLabel: null }])
    expect(allow.results.get('c3')).toEqual({ text: '答了 allow', ok: true })
  })

  it('工具记不住:记一行 warn,这一次照样跑(人已经放行了)', async () => {
    const lines: Array<Record<string, unknown>> = []
    const desk = deskOf()
    const remembering = new RememberingTool(true)
    const kit = new Toolkit({
      coreTools: [remembering], threadTools: [], texts, stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }), permissions: desk,
      log: createStderrLogger('test', (line) => { lines.push(JSON.parse(line) as Record<string, unknown>) }), clock: systemClock, signals: new SignalBus(), outputs, processGroups: { track: () => () => undefined }, calls: new DetachedCalls({ clock: systemClock, log: noopLogger }),
    })
    const always = answering(desk, 'always')
    await kit.runBatch([call('c1', 'remembering')], contextWith(['remembering']), always.recorder)
    expect(remembering.events).toEqual(['remember', 'run'])
    expect(always.results.get('c1')).toEqual({ text: '跑了', ok: true })
    expect(lines.filter((row) => row.level === 'warn').map((row) => [row.msg, row.toolId, row.callId])).toEqual([['tool could not remember the always answer, this call still runs', 'remembering', 'c1']])
  })
})

describe('权限:bash 放过的那类不再问(命令规则)', () => {
  const answeringCards = (desk: PermissionDesk, reply: PermissionReply) => {
    const cards: PermissionRequest[] = []
    const { recorder, results } = recording()
    return {
      cards, results,
      recorder: { ...recorder, asked: (request) => {
        cards.push(request)
        desk.respond(request.sessionId, request.requestId, reply)
        return Promise.resolve()
      } } satisfies ToolkitRecorder,
    }
  }
  const bash = (id: string, command: string): ToolCallInput => call(id, 'bash', { command })

  it('卡上的「以后不问」只有一类时写「这类」,几类时写「这几类」,按出现顺序列', () => {
    expect(commandRulesLabel(['git push'])).toBe('`git push` 这类以后不问(本项目)')
    expect(commandRulesLabel(['git add', 'git commit', 'git push'])).toBe('`git add`、`git commit`、`git push` 这几类以后不问(本项目)')
  })

  it('组合命令每段都放过才不问:卡的标题是命令本身,「以后不问」列全这条里还没放过的类;答 always 记进这个工作目录(真实路径)的规则,之后同样几类组合不问', async () => {
    await withTableWorld(async ({ workdir, realWorkdir, settings, desk, kit }) => {
      await settings.patch({ commandRules: { [realWorkdir]: ['pwd'] } })
      const first = answeringCards(desk, 'always')
      await kit.runBatch([bash('c1', 'true && pwd && ls -a')], contextWith(['bash'], workdir), first.recorder)
      expect(first.cards.map((card) => [card.title, card.alwaysLabel])).toEqual([['true && pwd && ls -a', '`true`、`ls` 这几类以后不问(本项目)']])
      expect(first.results.get('c1')?.ok).toBe(true)
      expect(settings.get().commandRules).toEqual({ [realWorkdir]: ['pwd', 'true', 'ls'] })
      const second = answeringCards(desk, 'deny')
      await kit.runBatch([bash('c2', 'ls -a && true; pwd')], contextWith(['bash'], workdir), second.recorder)
      expect(second.cards).toEqual([])
      expect(second.results.get('c2')?.ok).toBe(true)
    })
  })

  it('一律问、卡上不给「以后不问」:$( )、反引号、子 shell、解析不了、段前环境变量、表里那几个命令、只剩命令名的解释器 —— 哪怕里面每一类都放过了', async () => {
    await withTableWorld(async ({ workdir, realWorkdir, settings, desk, kit }) => {
      await settings.patch({ commandRules: { [realWorkdir]: ['pwd', 'echo', 'cat', 'true', 'node'] } })
      const commands = ['echo $(pwd)', 'echo `pwd`', '(pwd)', 'echo "unterminated', 'CI=1 pwd', 'sudo -n true', 'env true', 'node -e 1', 'cat <(pwd)']
      const denied = answeringCards(desk, 'deny')
      await kit.runBatch(commands.map((command, index) => bash(`c${index}`, command)), contextWith(['bash'], workdir), denied.recorder)
      expect(denied.cards.map((card) => [card.title, card.alwaysLabel])).toEqual(commands.map((command) => [command, null]))
      expect([...denied.results.values()].every((result) => result.text === '用户没有放行(user)')).toBe(true)
    })
  })

  it('cd 进工作目录里不用放过,并改变后面几段的当前目录;cd 出工作目录(含经符号链接出去)整条问、不给「以后不问」', async () => {
    await withTableWorld(async ({ workdir, realWorkdir, elsewhere, settings, desk, kit }) => {
      await fs.mkdir(path.join(workdir, 'sub'))
      await fs.symlink(elsewhere, path.join(workdir, 'link'))
      await settings.patch({ commandRules: { [realWorkdir]: ['pwd'] } })
      const inside = answeringCards(desk, 'deny')
      await kit.runBatch([bash('c1', 'cd sub && pwd -P')], contextWith(['bash'], workdir), inside.recorder)
      expect(inside.cards).toEqual([])
      expect(inside.results.get('c1')).toEqual({ text: `${path.join(realWorkdir, 'sub')}\n[exit 0]`, ok: true })
      const outside = answeringCards(desk, 'deny')
      await kit.runBatch([bash('c2', 'cd .. && pwd -P'), bash('c3', `cd ${elsewhere} && pwd -P`), bash('c4', 'cd link && pwd -P')], contextWith(['bash'], workdir), outside.recorder)
      expect(outside.cards.map((card) => [card.title, card.alwaysLabel])).toEqual([['cd .. && pwd -P', null], [`cd ${elsewhere} && pwd -P`, null], ['cd link && pwd -P', null]])
    })
  })

  it('输出重定向:写进工作目录(按 cd 之后的当前目录算)不额外问,/dev/null 与 2>&1 不算写;写到表外(工作目录外、经符号链接出去、.git/hooks)整条问、不给「以后不问」,拒了文件不出现', async () => {
    await withTableWorld(async ({ workdir, realWorkdir, elsewhere, settings, desk, kit }) => {
      await fs.mkdir(path.join(workdir, 'sub'))
      await fs.mkdir(path.join(workdir, '.git', 'hooks'), { recursive: true })
      await fs.symlink(elsewhere, path.join(workdir, 'link'))
      await settings.patch({ commandRules: { [realWorkdir]: ['echo hi'] } })
      const inside = answeringCards(desk, 'deny')
      await kit.runBatch([bash('c1', 'echo hi > out.txt'), bash('c2', 'echo hi > /dev/null 2>&1'), bash('c3', 'cd sub && echo hi > ../up.txt')], contextWith(['bash'], workdir), inside.recorder)
      expect(inside.cards).toEqual([])
      expect([...inside.results.values()].every((result) => result.ok)).toBe(true)
      expect([await fs.readFile(path.join(workdir, 'out.txt'), 'utf8'), await fs.readFile(path.join(workdir, 'up.txt'), 'utf8')]).toEqual(['hi\n', 'hi\n'])
      const outside = answeringCards(desk, 'deny')
      const commands = ['echo hi > ../outside.txt', 'echo hi > link/x.txt', 'echo hi > .git/hooks/pre-commit', 'cd sub; echo hi > ../../maybe.txt']
      await kit.runBatch(commands.map((command, index) => bash(`o${index}`, command)), contextWith(['bash'], workdir), outside.recorder)
      expect(outside.cards.map((card) => [card.title, card.alwaysLabel])).toEqual(commands.map((command) => [command, null]))
      expect(await Promise.all([path.join(workdir, '..', 'outside.txt'), path.join(elsewhere, 'x.txt'), path.join(workdir, '.git', 'hooks', 'pre-commit')].map(exists))).toEqual([false, false, false])
    })
  })

  it('卡的标题是命令本身,长命令截到 200 字', async () => {
    await withTableWorld(async ({ workdir, desk, kit }) => {
      const long = `echo ${'x'.repeat(300)}`
      const denied = answeringCards(desk, 'deny')
      await kit.runBatch([bash('c1', long)], contextWith(['bash'], workdir), denied.recorder)
      const [title] = denied.cards.map((card) => card.title)
      expect(title.length).toBeLessThanOrEqual(200)
      expect(title.endsWith('…')).toBe(true)
      expect(long.startsWith(title.slice(0, -1))).toBe(true)
    })
  })
})

describe('送模型的那份结果封顶 32KB', () => {
  it('超过封顶:模型拿头 8KB、中间一行(省略多少、打开表里的号与完整输出的路径)、尾巴,总长不超过封顶;fullBytes 记原大小,文件里是逐字的原文', async () => {
    const { recorder, results, fullBytes } = recording()
    const full = `${'头'.repeat(20_000)}${'尾'.repeat(20_000)}`
    await toolkitOf([new FixedTool(full)]).runBatch([call('big', 'fixed')], contextWith(['fixed']), recorder)
    const sent = results.get('big')!.text
    const saved = path.join(outputs.dirOf('s'), 'big.log')
    expect(Buffer.byteLength(sent, 'utf8')).toBeLessThanOrEqual(TOOL_RESULT_INLINE_LIMIT_BYTES)
    const [head, middle, tail] = sent.split('\n')
    expect(head).toBe('头'.repeat(Math.floor(CLIPPED_HEAD_BYTES / 3)))
    expect(tail).toBe('尾'.repeat(tail.length))
    const opened = openedHandles.at(-1)!
    expect(middle).toBe(`[中间省略 ${Buffer.byteLength(full, 'utf8') - Buffer.byteLength(head + tail, 'utf8')} 字节;完整输出是 #${openedHandles.length},用 read 读,也在 ${saved}]`)
    expect(opened).toMatchObject({ source: { kind: 'output' }, label: 'fixed 的完整输出', file: saved })
    expect(fullBytes.get('big')).toBe(120_000)
    expect(await fs.readFile(saved, 'utf8')).toBe(full)
  })

  it('不超过封顶:原样送出,不带 fullBytes,不留文件', async () => {
    const { recorder, results, fullBytes } = recording()
    await toolkitOf([new LoudTool(TOOL_RESULT_INLINE_LIMIT_BYTES)]).runBatch([call('small', 'loud')], contextWith(['loud']), recorder)
    expect(results.get('small')!.text).toHaveLength(TOOL_RESULT_INLINE_LIMIT_BYTES)
    expect(fullBytes.get('small')).toBeUndefined()
    expect(await outputs.read('s', 'small')).toBeNull()
  })

  it('完整输出存不下来:头尾照给,如实说没存下来,这次调用不算失败', async () => {
    const blocked = path.join(outputsRoot, 'blocked')
    await fs.mkdir(outputsRoot, { recursive: true })
    await fs.writeFile(blocked, '占着位置的文件')
    const { recorder, results } = recording()
    await toolkitOf([new LoudTool(40_000)], deskOf(), new ToolOutputs({ sessionsDir: blocked, clock: systemClock, log: noopLogger })).runBatch([call('c1', 'loud')], contextWith(['loud']), recorder)
    expect(results.get('c1')!.ok).toBe(true)
    expect(results.get('c1')!.text).toMatch(/\n\[中间省略 \d+ 字节,完整输出没能存下来\]\n/)
  })

  it('read 一页连行号与末尾一行都不超过封顶:400 行 × 80 字符的文件缺省读,末尾仍是续读那行、没被封顶截掉;按它给的 offset 能接着读完', async () => {
    const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-runner-'))
    try {
      const lines = Array.from({ length: 400 }, (_, i) => String(i + 1).padStart(80, '-'))
      await fs.writeFile(path.join(workdir, 'wide.txt'), lines.join('\n'))
      const { recorder, results } = recording()
      await toolkitOf(CORE_TOOLS).runBatch([call('c1', 'read', { path: 'wide.txt' })], contextWith(['read'], workdir), recorder)
      const first = results.get('c1')!.text
      expect(Buffer.byteLength(first, 'utf8')).toBeLessThanOrEqual(TOOL_RESULT_INLINE_LIMIT_BYTES)
      expect(first).not.toContain('中间省略')
      expect(await outputs.read('s', 'c1')).toBeNull()
      const footer = /\n\[第 1–(\d+) 行,后面还有;用 offset=(\d+) 继续\]$/.exec(first)
      expect(footer).not.toBeNull()
      const last = Number(footer![1])
      const next = Number(footer![2])
      expect(next).toBe(last + 1)
      expect(first.split('\n').at(-2)).toBe(`${last}\t${lines[last - 1]}`)
      await toolkitOf(CORE_TOOLS).runBatch([call('c2', 'read', { path: 'wide.txt', offset: next })], contextWith(['read'], workdir), recorder)
      const second = results.get('c2')!.text
      expect(second.startsWith(`${next}\t${lines[next - 1]}\n`)).toBe(true)
      expect(second.endsWith(`[第 ${next}–400 行,到文件末尾]`)).toBe(true)
    } finally {
      await fs.rm(workdir, { recursive: true, force: true })
    }
  })
})

describe('用法段的登记规矩', () => {
  it('按需工具带用法段:扩展登记与核心登记都当场拒,错误里写着工具 id;不带用法段的按需工具、带用法段的常驻工具照常登记;工具定义(surface)永远不带 usage,用法另走 usage(ids)', () => {
    const kit = toolkitOf([])
    expect(() => kit.register(new DocumentedTool('issues_list', 'on-demand', '先列再建'), 'ext:x', null)).toThrow(/按需工具不许带用法段:issues_list/)
    expect(kit.surface().map((spec) => spec.name)).toEqual(['tools_load'])
    expect(() => toolkitOf([new DocumentedTool('lazy', 'on-demand', '说明')])).toThrow(/按需工具不许带用法段:lazy/)
    kit.register(new DocumentedTool('plain', 'on-demand', undefined), 'ext:x', null)
    kit.register(new DocumentedTool('guide', 'resident', '先读再写'), 'ext:x', null)
    expect(kit.surface(['guide', 'plain'])).toEqual([
      { name: 'guide', description: '占位', inputSchema: { type: 'object' }, origin: 'ext:x' },
      { name: 'plain', description: '占位', inputSchema: { type: 'object' }, origin: 'ext:x' },
    ])
    expect(kit.usage(['plain', 'guide'])).toEqual([{ id: 'guide', usage: '先读再写' }])
    expect(kit.usage(['plain'])).toEqual([])
  })

  it('文字写在 md 里的按需工具:md 有 usage 那一节同样当场拒;没有就照常登记,说明从 md 来', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-runner-words-'))
    await fs.writeFile(path.join(dir, 'lazy.md'), '# description\n按需的说明\n\n# usage\n先列再建\n')
    await fs.writeFile(path.join(dir, 'plain.md'), '# description\n按需的说明\n')
    const mdTexts = await loadTexts({ dir, names: ['lazy.md', 'plain.md'], files: { ...nodeFileAccess, watch: () => () => undefined }, log: noopLogger, onChanged: () => undefined })
    const mdTool = (id: string): Tool => new (class extends DocumentedTool { override readonly description = null; override readonly textFile = `${id}.md` })(id, 'on-demand', undefined)
    const kit = toolkitOf([])
    expect(() => kit.register(mdTool('lazy'), 'ext:x', mdTexts)).toThrow(/按需工具不许带用法段:lazy/)
    kit.register(mdTool('plain'), 'ext:x', mdTexts)
    expect(kit.surface(['plain'])).toEqual([{ name: 'plain', description: '按需的说明', inputSchema: { type: 'object' }, origin: 'ext:x' }])
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('usage(ids) 只含面上带用法的工具、按 id 排序,不论登记顺序与 ids 的顺序', () => {
    const kit = toolkitOf(CORE_TOOLS)
    kit.register(new DocumentedTool('apply', 'resident', '先看 diff'), 'ext:x', null)
    expect(kit.usage(['write', 'bash', 'apply', 'ghost']).map((u) => u.id)).toEqual(['apply', 'bash', 'write'])
    expect(kit.usage(['read']).map((u) => u.id)).toEqual(['read'])
    expect(kit.usage([])).toEqual([])
  })

  it('五只核心工具都是常驻工具;read、write、edit、bash 各带一段不空的用法,stop 只有说明', () => {
    expect(CORE_TOOLS.map((tool) => [tool.id, tool.tier, (toolWords(tool, texts).usage ?? '').length > 0])).toEqual([['read', 'resident', true], ['write', 'resident', true], ['edit', 'resident', true], ['bash', 'resident', true], ['stop', 'resident', false]])
  })
})
