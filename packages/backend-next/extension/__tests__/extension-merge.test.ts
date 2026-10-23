import { describe, expect, it } from 'vitest'
import { appendable, type TurnSetup, type SessionEnvironment, type View } from '@onething/contract/stages'
import { ExtensionConflictError, ExtensionPatchError, mergePatch } from '../extension-merge.js'

const environment = (): SessionEnvironment => ({
  sessionId: 's', spaceId: 'default', kind: 'chat', workdir: null, parentSessionId: null, ordinal: null, channel: null, yolo: false, background: [], ext: {}, inputsHash: 'h', providerId: 'p', modelId: 'm', thinking: null, executor: 'local',
  systemPrompt: { mode: 'compose' }, flags: {}, tools: [], promptSystem: appendable(), promptTurn: appendable(),
})

describe('mergePatch', () => {
  it('追加字段拼接、标量字段覆盖一次、记录字段按键合并', () => {
    const written = new Map<string, string>()
    const first = mergePatch('environment', environment(), { promptSystem: [{ id: 'a', text: 'A' }], modelId: 'x', flags: { voice: true } }, written, 'ext-a')
    const second = mergePatch('environment', first.data, { promptSystem: [{ id: 'b', text: 'B' }], flags: { pet: false } }, written, 'ext-b')
    expect(second.data.promptSystem.map((s) => s.id)).toEqual(['a', 'b'])
    expect(second.data.modelId).toBe('x')
    expect(second.data.flags).toEqual({ voice: true, pet: false })
    expect(first.changed).toEqual(['promptSystem', 'modelId', 'flags'])
  })

  it('同一标量被第二只扩展再写就抛;同一只扩展再写不算冲突', () => {
    const written = new Map<string, string>()
    const once = mergePatch('environment', environment(), { modelId: 'x' }, written, 'ext-a')
    expect(() => mergePatch('environment', once.data, { modelId: 'y' }, written, 'ext-b')).toThrow(ExtensionConflictError)
    expect(mergePatch('environment', once.data, { modelId: 'z' }, written, 'ext-a').data.modelId).toBe('z')
  })

  it('记录字段同一个键被两只扩展写就抛', () => {
    const written = new Map<string, string>()
    const once = mergePatch('environment', environment(), { flags: { voice: true } }, written, 'ext-a')
    expect(() => mergePatch('environment', once.data, { flags: { voice: false } }, written, 'ext-b')).toThrow(ExtensionConflictError)
  })

  it('类型上没开放的字段、追加字段不给数组,都算补丁非法', () => {
    const setup = { runId: 'r' } as unknown as TurnSetup
    expect(() => mergePatch('turnSetup', setup, { runId: 'hack' } as never, new Map(), 'ext-a')).toThrow(ExtensionPatchError)
    const view = { runId: 'r', messages: [], hide: appendable(), replace: {}, compact: null } as View
    expect(() => mergePatch('view', view, { hide: 'm1' } as never, new Map(), 'ext-a')).toThrow(ExtensionPatchError)
    expect(mergePatch('view', view, { hide: ['m1'], compact: { throughMessageId: 'm0', summary: 's' } }, new Map(), 'ext-a').data.hide).toEqual(['m1'])
  })

  it('undefined 的字段当没写;空数组不算改', () => {
    const result = mergePatch('environment', environment(), { modelId: undefined, promptTurn: [] }, new Map(), 'ext-a')
    expect(result.changed).toEqual([])
  })
})
