import { describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { ExtensionHost } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { DetachedCalls } from '@onething/backend-next/process'
import { PermissionDesk } from '@onething/backend-next/permission'
import { SignalBus } from '@onething/backend-next/signal'
import type { ToolResultData } from '@onething/contract/stages'
import { Toolkit } from '../toolkit-runner.js'
import { resolveSelection, type ToolSet } from '../toolkit-set.js'
import { Tool, ToolArgsError, type ToolContext } from '../toolkit-tool.js'
import { LoadTool } from '../tools/toolkit-tool-load.js'
import * as toolkitEntry from '../toolkit.js'
import { CORE_TOOLS, THREAD_TOOLS, ToolOutputs } from '../toolkit.js'
import { toolResultText } from '../toolkit-tool-words.js'
import { coreTexts } from './toolkit-core-texts.js'

const texts = await coreTexts()
const outputs = new ToolOutputs({ sessionsDir: '/sessions-unused', clock: systemClock, log: noopLogger })

class StubTool extends Tool {
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  constructor(readonly id: string, readonly tier: 'resident' | 'on-demand' = 'resident') { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: this.id }) }
}

const toolkit = () => new Toolkit({
  coreTools: CORE_TOOLS, threadTools: THREAD_TOOLS, texts, stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }),
  permissions: new PermissionDesk({ clock: systemClock, log: noopLogger, machine: { home: '/home-unused', platform: 'darwin', storePath: '/store-unused' }, settings: { get: () => ({ defaultYolo: false, commandRules: {} }), patch: () => Promise.reject(new Error('这里不记命令规则')) } }), log: noopLogger, clock: systemClock,
  signals: new SignalBus(), outputs, processGroups: { track: () => () => undefined }, calls: new DetachedCalls({ clock: systemClock, log: noopLogger }),
})
const setsOf = (...sets: ToolSet[]) => new Map(sets.map((set) => [set.id, set]))
const tools = new Set(['bash', 'read', 'write', 'web'])

