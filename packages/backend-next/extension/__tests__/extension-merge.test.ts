import { describe, expect, it } from 'vitest'
import { appendable, type TurnSetup, type MemoryStage, type SettingsStage, type TaskIdentity, type View } from '@onething/contract/stages'
import { ExtensionConflictError, ExtensionPatchError, mergePatch } from '../extension-merge.js'

const identity: TaskIdentity = { id: 's', parentId: null, spaceId: 'default', kind: 'chat', ordinal: null, channel: null }
const settings = (): SettingsStage => ({
  identity, ext: {}, workdir: null, yolo: false, providerId: 'p', modelId: 'm', thinking: null, executor: 'local', systemPrompt: { mode: 'compose' }, flags: {}, tools: [],
})
const memory = (): MemoryStage => ({ identity, settings: settings(), pickedTools: [], open: { background: [] }, ext: {}, system: appendable(), turn: appendable() })

describe('mergePatch', () => {
  it('追加字段拼接、标量字段覆盖一次、记录字段按键合并', () => {
    const written = new Map<string, string>()
    const first = mergePatch('settings', settings(), { modelId: 'x', flags: { voice: true } }, written, 'ext-a')
    const second = mergePatch('settings', first.data, { flags: { pet: false } }, written, 'ext-b')
    expect(second.data.modelId).toBe('x')
    expect(second.data.flags).toEqual({ voice: true, pet: false })
    expect(first.changed).toEqual(['modelId', 'flags'])
    const persona = mergePatch('memory', memory(), { system: [{ id: 'a', text: 'A' }] }, written, 'ext-a')
    expect(mergePatch('memory', persona.data, { system: [{ id: 'b', text: 'B' }] }, written, 'ext-b').data.system.map((s) => s.id)).toEqual(['a', 'b'])
  })

  it('同一标量被第二只扩展再写就抛;同一只扩展再写不算冲突', () => {
    const written = new Map<string, string>()
    const once = mergePatch('settings', settings(), { modelId: 'x' }, written, 'ext-a')
    expect(() => mergePatch('settings', once.data, { modelId: 'y' }, written, 'ext-b')).toThrow(ExtensionConflictError)
    expect(mergePatch('settings', once.data, { modelId: 'z' }, written, 'ext-a').data.modelId).toBe('z')
  })

  it('记录字段同一个键被两只扩展写就抛', () => {
    const written = new Map<string, string>()
    const once = mergePatch('settings', settings(), { flags: { voice: true } }, written, 'ext-a')
    expect(() => mergePatch('settings', once.data, { flags: { voice: false } }, written, 'ext-b')).toThrow(ExtensionConflictError)
  })

  it('类型上没开放的字段、追加字段不给数组,都算补丁非法', () => {
    const setup = { runId: 'r' } as unknown as TurnSetup
    expect(() => mergePatch('turnSetup', setup, { runId: 'hack' } as never, new Map(), 'ext-a')).toThrow(ExtensionPatchError)
    const view = { runId: 'r', messages: [], hide: appendable(), replace: {}, compact: null } as View
    expect(() => mergePatch('view', view, { hide: 'm1' } as never, new Map(), 'ext-a')).toThrow(ExtensionPatchError)
    expect(mergePatch('view', view, { hide: ['m1'], compact: { throughMessageId: 'm0', summary: 's' } }, new Map(), 'ext-a').data.hide).toEqual(['m1'])
  })

  it('undefined 的字段当没写;空数组不算改', () => {
    expect(mergePatch('settings', settings(), { modelId: undefined }, new Map(), 'ext-a').changed).toEqual([])
    expect(mergePatch('memory', memory(), { turn: [] }, new Map(), 'ext-a').changed).toEqual([])
  })
})
