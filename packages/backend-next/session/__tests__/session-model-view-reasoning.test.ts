import { describe, expect, it } from 'vitest'
import { foldAll } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { modelHistoryOf } from '../session-model-view.js'
import { sessionCoreTexts } from './session-core-texts.js'

const texts = await sessionCoreTexts()

const opened = [
  { seq: 1, time: 1000, type: 'ledger/opened', data: { ledger: 'session', version: 1, id: 's' } },
  { seq: 2, time: 1001, type: 'session/created', data: { kind: 'coding', workdir: '/w', providerId: 'deepseek', modelId: 'deepseek-flash' } },
  { seq: 3, time: 1002, type: 'message/user', data: { id: 'm1', branchId: 'main', content: '把方案写细', attachments: [], source: 'user' } },
  { seq: 4, time: 1003, type: 'run/start', data: { runId: 'r1', branchId: 'main', userMessageId: 'm1', providerId: 'deepseek', modelId: 'deepseek-flash', environmentHash: 'env1', environment: { blocks: [] } } },
  { seq: 5, time: 1004, type: 'request/recipe', data: { runId: 'r1', requestIndex: 0, providerId: 'deepseek', modelId: 'deepseek-flash', systemHash: 'sys', messages: [{ seq: 3, contentHash: 'h3' }], environmentHash: 'env1' } },
]

const continued = (seq: number) => ({ seq, time: 2000 + seq, type: 'message/user', data: { id: 'm2', branchId: 'main', content: 'continue', attachments: [], source: 'user' } })

const kindsOfAnswer = (records: readonly unknown[]) =>
  modelHistoryOf(foldAll('s', records as readonly SealedSessionRecord[]), 'main', texts)
    .filter((message) => message.role === 'assistant')
    .map((message) => message.content.map((part) => part.kind))