describe('工具集合', () => {
  it('集合含集合:展开去重;有环(A 含 B、B 含 A)不炸、走过的不再走;结果按 id 排序', () => {
    const nested = setsOf({ id: 'outer', members: ['write', 'inner'] }, { id: 'inner', members: ['write', 'bash'] })
    expect(resolveSelection(['outer', 'write', 'inner'], tools, nested)).toEqual({ tools: ['bash', 'write'], unknown: [] })
    const cyclic = setsOf({ id: 'A', members: ['write', 'read', 'B'] }, { id: 'B', members: ['read', 'bash', 'A'] })
    expect(resolveSelection(['A'], tools, cyclic)).toEqual({ tools: ['bash', 'read', 'write'], unknown: [] })
    expect(resolveSelection(['B', 'A', 'B'], tools, cyclic)).toEqual({ tools: ['bash', 'read', 'write'], unknown: [] })
    expect(resolveSelection(['write', 'web', 'bash'], tools, new Map())).toEqual({ tools: ['bash', 'web', 'write'], unknown: [] })
  })

  it('挑了登记表里没有的名字(直接挑的或集合里写的):进 unknown、不进 tools,不抛', () => {
    const sets = setsOf({ id: 'half', members: ['read', 'gone', 'missing-set'] })
    const resolved = resolveSelection(['ghost', 'half', 'ghost'], tools, sets)
    expect(resolved).toEqual({ tools: ['read'], unknown: ['ghost', 'gone', 'missing-set'] })
    expect(resolved.tools).not.toContain('ghost')
  })

  it('集合与工具共用一个名字空间:集合与工具同名拒、集合与集合同名拒、工具与集合同名拒,错误里写着那个名字;注销后名字空出来', () => {
    const kit = toolkit()
    expect(() => kit.registerSet({ id: 'bash', members: [] }, 'ext:x')).toThrow(/工具集合 id 与已登记的工具重名:bash/)
    expect(() => kit.registerSet({ id: 'local', members: [] }, 'ext:x')).toThrow(/工具集合 id 重复:local/)
    const unregister = kit.registerSet({ id: 'web-kit', members: ['web'] }, 'ext:x')
    expect(() => kit.register(new StubTool('web-kit'), 'ext:y', null)).toThrow(/工具 id 与已登记的工具集合重名:web-kit/)
    expect(() => kit.registerSet({ id: 'web-kit', members: [] }, 'ext:y')).toThrow(/工具集合 id 重复:web-kit/)
    expect(kit.resolve(['web-kit'])).toEqual({ tools: [], unknown: ['web'] })
    unregister()
    expect(kit.resolve(['web-kit'])).toEqual({ tools: [], unknown: ['web-kit'] })
    expect(() => kit.register(new StubTool('web-kit'), 'ext:y', null)).not.toThrow()
  })

  it('核心登记了 local = 核心五只工具;线程用的 exit 也是核心登记的常驻工具,但不在 local 里、不进缺省面;经 resolve 展开按 id 排序;展开只经 Toolkit.resolve,入口不交 resolveSelection', () => {
    expect(toolkit().resolve(['local'])).toEqual({ tools: ['bash', 'edit', 'read', 'stop', 'write'], unknown: [] })
    expect(toolkit().resolve(['exit'])).toEqual({ tools: ['exit'], unknown: [] })
    expect(toolkit().tierOf('exit')).toBe('resident')
    expect(toolkit().residentIds()).not.toContain('exit')
    expect(Object.keys(toolkitEntry)).not.toContain('resolveSelection')
  })

  it('residentIds 是全部常驻工具(不含 on-demand,含 tools_load)按 id 排序;surface 不论登记顺序都按 id 排序', () => {
    const kit = toolkit()
    kit.register(new StubTool('zeta'), 'ext:x', null)
    kit.register(new StubTool('alpha', 'on-demand'), 'ext:x', null)
    expect(kit.residentIds()).toEqual(['bash', 'edit', 'read', 'stop', 'tools_load', 'write', 'zeta'])
    expect(kit.surface().map((spec) => spec.name)).toEqual(['alpha', 'bash', 'edit', 'exit', 'read', 'stop', 'tools_load', 'write', 'zeta'])
    expect(kit.surface(['zeta', 'write', 'alpha']).map((spec) => `${spec.origin}:${spec.name}`)).toEqual(['ext:x:alpha', 'core:write', 'ext:x:zeta'])
    expect(kit.surface(kit.residentIds()).map((spec) => spec.name)).toEqual(['bash', 'edit', 'read', 'stop', 'tools_load', 'write', 'zeta'])
  })

  it('tools_load 是核心登记的常驻工具、不在 local 里,要挑才进面:withLoaded 只在挑选里有 tools_load 且登记表里有按需工具时留着它,并把加载的名字展开成其中的按需工具并进来(常驻成员不带);没挑就原样不加;登记表里没有按需工具时连挑了的 tools_load 也去掉;登记表里没了的照样进 unknown', () => {
    const kit = toolkit()
    expect(kit.surface(['tools_load']).map((spec) => `${spec.origin}:${spec.name}`)).toEqual(['core:tools_load'])
    expect(kit.resolve(['local']).tools).not.toContain('tools_load')
    expect(kit.resolve(['tools_load', 'read'])).toEqual({ tools: ['read', 'tools_load'], unknown: [] })
    expect(kit.residentIds()).toEqual(['bash', 'edit', 'read', 'stop', 'tools_load', 'write'])
    expect(kit.withLoaded(['read', 'tools_load'], [])).toEqual({ tools: ['read'], unknown: [] })
    const unregister = kit.register(new StubTool('probe_a', 'on-demand'), 'ext:probe-tools', null)
    kit.registerSet({ id: 'probe', members: ['probe_a', 'read'] }, 'ext:probe-tools')
    expect(kit.withLoaded(['read', 'tools_load'], [])).toEqual({ tools: ['read', 'tools_load'], unknown: [] })
    expect(kit.withLoaded(['tools_load', 'read'], ['probe', 'ghost'])).toEqual({ tools: ['probe_a', 'read', 'tools_load'], unknown: ['ghost'] })
    expect(kit.withLoaded(['read'], ['probe', 'ghost'])).toEqual({ tools: ['read'], unknown: ['ghost'] })
    expect(['probe', 'probe_a', 'local', 'read', 'tools_load', 'ghost'].map((name) => kit.tierOf(name))).toEqual(['on-demand', 'on-demand', 'resident', 'resident', 'resident', null])
    unregister()
    expect(kit.withLoaded(['read', 'tools_load'], ['probe'])).toEqual({ tools: ['read'], unknown: ['probe_a'] })
    expect(kit.tierOf('probe')).toBe('resident')
  })

  it('tools_load 的参数:不存在的名字答「没有叫 X 的工具或工具集合」,常驻的答「X 已在面上」,一个不对整条拒;合格的去重保序;run 经 ctx.loadTools 落,答已加载与何时可用', async () => {
    const kit = toolkit()
    kit.register(new StubTool('probe_a', 'on-demand'), 'ext:probe-tools', null)
    kit.registerSet({ id: 'probe', members: ['probe_a'] }, 'ext:probe-tools')
    const load = new LoadTool(kit)
    expect(load.tier).toBe('resident')
    expect(() => load.parse({ names: ['nope'] })).toThrow('工具 tools_load 的参数不对:没有叫 nope 的工具或工具集合;什么都没加载')
    expect(() => load.parse({ names: ['probe', 'read', 'local'] })).toThrow('工具 tools_load 的参数不对:read 已在面上;local 已在面上;什么都没加载')
    for (const bad of [{}, { names: [] }, { names: 'probe' }, { names: [''] }]) expect(() => load.parse(bad)).toThrow(ToolArgsError)
    expect(load.parse({ names: ['probe', 'probe_a', 'probe'] })).toEqual({ names: ['probe', 'probe_a'] })
    const loaded: (readonly string[])[] = []
    const ctx: ToolContext = {
      sessionId: 's', spaceId: 'default', runId: 'r', callId: 'c', origin: { sessionId: 's', messageId: 'm' }, workdir: null, outputs: outputs.ofSession('s'), handles: { open: () => Promise.reject(new Error('这里不开号')), read: () => Promise.resolve(null), take: () => Promise.reject(new Error('没有')), write: () => Promise.reject(new Error('这里不写名字')), stop: () => Promise.reject(new Error('这里不停名字')) }, clip: (text: string) => Promise.resolve(text), signal: new AbortController().signal, log: noopLogger, clock: systemClock, sys: { open: () => Promise.reject(new Error('tools_load 不开文件')), fetch: () => Promise.reject(new Error('tools_load 不连网')), start: () => Promise.reject(new Error('tools_load 不起进程')), ask: () => Promise.reject(new Error('tools_load 不问人')) },
      output: () => undefined, markQueued: () => undefined, markStarted: () => undefined, stopCall: () => Promise.resolve('missing' as const), text: (key, values) => toolResultText(load, texts, key, values), loadTools: async (names) => { loaded.push(names) }, fileOf: () => Promise.reject(new Error('tools_load 不交文件')), keepMedia: () => Promise.reject(new Error('这里不存图')), exit: () => Promise.reject(new Error('不收场')),
    }
    expect(await load.run({ names: ['probe', 'probe_a'] }, ctx)).toEqual({ text: '已加载:probe, probe_a;下一次请求起可用' })
    expect(loaded).toEqual([['probe', 'probe_a']])
  })
})
