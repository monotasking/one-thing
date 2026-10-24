import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fold, foldAll, type FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { describe, expect, it } from 'vitest'
import { bashPresenter } from '../../content/tools/presenters/bash'
import { editPresenter } from '../../content/tools/presenters/edit'
import { readPresenter } from '../../content/tools/presenters/read'
import { toolResultReference } from '../../content/tools/result'
import { formatBytes } from '../../format/quantity'
import { t } from '../../i18n'
import { foldedView, projectFoldedMessage, RESULT_PREVIEW_CHARS, type LivePart, type ToolTail } from './folded-view'

/**
 * `folded-view` 吃契约的 `ledger-v1` 金样(S4-b 笔 2):形对、身份稳。
 *
 * 金样是契约包自己的 `__fixtures__/ledger-v1/*.jsonl`(后端与契约的测试吃同一份),这里用契约的 `foldAll`
 * 折出来再摆 —— 不手抄一份「后端下发的折账」(那才是会漂的第二产地)。
 */

const FIXTURES = path.resolve(__dirname, '../../../../../packages/contract/__fixtures__/ledger-v1')

function records(name: string): SealedSessionRecord[] {
  return readFileSync(path.join(FIXTURES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as SealedSessionRecord)
}

function folded(name: string): FoldedSession {
  return foldAll(name, records(name))
}

describe('folded-view:金样的形', () => {
  it('基本一轮:一条用户消息、一条助手消息;思考与正文按块进 contentParts,正文拼成 content', () => {
    const view = foldedView(folded('basic-turn'))
    expect(view.activeMessageId).toBeUndefined()
    expect(view.messages.map((m) => [m.id, m.role])).toEqual([
      ['m1', 'user'],
      ['r1', 'assistant'],
    ])
    expect(view.messages[0]).toMatchObject({ content: '你好', timestamp: 1002, eventSeq: 3 })
    const reply = view.messages[1]!
    expect(reply.content).toBe('你好!')
    expect(reply.contentParts).toEqual([
      { type: 'reasoning', content: '用户在打招呼', turnIndex: 0 },
      { type: 'text', content: '你好!', turnIndex: 0 },
    ])
    expect(reply).toMatchObject({ provider: 'deepseek', model: 'deepseek-chat' })
    expect(reply.isStreaming).toBeUndefined()
    expect(reply.toolCalls).toBeUndefined()
  })

  it('编码一轮:工具卡带完整参数、结果({ output })、用时(两条记录相减),经 steps 落在它那次请求之后;下一次请求的正文 turnIndex 是 1', () => {
    const reply = foldedView(folded('coding-tools')).messages.find((m) => m.role === 'assistant')!
    expect(reply.toolCalls).toEqual([
      {
        id: 't1', toolId: 'read', toolName: 'read', arguments: { path: 'a.ts' }, status: 'completed',
        timestamp: 3004, startTime: 3004, endTime: 3005, durationMs: 1, requiresConfirmation: false,
        result: { output: '1\tconst a = 1\n[第 1–1 行,到文件末尾]' },
      },
    ])
    expect(reply.steps).toEqual([
      expect.objectContaining({ id: 't1', type: 'tool-call', title: 'read', status: 'completed', turnIndex: 0, toolCallId: 't1', toolCall: reply.toolCalls![0] }),
    ])
    expect(reply.contentParts).toContainEqual({ type: 'text', content: 'a 等于 1。', turnIndex: 1 })
  })

  it('被拒 / 中止 / 出错三种收场:被拒与出错带 errorDetails,中止只是不再在长', () => {
    const byId = new Map(foldedView(folded('rejected-aborted-error')).messages.map((m) => [m.id, m]))
    expect(byId.get('r1')).toMatchObject({ errorDetails: '预算用尽' })
    expect(byId.get('r2')?.isStreaming).toBeUndefined()
    expect(byId.get('r2')?.errorDetails).toBeUndefined()
    expect(byId.get('r2')?.content).toBe('写到一半')
    expect(byId.get('r3')).toMatchObject({ errorDetails: 'boom' })
  })

  it('只取根分支,删了的不画(分支上的「第二句改」与删掉的「第二句」都不在)', () => {
    const view = foldedView(folded('compact-branch-meta'))
    expect(view.messages.map((m) => m.content)).toEqual(['第一句'])
  })

  it('每一份金样都摆得出来:每条都有 id / role / content / timestamp,且只出根分支上没删的', () => {
    const names = readdirSync(FIXTURES).filter((f) => f.endsWith('.jsonl')).map((f) => f.replace(/\.jsonl$/, ''))
    expect(names.length).toBeGreaterThan(5)
    for (const name of names) {
      const session = folded(name)
      const view = foldedView(session)
      const ids = new Set(view.messages.map((m) => m.id))
      for (const message of session.messages) {
        if (message.deleted || message.branchId !== 'main') expect(ids.has(message.id)).toBe(false)
      }
      for (const message of view.messages) {
        expect(typeof message.id).toBe('string')
        expect(['user', 'assistant']).toContain(message.role)
        expect(typeof message.content).toBe('string')
        expect(typeof message.timestamp).toBe('number')
      }
    }
  })
})

describe('folded-view:身份稳定', () => {
  it('同一份折账摆两遍:每一条都是同一个对象', () => {
    const session = folded('basic-turn')
    const a = foldedView(session).messages
    const b = foldedView(session).messages
    expect(b).toHaveLength(a.length)
    b.forEach((message, i) => expect(message).toBe(a[i]))
  })

  it('再折一条不动消息的记录(改名):消息对象原样;再折一条动助手消息的记录:只有那一条换了', () => {
    const before = folded('basic-turn')
    const first = foldedView(before).messages
    const renamed = fold(before, { seq: 10, time: 1010, type: 'session/renamed', data: { title: '新名字', by: 'user' } } as SealedSessionRecord)
    const second = foldedView(renamed).messages
    second.forEach((message, i) => expect(message).toBe(first[i]))

    const asked = fold(renamed, { seq: 11, time: 1011, type: 'message/user', data: { id: 'm2', branchId: 'main', content: '再问', attachments: [], source: 'user' } } as SealedSessionRecord)
    const started = fold(asked, {
      seq: 12, time: 1012, type: 'run/start',
      data: { runId: 'r2', branchId: 'main', userMessageId: 'm2', origin: { sessionId: 'basic', messageId: 'm2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } },
    } as SealedSessionRecord)
    const third = foldedView(started)
    expect(third.activeMessageId).toBe('r2')
    expect(third.messages[0]).toBe(first[0])
    expect(third.messages[1]).toBe(first[1])
    expect(third.messages[3]).toMatchObject({ id: 'r2', isStreaming: true })
  })

  it('在飞的块盖在正在长的那条上:块没变就是同一个对象,块长了才换', () => {
    const base = folded('basic-turn')
    const asked = fold(base, { seq: 10, time: 1010, type: 'message/user', data: { id: 'm2', branchId: 'main', content: '再问', attachments: [], source: 'user' } } as SealedSessionRecord)
    const session = fold(asked, {
      seq: 11, time: 1011, type: 'run/start',
      data: { runId: 'r2', branchId: 'main', userMessageId: 'm2', origin: { sessionId: 'basic', messageId: 'm2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } },
    } as SealedSessionRecord)
    const chunk = (text: string, seq: number): LivePart => ({ runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', text, seq })
    const a = foldedView(session, [chunk('ec', 1)])
    const b = foldedView(session, [chunk('ec', 1)])
    expect(a.messages[3]).toBe(b.messages[3])
    expect(a.messages[3]).toMatchObject({ content: 'ec', isStreaming: true })
    const c = foldedView(session, [chunk('echo', 2)])
    expect(c.messages[3]).not.toBe(a.messages[3])
    expect(c.messages[3]?.content).toBe('echo')
    // 别的消息不受在飞块影响。
    expect(c.messages[0]).toBe(projectFoldedMessage(session.messages[0]!))
  })

  it('在飞的工具参数画成一张「参数还在流」的卡', () => {
    const base = folded('basic-turn')
    const asked = fold(base, { seq: 10, time: 1010, type: 'message/user', data: { id: 'm2', branchId: 'main', content: '跑一下', attachments: [], source: 'user' } } as SealedSessionRecord)
    const session = fold(asked, {
      seq: 11, time: 1011, type: 'run/start',
      data: { runId: 'r2', branchId: 'main', userMessageId: 'm2', origin: { sessionId: 'basic', messageId: 'm2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } },
    } as SealedSessionRecord)
    const view = foldedView(session, [{ runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'tool_input', text: '{"comm', seq: 1, tool: { id: 'c1', name: 'bash' } }])
    expect(view.messages[3]?.toolCalls).toEqual([expect.objectContaining({ id: 'c1', toolName: 'bash', status: 'input-streaming' })])
  })
})

/* ── 笔 6a:工具卡与大内容 ──────────────────────────────────────────────── */

const rec = (seq: number, type: string, data: Record<string, unknown>, time = 5000 + seq) => ({ seq, time, type, data }) as SealedSessionRecord
const head = (content: unknown = '跑'): SealedSessionRecord[] => [
  rec(1, 'ledger/opened', { ledger: 'session', version: 1, id: 's' }),
  rec(2, 'session/created', { kind: 'coding', workdir: '/w' }),
  rec(3, 'message/user', { id: 'u1', branchId: 'main', content, attachments: [], source: 'user' }),
  rec(4, 'run/start', { runId: 'r1', branchId: 'main', userMessageId: 'u1', origin: { sessionId: 's', messageId: 'u1' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
]
const call = (seq: number, id: string, toolId: string, args: unknown) => rec(seq, 'toolCall/call', { runId: 'r1', requestIndex: 0, id, toolId, args })
const result = (seq: number, id: string, data: Record<string, unknown>) => rec(seq, 'toolCall/result', { runId: 'r1', id, ...data })
const ended = (seq: number, outcome = 'completed') => rec(seq, 'run/end', { runId: 'r1', outcome })
const build = (...records: SealedSessionRecord[]) => foldAll('s', [...head(), ...records])
const replyOf = (view: ReturnType<typeof foldedView>) => view.messages.find((m) => m.id === 'r1')!
const callsById = (view: ReturnType<typeof foldedView>) => new Map(replyOf(view).toolCalls!.map((c) => [c.id, c]))
const stepsById = (view: ReturnType<typeof foldedView>) => new Map(replyOf(view).steps!.map((s) => [s.id, s]))

describe('folded-view:工具卡(笔 6a)', () => {
  it('状态表(一轮还在跑):等权限 → pending / awaiting-confirmation;执行中 → executing(有起点没用时);完成带结果与用时;被拒 → failed + rejected;出错 → failed', () => {
    const view = foldedView(build(
      call(5, 'wait', 'bash', { command: 'rm -rf x' }),
      rec(6, 'permission/asked', { runId: 'r1', requestId: 'p1', toolCallId: 'wait', title: 'rm -rf x', effects: ['shell_exec'] }),
      call(7, 'exec', 'bash', { command: 'sleep 1' }),
      call(8, 'ok', 'read', { path: 'a' }),
      result(9, 'ok', { result: { text: 'x' }, ok: true, decision: 'allow' }),
      call(10, 'deny', 'write', { path: 'b', content: 'y' }),
      result(11, 'deny', { result: { text: '用户没有放行(user)' }, ok: false, decision: 'deny' }),
      call(12, 'boom', 'bash', { command: 'x' }),
      result(13, 'boom', { result: { text: '工具执行失败:炸了' }, ok: false, decision: 'allow' }),
    ))
    const calls = callsById(view)
    const steps = stepsById(view)
    expect(calls.get('wait')).toMatchObject({ status: 'pending', requiresConfirmation: true, arguments: { command: 'rm -rf x' } })
    expect(steps.get('wait')?.status).toBe('awaiting-confirmation')
    expect(calls.get('exec')).toMatchObject({ status: 'executing', startTime: 5007, timestamp: 5007 })
    expect(calls.get('exec')).not.toHaveProperty('durationMs')
    expect(steps.get('exec')?.status).toBe('running')
    expect(calls.get('ok')).toMatchObject({ status: 'completed', result: { output: 'x' }, startTime: 5008, endTime: 5009, durationMs: 1 })
    expect(calls.get('deny')).toMatchObject({ status: 'failed', rejected: true, rejectionReason: '用户没有放行(user)', error: '用户没有放行(user)' })
    expect(calls.get('deny')).not.toHaveProperty('result')
    expect(steps.get('deny')).toMatchObject({ status: 'failed', rejected: true })
    expect(calls.get('boom')).toMatchObject({ status: 'failed', error: '工具执行失败:炸了' })
    expect(calls.get('boom')).not.toHaveProperty('rejected')
    expect(replyOf(view).isStreaming).toBe(true)
  })

  it('状态表(中止):等卡时这一轮被中止(卡由 aborted 收掉)、没走到授权就中止(decision 缺席)、收场时还开着的,三种都是 cancelled', () => {
    const view = foldedView(build(
      call(5, 'wait', 'bash', { command: 'a' }),
      rec(6, 'permission/asked', { runId: 'r1', requestId: 'p1', toolCallId: 'wait', title: 'a', effects: ['shell_exec'] }),
      rec(7, 'permission/answered', { requestId: 'p1', decision: 'deny', by: 'aborted' }),
      result(8, 'wait', { result: { text: '这一轮已中止,没有执行' }, ok: false, decision: 'deny' }),
      call(9, 'early', 'read', { path: 'a' }),
      result(10, 'early', { result: { text: '这一轮已中止,没有执行' }, ok: false }),
      call(11, 'open', 'bash', { command: 'b' }),
      ended(12, 'aborted'),
    ))
    const calls = callsById(view)
    expect(calls.get('wait')).toMatchObject({ status: 'cancelled', error: '这一轮已中止,没有执行' })
    expect(calls.get('wait')).not.toHaveProperty('rejected')
    expect(calls.get('early')).toMatchObject({ status: 'cancelled', error: '这一轮已中止,没有执行' })
    expect(calls.get('open')?.status).toBe('cancelled')
    expect(calls.get('open')).not.toHaveProperty('error')
    expect([...stepsById(view).values()].map((step) => step.status)).toEqual(['cancelled', 'cancelled', 'cancelled'])
  })

  it('三个呈现器认得出:bash 念命令首词、结果最后一行的退出码成了成果词(0 与非 0 两句);read / write 念文件名;bash 的抽屉是那段输出', () => {
    const calls = callsById(foldedView(build(
      call(5, 'b', 'bash', { command: 'seq 1 3' }),
      result(6, 'b', { result: { text: '1\n2\n3\n[exit 0]' }, ok: true, decision: 'allow' }),
      call(7, 'b2', 'bash', { command: 'false' }),
      result(8, 'b2', { result: { text: '[exit 1]' }, ok: true, decision: 'allow' }),
      call(9, 'r', 'read', { path: 'src/a.ts' }),
      result(10, 'r', { result: { text: '1\tx' }, ok: true, decision: 'allow' }),
      call(11, 'w', 'write', { path: 'src/b.md', content: 'hi' }),
      result(12, 'w', { result: { text: '已写 src/b.md(2 字节)' }, ok: true, decision: 'allow' }),
      ended(13),
    )))
    const bash = calls.get('b')!
    expect(bashPresenter.match(bash)).toBe(true)
    expect(bashPresenter.row(bash)).toMatchObject({ name: 'seq', outcome: { key: 'chat.tool.exitOk' }, durationMs: 1 })
    expect(bashPresenter.row(calls.get('b2')!).outcome).toEqual({ key: 'chat.tool.exitCode', vars: { code: 1 } })
    expect(bashPresenter.detail(bash)).toEqual([{ kind: 'code', lang: null, source: '1\n2\n3\n[exit 0]', closed: true }])
    expect(readPresenter.match(calls.get('r')!) && readPresenter.row(calls.get('r')!).name).toBe('a.ts')
    expect(editPresenter.match(calls.get('w')!) && editPresenter.row(calls.get('w')!).name).toBe('b.md')
  })

  it('在跑的那次调用挂上输出尾巴(progress.outputTail、liveAt);尾巴长了只换那一张卡与那一条消息,别的卡、别的消息原样;落账之后不再挂', () => {
    const session = build(
      call(5, 'done', 'read', { path: 'a' }),
      result(6, 'done', { result: { text: 'x' }, ok: true, decision: 'allow' }),
      call(7, 'run', 'bash', { command: 'seq 1 9' }),
    )
    const tail = (seq: number, outputTail: string): Map<string, ToolTail> => new Map([['run', { runId: 'r1', seq, outputTail, at: 70 + seq }]])
    const a = foldedView(session, [], { tails: tail(1, '1\n2') })
    expect(callsById(a).get('run')).toMatchObject({ status: 'executing', progress: { outputTail: '1\n2' }, liveAt: 71 })
    expect(replyOf(foldedView(session, [], { tails: tail(1, '1\n2') }))).toBe(replyOf(a))
    const b = foldedView(session, [], { tails: tail(2, '2\n3') })
    expect(replyOf(b)).not.toBe(replyOf(a))
    expect(callsById(b).get('done')).toBe(callsById(a).get('done'))
    expect(callsById(b).get('run')?.progress).toEqual({ outputTail: '2\n3' })
    expect(b.messages[0]).toBe(a.messages[0])
    const settled = fold(session, result(8, 'run', { result: { text: '1\n[exit 0]' }, ok: true, decision: 'allow' }))
    expect(callsById(foldedView(settled, [], { tails: tail(3, '9') })).get('run')).not.toHaveProperty('progress')
  })

  it('结果进了 blob:先是一枚「还没取」的引用(抽屉认得,带大小与哈希,不进 missingBlobs —— 展开才取);到手是全文与退出码,只换含它的那一条;取不到还是引用', () => {
    const ref = { hash: 'a'.repeat(64), bytes: 800_000, mime: 'text/plain' }
    const session = build(call(5, 'big', 'bash', { command: 'cat big' }), result(6, 'big', { result: { text: { ref } }, ok: true, decision: 'allow' }), ended(7))
    const before = foldedView(session)
    expect(toolResultReference(callsById(before).get('big')!)).toEqual({ toolCallId: 'big', slot: 'result', bytes: 800_000, hash: ref.hash })
    expect(before.missingBlobs).toEqual([])
    const after = foldedView(session, [], { blobs: new Map([[ref.hash, { text: 'all\n[exit 0]' }]]) })
    const fetched = callsById(after).get('big')!
    expect(fetched.result).toEqual({ output: 'all\n[exit 0]', metadata: { exitCode: 0 } })
    expect(toolResultReference(fetched)).toBeUndefined()
    expect(after.messages[0]).toBe(before.messages[0])
    expect(after.messages[1]).not.toBe(before.messages[1])
    const failed = foldedView(session, [], { blobs: new Map([[ref.hash, { failed: true as const }]]) })
    expect(toolResultReference(callsById(failed).get('big')!)?.hash).toBe(ref.hash)
  })

  it('结果截过(fullBytes):引用带前 200 字的开头与全文字节数;全文到手是全文,完整输出已清掉(cleared)是截过的那份加一句「完整输出只在对话进行中保留」', () => {
    const cut = 'x'.repeat(300)
    const session = build(call(5, 'cut', 'mcp_query', { q: 1 }), result(6, 'cut', { result: { text: cut, fullBytes: 90_000 }, ok: true, decision: 'allow' }), ended(7))
    expect(toolResultReference(callsById(foldedView(session)).get('cut')!)).toEqual({
      toolCallId: 'cut', slot: 'result', bytes: 90_000, hash: 'toolOutput:cut', preview: 'x'.repeat(RESULT_PREVIEW_CHARS),
    })
    expect(callsById(foldedView(session, [], { fullOutputs: new Map([['cut', { text: 'FULL' }]]) })).get('cut')?.result).toEqual({ output: 'FULL' })
    expect(callsById(foldedView(session, [], { fullOutputs: new Map([['cut', { cleared: true as const }]]) })).get('cut')?.result).toEqual({
      output: `${cut}\n\n${t('chat.tool.nextFullOutputCleared')}`,
    })
  })

  it('超过 64KB 的正文:没到手画一句带大小的占位、进 missingBlobs(去重);到手是全文、只换那一条;取不到换成「读不到」那一句', () => {
    const userRef = { hash: 'b'.repeat(64), bytes: 70_000, mime: 'text/plain' }
    const replyRef = { hash: 'c'.repeat(64), bytes: 90_000, mime: 'text/plain' }
    const session = foldAll('s', [
      ...head({ ref: userRef }),
      rec(5, 'part/end', { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'text', content: { ref: replyRef }, startedAt: 1, endedAt: 2 }),
      ended(6),
      rec(7, 'message/user', { id: 'u2', branchId: 'main', content: '短的', attachments: [], source: 'user' }),
    ])
    const before = foldedView(session)
    expect(before.messages[0]?.content).toBe(t('chat.nextBlobPending', { size: formatBytes(70_000) }))
    expect(before.messages[1]?.content).toBe(t('chat.nextBlobPending', { size: formatBytes(90_000) }))
    expect(before.missingBlobs.map((ref) => ref.hash)).toEqual([userRef.hash, replyRef.hash])
    const after = foldedView(session, [], { blobs: new Map([[userRef.hash, { text: '长长的问话' }], [replyRef.hash, { failed: true as const }]]) })
    expect(after.messages[0]?.content).toBe('长长的问话')
    expect(after.messages[1]?.content).toBe(t('chat.nextBlobFailed', { size: formatBytes(90_000) }))
    expect(after.missingBlobs).toEqual([])
    expect(after.messages[2]).toBe(before.messages[2])
  })
})