describe('模型历史里的思考', () => {
  it('工具结果回来后的那一发只想了一半就断了:那段没有正文、没有工具调用的思考不进历史,前面先想后调工具的那一段照旧', () => {
    const records = [
      ...opened,
      { seq: 6, time: 1005, type: 'part/end', data: { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'reasoning', content: '先查一下快捷键', startedAt: 1004, endedAt: 1005 } },
      { seq: 7, time: 1006, type: 'request/response', data: { runId: 'r1', requestIndex: 0, usage: { inputTokens: 10, outputTokens: 5 }, finish: 'tool_calls' } },
      { seq: 8, time: 1007, type: 'toolCall/call', data: { runId: 'r1', requestIndex: 0, id: 't1', toolId: 'bash', args: { command: 'grep -n shift keymap' } } },
      { seq: 9, time: 1008, type: 'toolCall/result', data: { runId: 'r1', id: 't1', result: { text: '217: toggle:search' }, ok: true, decision: 'allow' } },
      { seq: 10, time: 1009, type: 'request/recipe', data: { runId: 'r1', requestIndex: 1, providerId: 'deepseek', modelId: 'deepseek-flash', systemHash: 'sys', messages: [{ seq: 3, contentHash: 'h3' }], environmentHash: 'env1' } },
      { seq: 11, time: 1010, type: 'part/end', data: { runId: 'r1', requestIndex: 1, partIndex: 0, kind: 'reasoning', content: '想到一半', startedAt: 1009, endedAt: 1010 } },
      { seq: 12, time: 1011, type: 'request/error', data: { runId: 'r1', requestIndex: 1, error: { name: 'TypeError', message: 'terminated' } } },
      { seq: 13, time: 1012, type: 'run/end', data: { runId: 'r1', outcome: 'failed', error: { name: 'TypeError', message: 'terminated' } } },
      continued(14),
    ]
    expect(kindsOfAnswer(records)).toEqual([['reasoning', 'tool_use', 'tool_result']])
  })

  it('一轮从头到尾只想了一半就断了:这一轮的回答整条不进历史', () => {
    const records = [
      ...opened,
      { seq: 6, time: 1005, type: 'part/end', data: { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'reasoning', content: '想到一半', startedAt: 1004, endedAt: 1005 } },
      { seq: 7, time: 1006, type: 'request/error', data: { runId: 'r1', requestIndex: 0, error: { name: 'TypeError', message: 'terminated' } } },
      { seq: 8, time: 1007, type: 'run/end', data: { runId: 'r1', outcome: 'failed', error: { name: 'TypeError', message: 'terminated' } } },
      continued(9),
    ]
    expect(kindsOfAnswer(records)).toEqual([])
  })

  it('一次请求里同时调了两个工具:两个调用排在一起、结果跟在后面,不在两个调用中间插结果(否则编码出两条助手消息,第二条没带思考)', () => {
    const records = [
      ...opened,
      { seq: 6, time: 1005, type: 'part/end', data: { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'reasoning', content: '两条一起查', startedAt: 1004, endedAt: 1005 } },
      { seq: 7, time: 1006, type: 'request/response', data: { runId: 'r1', requestIndex: 0, usage: { inputTokens: 10, outputTokens: 5 }, finish: 'tool_calls' } },
      { seq: 8, time: 1007, type: 'toolCall/call', data: { runId: 'r1', requestIndex: 0, id: 't1', toolId: 'bash', args: { command: 'ls' } } },
      { seq: 9, time: 1008, type: 'toolCall/call', data: { runId: 'r1', requestIndex: 0, id: 't2', toolId: 'bash', args: { command: 'git log -3' } } },
      { seq: 10, time: 1009, type: 'toolCall/result', data: { runId: 'r1', id: 't1', result: { text: 'apps' }, ok: true, decision: 'allow' } },
      { seq: 11, time: 1010, type: 'toolCall/result', data: { runId: 'r1', id: 't2', result: { text: 'abc' }, ok: true, decision: 'allow' } },
      { seq: 12, time: 1011, type: 'request/recipe', data: { runId: 'r1', requestIndex: 1, providerId: 'deepseek', modelId: 'deepseek-flash', systemHash: 'sys', messages: [{ seq: 3, contentHash: 'h3' }], environmentHash: 'env1' } },
      { seq: 13, time: 1012, type: 'part/end', data: { runId: 'r1', requestIndex: 1, partIndex: 0, kind: 'reasoning', content: '都看到了', startedAt: 1011, endedAt: 1012 } },
      { seq: 14, time: 1013, type: 'part/end', data: { runId: 'r1', requestIndex: 1, partIndex: 1, kind: 'text', content: '结论', startedAt: 1012, endedAt: 1013 } },
      { seq: 15, time: 1014, type: 'request/response', data: { runId: 'r1', requestIndex: 1, usage: { inputTokens: 10, outputTokens: 5 }, finish: 'stop' } },
      { seq: 16, time: 1015, type: 'run/end', data: { runId: 'r1', outcome: 'completed' } },
      continued(17),
    ]
    expect(kindsOfAnswer(records)).toEqual([['reasoning', 'tool_use', 'tool_use', 'tool_result', 'tool_result', 'reasoning', 'text']])
  })

  it('想完写了正文的那一段:思考与正文都在', () => {
    const records = [
      ...opened,
      { seq: 6, time: 1005, type: 'part/end', data: { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'reasoning', content: '想好了', startedAt: 1004, endedAt: 1005 } },
      { seq: 7, time: 1006, type: 'part/end', data: { runId: 'r1', requestIndex: 0, partIndex: 1, kind: 'text', content: '方案如下', startedAt: 1005, endedAt: 1006 } },
      { seq: 8, time: 1007, type: 'request/response', data: { runId: 'r1', requestIndex: 0, usage: { inputTokens: 10, outputTokens: 5 }, finish: 'stop' } },
      { seq: 9, time: 1008, type: 'run/end', data: { runId: 'r1', outcome: 'completed' } },
      continued(10),
    ]
    expect(kindsOfAnswer(records)).toEqual([['reasoning', 'text']])
  })
})
