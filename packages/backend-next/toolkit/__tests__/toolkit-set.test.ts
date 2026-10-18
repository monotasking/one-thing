import { describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { ExtensionHost } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { PermissionDesk } from '@onething/backend-next/permission'
import type { ToolResultData } from '@onething/contract/stages'
import { Toolkit } from '../toolkit-runner.js'
import { resolveSelection, type ToolSet } from '../toolkit-set.js'
import { Tool } from '../toolkit-tool.js'
import * as toolkitEntry from '../toolkit.js'
import { CORE_TOOLS } from '../toolkit.js'

class StubTool extends Tool {
  readonly description = '占位'
  readonly inputSchema = { type: 'object' }
  readonly effects: readonly string[] = []
  constructor(readonly id: string, readonly tier: 'resident' | 'on-demand' = 'resident') { super() }
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: this.id }) }
}

const toolkit = () => new Toolkit({
  coreTools: CORE_TOOLS, stages: new ExtensionHost({ clock: systemClock, log: noopLogger, capabilities: [] }),
  permissions: new PermissionDesk({ clock: systemClock, log: noopLogger }), log: noopLogger, clock: systemClock, processGroups: { track: () => () => undefined },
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
    expect(() => kit.register(new StubTool('web-kit'), 'ext:y')).toThrow(/工具 id 与已登记的工具集合重名:web-kit/)
    expect(() => kit.registerSet({ id: 'web-kit', members: [] }, 'ext:y')).toThrow(/工具集合 id 重复:web-kit/)
    expect(kit.resolve(['web-kit'])).toEqual({ tools: [], unknown: ['web'] })
    unregister()
    expect(kit.resolve(['web-kit'])).toEqual({ tools: [], unknown: ['web-kit'] })
    expect(() => kit.register(new StubTool('web-kit'), 'ext:y')).not.toThrow()
  })

  it('核心登记了 local = 核心三只工具,经 resolve 展开按 id 排序;展开只经 Toolkit.resolve,入口不交 resolveSelection', () => {
    expect(toolkit().resolve(['local'])).toEqual({ tools: ['bash', 'read', 'write'], unknown: [] })
    expect(Object.keys(toolkitEntry)).not.toContain('resolveSelection')
  })

  it('residentIds 是全部常驻工具(不含 on-demand)按 id 排序;surface 不论登记顺序都按 id 排序', () => {
    const kit = toolkit()
    kit.register(new StubTool('zeta'), 'ext:x')
    kit.register(new StubTool('alpha', 'on-demand'), 'ext:x')
    expect(kit.residentIds()).toEqual(['bash', 'read', 'write', 'zeta'])
    expect(kit.surface().map((spec) => spec.name)).toEqual(['alpha', 'bash', 'read', 'write', 'zeta'])
    expect(kit.surface(['zeta', 'write', 'alpha']).map((spec) => `${spec.origin}:${spec.name}`)).toEqual(['ext:x:alpha', 'core:write', 'ext:x:zeta'])
    expect(kit.surface(kit.residentIds()).map((spec) => spec.name)).toEqual(['bash', 'read', 'write', 'zeta'])
  })
})
