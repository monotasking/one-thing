import { describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { ExtensionHost } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { DetachedCalls } from '@onething/backend-next/process'
import { PermissionDesk } from '@onething/backend-next/permission'
import { SignalBus } from '@onething/backend-next/signal'
import type { ToolResultData } from '@onething/contract/stages'
import { ShellCommands } from '../toolkit-shell-commands.js'
import { Toolkit } from '../toolkit-runner.js'
import { resolveSelection, type ToolSet } from '../toolkit-set.js'
import { Tool } from '../toolkit-tool.js'
import * as toolkitEntry from '../toolkit.js'
import { CORE_TOOLS, THREAD_TOOLS, ToolOutputs } from '../toolkit.js'
import { coreTexts } from './toolkit-core-texts.js'

const texts = await coreTexts()
const outputs = new ToolOutputs({ sessionsDir: '/sessions-unused', clock: systemClock, log: noopLogger })

class StubTool extends Tool {
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  constructor(readonly id: string) { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: this.id }) }
}

const toolkit = () => new Toolkit({
  coreTools: CORE_TOOLS, threadTools: THREAD_TOOLS, texts, stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }),
  permissions: new PermissionDesk({ clock: systemClock, log: noopLogger, machine: { home: '/home-unused', platform: 'darwin', storePath: '/store-unused' }, settings: { get: () => ({ defaultYolo: false, commandRules: {} }), patch: () => Promise.reject(new Error('这里不记命令规则')) } }), log: noopLogger, clock: systemClock,
  signals: new SignalBus(), outputs, processGroups: { track: () => () => undefined }, commands: new ShellCommands({ dir: '/nowhere', log: noopLogger }), calls: new DetachedCalls({ clock: systemClock, log: noopLogger }),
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

  it('核心登记了 local = 核心五只工具;线程用的 exit 也是核心登记的,但不在 local 里、不进缺省面;经 resolve 展开按 id 排序;展开只经 Toolkit.resolve,入口不交 resolveSelection', () => {
    expect(toolkit().resolve(['local'])).toEqual({ tools: ['bash', 'edit', 'read', 'stop', 'write'], unknown: [] })
    expect(toolkit().resolve(['exit'])).toEqual({ tools: ['exit'], unknown: [] })
    expect(toolkit().defaultIds()).not.toContain('exit')
    expect(Object.keys(toolkitEntry)).not.toContain('resolveSelection')
  })

  it('defaultIds 是全部工具(除了 exit)按 id 排序;surface 不论登记顺序都按 id 排序', () => {
    const kit = toolkit()
    kit.register(new StubTool('zeta'), 'ext:x', null)
    kit.register(new StubTool('alpha'), 'ext:x', null)
    expect(kit.defaultIds()).toEqual(['alpha', 'bash', 'edit', 'read', 'stop', 'write', 'zeta'])
    expect(kit.surface().map((spec) => spec.name)).toEqual(['alpha', 'bash', 'edit', 'exit', 'read', 'stop', 'write', 'zeta'])
    expect(kit.surface(['zeta', 'write', 'alpha']).map((spec) => `${spec.origin}:${spec.name}`)).toEqual(['ext:x:alpha', 'core:write', 'ext:x:zeta'])
  })
})
