import { describe, expect, it } from 'vitest'
import type { Workflow } from '@onething/contract/job-records'
import { workflowSchema } from '@onething/contract/job'
import { renderTemplate, validateWorkflow } from '../job-workflow.js'

const valid: Workflow = {
  id: 'translate-review',
  title: '翻译后审校',
  start: 'translate',
  nodes: {
    translate: { kind: 'call', prompt: '把这段译成英文:{{input.text}}', next: 'confirm' },
    confirm: { kind: 'wait', on: { kind: 'confirm' }, next: 'review' },
    review: { kind: 'run', session: { create: { kind: 'chat' } }, message: '审一下:{{nodes.translate.output}}', next: null },
  },
}

describe('validateWorkflow', () => {
  it('合法的图没有问题;契约的 zod schema 也收它', () => {
    expect(validateWorkflow(valid)).toEqual([])
    expect(workflowSchema.safeParse(valid).success).toBe(true)
  })

  it('start 不存在、next 指向不存在的节点、占位符指向不存在的节点各报一条;节点 id 叫 constructor 这类原型上的名字不算存在', () => {
    expect(validateWorkflow({ ...valid, start: 'nope' })).toEqual(['start 指向的节点 nope 不存在'])
    expect(validateWorkflow({ ...valid, start: 'constructor' })).toEqual(['start 指向的节点 constructor 不存在'])
    expect(validateWorkflow({ ...valid, nodes: { ...valid.nodes, review: { ...valid.nodes.review, next: 'ghost' } } })).toEqual(['节点 review 的 next 指向不存在的节点 ghost'])
    expect(validateWorkflow({ ...valid, nodes: { ...valid.nodes, review: { kind: 'run', session: { id: 's' }, message: '{{nodes.ghost.output}}', next: null } } }))
      .toEqual(['节点 review 的占位符 {{nodes.ghost.output}} 指向不存在的节点'])
  })

  it('有环就拒:自环、两节点环、不从 start 走得到的环都报,同一个环只报一次', () => {
    expect(validateWorkflow({ id: 'w', start: 'a', nodes: { a: { kind: 'wait', on: { kind: 'confirm' }, next: 'a' } } })).toEqual(['有环:a → a'])
    expect(validateWorkflow({ id: 'w', start: 'a', nodes: {
      a: { kind: 'wait', on: { kind: 'confirm' }, next: 'b' },
      b: { kind: 'wait', on: { kind: 'confirm' }, next: 'a' },
    } })).toEqual(['有环:a → b → a'])
    expect(validateWorkflow({ id: 'w', start: 'a', nodes: {
      a: { kind: 'wait', on: { kind: 'confirm' }, next: null },
      x: { kind: 'wait', on: { kind: 'confirm' }, next: 'y' },
      y: { kind: 'wait', on: { kind: 'confirm' }, next: 'x' },
    } })).toEqual(['有环:x → y → x'])
  })

  it('fanout:runs 少于两条报一条;每条 run 的 message 里的占位符也查;契约 schema 收合法的 fanout(from 是 latest 或 { messageId },messageId 可为 null)、拒没有 runs 的与 from 别的写法的', () => {
    const fanout = (runs: Array<{ message: string; override?: { modelId: string } }>): Workflow => ({ id: 'w', start: 'f', nodes: { f: { kind: 'fanout', session: { id: 's' }, from: 'latest', runs, next: null } } })
    const two = fanout([{ message: 'a', override: { modelId: 'm1' } }, { message: 'b', override: { modelId: 'm2' } }])
    expect(validateWorkflow(two)).toEqual([])
    expect(workflowSchema.safeParse(two).success).toBe(true)
    expect(validateWorkflow(fanout([{ message: 'a' }]))).toEqual(['节点 f 是 fanout,runs 至少要 2 条(现在 1 条)'])
    expect(validateWorkflow(fanout([{ message: 'a' }, { message: '{{nodes.ghost.output}}' }]))).toEqual(['节点 f 的占位符 {{nodes.ghost.output}} 指向不存在的节点'])
    expect(workflowSchema.safeParse({ ...valid, nodes: { a: { kind: 'fanout', session: { id: 's' }, next: null } } }).success).toBe(false)
    expect(workflowSchema.safeParse({ ...valid, nodes: { a: { kind: 'fanout', session: { id: 's' }, from: 'first', runs: [], next: null } } }).success).toBe(false)
    const from = (value: unknown) => workflowSchema.safeParse({ ...two, nodes: { f: { ...two.nodes.f, from: value } } }).success
    expect([from({ messageId: 'm1' }), from({ messageId: null }), from({ messageId: '' }), from({ messageId: 'm1', extra: 1 })]).toEqual([true, true, false, false])
  })

  it('契约 schema 拒形状不对的节点(未知种类、run 没有 message、多余字段)', () => {
    expect(workflowSchema.safeParse({ ...valid, nodes: { a: { kind: 'loop', next: null } } }).success).toBe(false)
    expect(workflowSchema.safeParse({ ...valid, nodes: { a: { kind: 'run', session: { id: 's' }, next: null } } }).success).toBe(false)
    expect(workflowSchema.safeParse({ ...valid, nodes: { a: { kind: 'call', prompt: 'p', next: null, extra: 1 } } }).success).toBe(false)
  })
})

describe('renderTemplate', () => {
  it('{{input.<字段>}} 与 {{nodes.<节点>.output}} 按字符串替换;非字符串值写成 JSON;缺的写成空串;替换进来的文字里的占位符不再展开', () => {
    const values = { input: { text: '你好', n: 3, trap: '{{nodes.a.output}}' }, outputs: { a: 'A 的输出', b: { ok: true } } }
    expect(renderTemplate('{{input.text}}/{{ input.n }}/{{nodes.a.output}}/{{nodes.b.output}}', values)).toBe('你好/3/A 的输出/{"ok":true}')
    expect(renderTemplate('[{{input.missing}}][{{nodes.zzz.output}}]', values)).toBe('[][]')
    expect(renderTemplate('{{input.trap}}', values)).toBe('{{nodes.a.output}}')
    expect(renderTemplate('{{input.text}}', { input: 'not-an-object', outputs: {} })).toBe('')
  })
})
