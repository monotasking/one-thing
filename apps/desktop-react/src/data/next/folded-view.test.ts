import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fold, foldAll, type FoldedPart, type FoldedSession } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { describe, expect, it } from 'vitest'
import { parseCompactMarker } from '../../content/compact/marker'
import { bashPresenter } from '../../content/tools/presenters/bash'
import { editPresenter } from '../../content/tools/presenters/edit'
import { readPresenter } from '../../content/tools/presenters/read'
import { defaultToolPresenter, resolveToolPresenter } from '../../content/tools/presenter'
import '../../content/tools/presenters'
import { anchorMessage } from '../../content/assemble/anchor'
import { toolResultReference } from '../../content/tools/result'
import { formatBytes } from '../../format/quantity'
import { t } from '../../i18n'
import { COMPACT_SEAM_ID_PREFIX, foldedView, projectFoldedMessage, RESULT_PREVIEW_CHARS, shownRefOf, type LivePart, type ToolTail } from './folded-view'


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
    expect(byId.get('r3')).toMatchObject({ errorDetails: 'boom', failedRun: { runId: 'r3', fault: { kind: 'other', message: 'boom' } } })
    expect(byId.get('r1')).toMatchObject({ failedRun: { fault: { kind: 'refused' } } })
    expect(byId.get('r2')?.failedRun).toBeUndefined()
  })

  it('只取根分支,删了的不画(分支上的「第二句改」与删掉的「第二句」都不在)', () => {
    const view = foldedView(folded('compact-branch-meta'), [], { branchId: 'main' })
    expect(view.messages.filter((m) => m.role !== 'system').map((m) => m.content)).toEqual(['第一句'])
  })

  it('每一份金样都摆得出来:每条都有 id / role / content / timestamp,且只出根分支上没删的', () => {
    const names = readdirSync(FIXTURES).filter((f) => f.endsWith('.jsonl')).map((f) => f.replace(/\.jsonl$/, ''))
    expect(names.length).toBeGreaterThan(5)
    for (const name of names) {
      const session = folded(name)
      const view = foldedView(session, [], { branchId: 'main' })
      const ids = new Set(view.messages.map((m) => m.id))
      for (const message of session.messages) {
        if (message.deleted || message.branchId !== 'main') expect(ids.has(message.id)).toBe(false)
      }
      for (const message of view.messages) {
        expect(typeof message.id).toBe('string')
        expect(message.role === 'system' ? message.id.startsWith(COMPACT_SEAM_ID_PREFIX) : ['user', 'assistant'].includes(message.role)).toBe(true)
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
    expect(c.messages[0]).toBe(a.messages[0])
    expect(c.messages[1]).toBe(projectFoldedMessage(session.messages[1]!))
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

  it('read 读的图片:先是一枚「还没取」的引用,展开取到后抽屉画那张图;edit 的抽屉是照参数画的 diff', () => {
    const ref = { hash: 'd'.repeat(64), bytes: 90_000, mime: 'image/png' }
    const session = build(
      call(5, 'img', 'read', { path: 'shot.png' }),
      result(6, 'img', { result: { text: '图片 shot.png(image/png,2×2,88KB)', media: [{ name: 'shot.png', ref }] }, ok: true, decision: 'allow' }),
      call(7, 'ed', 'edit', { path: 'src/a.ts', edits: [{ oldText: 'a\nb\nc', newText: 'a\nB\nB2\nc' }] }),
      result(8, 'ed', { result: { text: '已改 src/a.ts(1 处):现在的第 1–4 行' }, ok: true, decision: 'allow' }),
      ended(9),
    )
    const before = callsById(foldedView(session))
    expect(toolResultReference(before.get('img')!)).toEqual({ toolCallId: 'img', slot: 'result', bytes: 90_000, hash: ref.hash })
    const after = callsById(foldedView(session, [], { blobs: new Map([[ref.hash, { base64: 'QUJD', mime: 'image/png' }]]) }))
    expect(readPresenter.detail(after.get('img')!)).toEqual([{ kind: 'image', ref: { kind: 'url', url: 'data:image/png;base64,QUJD' }, alt: 'shot.png' }])
    expect(editPresenter.row(before.get('ed')!)).toMatchObject({ name: 'a.ts', outcome: { key: 'chat.tool.diffStat', vars: { add: 2, del: 1 } } })
    expect(editPresenter.detail(before.get('ed')!)).toEqual([{
      kind: 'diff', file: 'src/a.ts', source: ' a\n-b\n+B\n+B2\n c', stat: { add: 2, del: 1 },
      hunks: [{ lines: [{ kind: 'ctx', text: 'a' }, { kind: 'del', text: 'b' }, { kind: 'add', text: 'B' }, { kind: 'add', text: 'B2' }, { kind: 'ctx', text: 'c' }] }],
    }])
  })

  it('结果里挂了几张图时卡上画最后一张(电脑操控一次 bash 里走了几步,最后一张是最新的界面),只给卡看的也画', () => {
    const first = { hash: 'a'.repeat(64), bytes: 10, mime: 'image/png' }
    const last = { hash: 'b'.repeat(64), bytes: 10, mime: 'image/png' }
    expect(shownRefOf({ text: '已点', media: [{ name: '电脑操控截图', ref: first, cardOnly: true }, { name: '电脑操控截图', ref: last, cardOnly: true }] })).toEqual(last)
  })

  it('别的工具(如 MCP)的结果带图又带字:取到图后抽屉先画图、再画那段字,不再把整份结果当 JSON 摊开', () => {
    const ref = { hash: 'e'.repeat(64), bytes: 40_000, mime: 'image/png' }
    const session = build(
      call(5, 'shot', 'mcp__cu__look', { app: 'Notes' }),
      result(6, 'shot', { result: { text: '窗口 备忘录\n[图片 1]', media: [{ name: 'look 的图片 1', ref }] }, ok: true, decision: 'allow' }),
      ended(7),
    )
    const after = callsById(foldedView(session, [], { blobs: new Map([[ref.hash, { base64: 'QUJD', mime: 'image/png' }]]) }))
    expect(defaultToolPresenter.detail(after.get('shot')!)).toEqual([
      { kind: 'image', ref: { kind: 'url', url: 'data:image/png;base64,QUJD' }, alt: '' },
      { kind: 'code', lang: null, source: '窗口 备忘录\n[图片 1]', closed: true },
    ])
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


const idsOf = (view: ReturnType<typeof foldedView>) => view.messages.map((m) => m.id)
const byId = (view: ReturnType<typeof foldedView>, id: string) => view.messages.find((m) => m.id === id)!
const steeringUpTo = (seq: number) => foldAll('steer', records('steering').filter((r) => r.seq <= seq))

describe('folded-view:压缩折痕(笔 6b)', () => {
  it('落点在这条分支上的压缩摆成一条旧形的压缩标记(段表的压缩那一型认得出):completed、摘要、条数 = 到落点为止的可见消息数', () => {
    const view = foldedView(folded('compact-branch-meta'), [], { branchId: 'main' })
    expect(idsOf(view)).toEqual(['m1', `${COMPACT_SEAM_ID_PREFIX}10`])
    const seam = byId(view, `${COMPACT_SEAM_ID_PREFIX}10`)
    expect(seam).toMatchObject({ role: 'system', timestamp: 3009, eventSeq: 10 })
    expect(parseCompactMarker(seam)).toEqual({ status: 'completed', summary: '前文摘要', compactedMessageCount: 1, compactedThroughMessageId: 'm1' })
  })

  it('每次压缩各一道,按落点摆(落在那条消息下面);落点不在这条分支上的那次不画', () => {
    const session = build(
      rec(5, 'part/end', { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'text', content: '好', startedAt: 1, endedAt: 2 }),
      ended(6),
      rec(7, 'session/compacted', { throughMessageId: 'r1', summary: '第一次', by: 'ext:history-compact' }),
      rec(8, 'message/user', { id: 'u2', branchId: 'main', content: '接着', attachments: [], source: 'user' }),
      rec(9, 'session/compacted', { throughMessageId: 'u1', summary: '第二次(落点靠前)', by: 'ext:history-compact' }),
      rec(10, 'branch/created', { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'u1' }),
      rec(11, 'message/user', { id: 'x1', branchId: 'b1', content: '分支上的', attachments: [], source: 'user' }),
      rec(12, 'session/compacted', { throughMessageId: 'x1', summary: '落在别的分支', by: 'ext:history-compact' }),
      rec(13, 'message/user', { id: 'u3', branchId: 'main', content: '再接着', attachments: [], source: 'user' }),
    )
    const view = foldedView(session)
    expect(idsOf(view)).toEqual(['u1', `${COMPACT_SEAM_ID_PREFIX}9`, 'r1', `${COMPACT_SEAM_ID_PREFIX}7`, 'u2', 'u3'])
    expect(parseCompactMarker(byId(view, `${COMPACT_SEAM_ID_PREFIX}7`))).toMatchObject({ summary: '第一次', compactedMessageCount: 2, compactedThroughMessageId: 'r1' })
    expect(parseCompactMarker(byId(view, `${COMPACT_SEAM_ID_PREFIX}9`))).toMatchObject({ summary: '第二次(落点靠前)', compactedMessageCount: 1, compactedThroughMessageId: 'u1' })
    expect(view.messages.some((m) => m.id === `${COMPACT_SEAM_ID_PREFIX}12`)).toBe(false)
  })

  it('自动压缩落在一次 run 的中途(落账 seq 在两步之间):折痕按落点摆到上一轮下面,不把这一轮切成两半', () => {
    const session = foldAll('s', [
      ...head(),
      rec(5, 'part/end', { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'text', content: '第一轮答完', startedAt: 1, endedAt: 2 }),
      ended(6),
      rec(7, 'message/user', { id: 'u2', branchId: 'main', content: '第二轮', attachments: [], source: 'user' }),
      rec(8, 'run/start', { runId: 'r2', branchId: 'main', userMessageId: 'u2', origin: { sessionId: 's', messageId: 'u2' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
      rec(9, 'part/end', { runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', content: '先调一下工具', startedAt: 3, endedAt: 4 }),
      rec(10, 'session/compacted', { throughMessageId: 'r1', summary: '前文摘要', by: 'ext:history-compact' }),
      rec(11, 'part/end', { runId: 'r2', requestIndex: 1, partIndex: 0, kind: 'text', content: '接着答', startedAt: 5, endedAt: 6 }),
    ])
    const view = foldedView(session)
    expect(idsOf(view)).toEqual(['u1', 'r1', `${COMPACT_SEAM_ID_PREFIX}10`, 'u2', 'r2'])
    expect(parseCompactMarker(byId(view, `${COMPACT_SEAM_ID_PREFIX}10`))).toMatchObject({ compactedMessageCount: 2, compactedThroughMessageId: 'r1' })
    expect(byId(view, 'r2').contentParts?.map((part) => part.type === 'text' ? part.content : null)).toEqual(['先调一下工具', '接着答'])
  })

  it('再压一次只多一道:前一道还是原来那个对象', () => {
    const once = build(ended(5), rec(6, 'session/compacted', { throughMessageId: 'u1', summary: '第一次', by: 'ext:history-compact' }))
    const before = foldedView(once)
    const twice = fold(fold(once, rec(7, 'message/user', { id: 'u2', branchId: 'main', content: '接着', attachments: [], source: 'user' })), rec(8, 'session/compacted', { throughMessageId: 'u2', summary: '第二次', by: 'ext:history-compact' }))
    const after = foldedView(twice)
    expect(idsOf(after)).toEqual(['u1', `${COMPACT_SEAM_ID_PREFIX}6`, 'r1', 'u2', `${COMPACT_SEAM_ID_PREFIX}8`])
    expect(byId(after, `${COMPACT_SEAM_ID_PREFIX}6`)).toBe(byId(before, `${COMPACT_SEAM_ID_PREFIX}6`))
  })

  it('摘要是一枚引用:先画带大小的占位、进 missingBlobs;到手换全文,只换那一格', () => {
    const ref = { hash: 'd'.repeat(64), bytes: 80_000, mime: 'text/plain' }
    const session = build(ended(5), rec(6, 'session/compacted', { throughMessageId: 'u1', summary: { ref }, by: 'ext:history-compact' }))
    const before = foldedView(session)
    const seamId = `${COMPACT_SEAM_ID_PREFIX}6`
    expect(parseCompactMarker(byId(before, seamId))?.summary).toBe(t('chat.nextBlobPending', { size: formatBytes(80_000) }))
    expect(before.missingBlobs.map((r) => r.hash)).toEqual([ref.hash])
    expect(foldedView(session).messages).toEqual(before.messages)
    expect(byId(foldedView(session), seamId)).toBe(byId(before, seamId))
    const after = foldedView(session, [], { blobs: new Map([[ref.hash, { text: '## 摘要\n长长的' }]]) })
    expect(parseCompactMarker(byId(after, seamId))?.summary).toBe('## 摘要\n长长的')
    expect(after.missingBlobs).toEqual([])
    expect(after.messages[0]).toBe(before.messages[0])
  })
})

describe('folded-view:回合的上下文变化(笔 6b)', () => {
  it('相邻两轮的环境块按 key 做差,挂在后一轮那条用户消息上;第一轮与空的比;没变化不挂', () => {
    const view = foldedView(folded('steering'))
    expect(byId(view, 'm1').turnContext).toEqual({ set: { date: '2026-10-24', mcp: '已连上:notes' } })
    expect(byId(view, 'm3').turnContext).toEqual({ set: { date: '2026-10-25' }, removed: ['mcp'] })
    expect(byId(view, 'm2').turnContext).toBeUndefined()
    const same = foldedView(folded('basic-turn'))
    const twice = foldAll('basic', [
      ...records('basic-turn'),
      rec(20, 'message/user', { id: 'm2', branchId: 'main', content: '再问', attachments: [], source: 'user' }),
      rec(21, 'run/start', { ...(records('basic-turn').find((r) => r.type === 'run/start')!.data as object), runId: 'r2', userMessageId: 'm2' }),
    ])
    expect(byId(foldedView(twice), 'm2').turnContext).toBeUndefined()
    expect(byId(same, 'm1').turnContext).toBeDefined()
  })

  it('身份稳:同一份折账摆两遍是同一个对象;折进一条不相干的记录,带上下文更新的那条消息照旧是那一个', () => {
    const session = folded('steering')
    const a = foldedView(session)
    const b = foldedView(fold(session, rec(30, 'session/renamed', { title: '改名', by: 'user' })))
    expect(byId(b, 'm3')).toBe(byId(a, 'm3'))
    expect(byId(b, 'm1')).toBe(byId(a, 'm1'))
  })
})

describe('folded-view:别的会话推来的通知(笔 6b)', () => {
  it('按 seq 插在消息之间,交成 ledgerNotices:各自说清排在哪条消息之前;谁、哪一种事、原话(文件那一种带附件名);来源是别的会话才可点', () => {
    const view = foldedView(folded('origin-queue-notice'))
    expect(idsOf(view)).toEqual(['m1', 'r1', 'm2', 'r2'])
    const from = 'T1 查超时'
    expect(view.ledgerNotices).toEqual([
      { id: 'n1', beforeMessageId: 'm2', level: 'info', who: t('chat.ledgerNotice.reply', { from }), message: '日志里没有超时', openSessionId: 'thread-t' },
      {
        id: 'n2', beforeMessageId: 'm2', level: 'info',
        who: t('chat.ledgerNotice.file', { from: t('chat.ledgerNotice.someSession') }),
        message: `报告\n${t('chat.ledgerNotice.attachments', { names: 'report.pdf' })}`,
        openSessionId: 'thread-t',
      },
      { id: 'n3', level: 'warn', who: t('chat.ledgerNotice.permission', { from }), message: 'bash {"command":"rm -rf build"}', openSessionId: 'thread-t' },
    ])
  })

  it('来源就是这条会话自己的不可点;没有通知时是同一份空表;折进别的记录,没动的那几条通知对象原样', () => {
    expect(foldedView(folded('basic-turn')).ledgerNotices).toBe(foldedView(folded('steering')).ledgerNotices)
    const own = foldAll('basic', [
      ...records('basic-turn'),
      rec(20, 'notice/posted', { id: 'self', branchId: 'main', kind: 'status', from: { sessionId: 'basic', runId: null, by: 'ext:timer' }, text: '到点了' }),
    ])
    expect(foldedView(own).ledgerNotices[0]).not.toHaveProperty('openSessionId')
    const session = folded('origin-queue-notice')
    const a = foldedView(session).ledgerNotices
    const b = foldedView(fold(session, rec(30, 'session/renamed', { title: '改名', by: 'user' }))).ledgerNotices
    b.forEach((row, i) => expect(row).toBe(a[i]))
  })
})

describe('folded-view:插话(笔 6b)', () => {
  it('「继续」发给 AI 的那句和你自己说的一样画出来', () => {
    const view = foldedView(foldAll('basic', [...records('basic-turn'), rec(20, 'message/user', { id: 'go', branchId: 'main', content: '继续。', attachments: [], source: 'ext:run-resume' })]))
    expect(view.messages.at(-1)).toMatchObject({ id: 'go', role: 'user', content: '继续。' })
  })

  it('插话画在它被并进去的那次请求之前:那一轮按请求号拆段,后面那段 id 是 <runId>#<请求号>;没等到下一次请求的那句按次序画在后面', () => {
    const view = foldedView(folded('steering'))
    expect(idsOf(view)).toEqual(['m1', 'r1', 'm2', 'r1#1', 'm3', 'r2', 'm4', 'm5', 'r2#1', 'm6'])
    expect(byId(view, 'r1').content).toBe('1 2 3')
    expect(byId(view, 'r1#1')).toMatchObject({ role: 'assistant', content: '一 二 三', timestamp: 6005 })
    expect(byId(view, 'r1#1')).not.toHaveProperty('eventSeq')
    expect(byId(view, 'r2').content).toBe('一')
    expect(byId(view, 'r2#1').content).toBe('一……二……')
  })

  it('跑着时:并进来的那句先按次序画在这一轮后面;下一次请求一开,它就落在这次请求之前,在长的是 <runId>#<请求号>,活性按 runId', () => {
    const waiting = foldedView(steeringUpTo(19))
    expect(idsOf(waiting)).toEqual(['m1', 'r1', 'm2', 'r1#1', 'm3', 'r2', 'm4', 'm5'])
    expect(waiting.activeMessageId).toBe('r2')
    const merged = steeringUpTo(20)
    const live: LivePart = { runId: 'r2', requestIndex: 1, partIndex: 0, kind: 'text', text: '一…', seq: 1 }
    const view = foldedView(merged, [live])
    expect(idsOf(view)).toEqual(['m1', 'r1', 'm2', 'r1#1', 'm3', 'r2', 'm4', 'm5', 'r2#1'])
    expect(view).toMatchObject({ activeMessageId: 'r2#1', activeRunId: 'r2' })
    expect(byId(view, 'r2#1')).toMatchObject({ content: '一…', isStreaming: true })
    expect(byId(view, 'r2').isStreaming).toBeUndefined()
    expect(byId(view, 'r2').content).toBe('一')
  })

  it('身份稳:续写那段 id 确定;这一轮又落一条记录时,前面那段的块没动就还是同一个对象', () => {
    const before = steeringUpTo(21)
    const after = fold(before, records('steering').find((r) => r.seq === 22)!)
    const a = foldedView(before)
    const b = foldedView(after)
    expect(byId(b, 'r2')).toBe(byId(a, 'r2'))
    expect(byId(b, 'r1#1')).toBe(byId(a, 'r1#1'))
    expect(byId(b, 'r2#1')).not.toBe(byId(a, 'r2#1'))
    expect(byId(b, 'r2#1').content).toBe('一……二……')
    expect(byId(foldedView(after), 'r2#1')).toBe(byId(b, 'r2#1'))
  })

  it('失败只挂在最后一段:错误卡上是后端原话,前面那段不带', () => {
    const failed = foldAll('steer', [
      ...records('steering').filter((r) => r.seq <= 22),
      rec(23, 'run/end', { runId: 'r2', outcome: 'failed', error: { name: 'Error', message: '后端重启时这一轮没有收场' } }),
    ])
    const view = foldedView(failed)
    expect(byId(view, 'r2#1').errorDetails).toBe('后端重启时这一轮没有收场')
    expect(byId(view, 'r2').errorDetails).toBeUndefined()
  })

  it('第一次请求的读点之前到的(run/start 之后、第一次读账本之前):那一步看到了它,它画在这一轮前面,这一轮不拆、整条是 runId', () => {
    const session = build(
      rec(5, 'message/user', { id: 'u2', branchId: 'main', content: '还有', attachments: [], source: 'user' }),
      rec(6, 'request/recipe', { runId: 'r1', requestIndex: 0, providerId: 'fake', modelId: 'fake-1', systemHash: 's', messages: [], environmentHash: 'e' }),
      rec(7, 'part/end', { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'text', content: '好', startedAt: 1, endedAt: 2 }),
    )
    const view = foldedView(session)
    expect(idsOf(view)).toEqual(['u1', 'u2', 'r1'])
    expect(view.activeMessageId).toBe('r1')
  })
})

describe('folded-view:按契约的分支时间线摆(U55 读点)', () => {
  const readUpTo = (seq: number) => foldAll('steer-read', records('steering-read').filter((r) => r.seq <= seq))

  it('steering-read 金样:每一步排在它的读点之后 —— 读点之后才到的那句画在这一步后面,续写那段是 <runId>#<请求号>', () => {
    const view = foldedView(folded('steering-read'))
    expect(idsOf(view)).toEqual(['m1', 'r1', 'm2', 'r1#1', 'm3', 'r2', 'm4', 'r2#1', 'm5', 'r2#2', 'm6', 'r3', 'm7'])
    expect(byId(view, 'r1').content).toBe('1 2 3')
    expect(byId(view, 'r1#1')).toMatchObject({ content: '一 二 三', timestamp: 7004 })
    expect(byId(view, 'r2#2')).toMatchObject({ content: 'a.ts 有 12 行', timestamp: 7022 })
  })

  it('一步之内工具调用与结果在同一段:插在调用与结果之间落账的那句话不把它们拆开', () => {
    const view = foldedView(folded('steering-read'))
    expect(byId(view, 'r2')).toMatchObject({ content: '我先看看' })
    expect(byId(view, 'r2').toolCalls?.map((call) => [call.id, call.status])).toEqual([['t1', 'completed']])
    expect(byId(view, 'r2#1').toolCalls).toBeUndefined()
  })

  it('跑着时:读点之后到的话先画在这一轮后面;下一步的读点越过它,续写那段接在它后面、在长,前面那两段还是原来那个对象', () => {
    const waiting = readUpTo(24)
    const before = foldedView(waiting)
    expect(idsOf(before)).toEqual(['m1', 'r1', 'm2', 'r1#1', 'm3', 'r2', 'm4', 'r2#1', 'm5'])
    expect(before.activeMessageId).toBe('r2#1')
    const live: LivePart = { runId: 'r2', requestIndex: 2, partIndex: 0, kind: 'text', text: 'a.ts', seq: 1 }
    const after = foldedView(fold(waiting, records('steering-read').find((r) => r.seq === 25)!), [live])
    expect(idsOf(after)).toEqual(['m1', 'r1', 'm2', 'r1#1', 'm3', 'r2', 'm4', 'r2#1', 'm5', 'r2#2'])
    expect(after).toMatchObject({ activeMessageId: 'r2#2', activeRunId: 'r2' })
    expect(byId(after, 'r2#2')).toMatchObject({ content: 'a.ts', isStreaming: true })
    expect(byId(after, 'r2')).toBe(byId(before, 'r2'))
    expect(byId(after, 'm5')).toBe(byId(before, 'm5'))
  })

  it('中止的那一轮:读点之后到的那句画在它后面,这一轮不拆', () => {
    const view = foldedView(folded('steering-read'))
    expect(idsOf(view).slice(-3)).toEqual(['m6', 'r3', 'm7'])
    expect(byId(view, 'r3').content).toBe('好……')
  })
})

describe('folded-view:排队(笔 6b)', () => {
  it('别的会话来的话按契约的分支时间线摆在为它起的那一轮之前(不按账本次序)', () => {
    const view = foldedView(folded('origin-queue-notice'))
    expect(idsOf(view)).toEqual(['m1', 'r1', 'm2', 'r2'])
  })

  it('为它预铸的那一轮还没起:后端的规矩不摆它,屏上照样画,按账本次序跟在最后', () => {
    const session = foldAll('relay', records('origin-queue-notice').filter((r) => r.seq <= 9))
    expect(idsOf(foldedView(session))).toEqual(['m1', 'r1', 'm2'])
    expect(foldedView(session).ledgerNotices.map((n) => [n.id, n.beforeMessageId])).toEqual([['n1', undefined], ['n2', undefined]])
  })
})

describe('folded-view:在屏上的那几轮(笔 10,权限卡只画这几轮的)', () => {
  it('根分支上排出来的轮都在;别的分支上那一轮不在;同一份折账交同一个集合', () => {
    const base = records('tool-and-permission').slice(0, 6)
    const branched = [
      ...base,
      rec(7, 'branch/created', { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'm1' }),
      rec(8, 'run/start', { runId: 'r2', branchId: 'b1', userMessageId: 'm1', providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
      rec(9, 'permission/asked', { runId: 'r2', requestId: 'p2', title: '分支上那一问', effects: ['fs_read'] }),
    ]
    const session = foldAll('tool', branched)
    const view = foldedView(session, [], { branchId: 'main' })
    expect([...view.shownRuns]).toEqual(['r1'])
    expect(foldedView(session, [], { branchId: 'main' }).shownRuns).toBe(view.shownRuns)
    expect(foldedView(folded('basic-turn')).shownRuns.has('r1')).toBe(true)
  })
})


function retried(done = true) {
  const base = records('basic-turn')
  const extra = [
    rec(10, 'branch/created', { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'm1' }),
    rec(11, 'run/start', { runId: 'r2', branchId: 'b1', userMessageId: 'm1', providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
    ...(done
      ? [
          rec(12, 'part/end', { runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', content: '再答一次', startedAt: 5011, endedAt: 5012 }),
          rec(13, 'run/end', { runId: 'r2', outcome: 'completed' }),
        ]
      : []),
  ]
  return foldAll('basic', [...base, ...extra])
}

describe('folded-view:分支(笔 7)', () => {
  it('不点名分支就是当前对话;当前对话在更早处就分走了的那一处,没有哪个版本算「当前」', () => {
    expect(foldedView(retried()).messages.map((m) => m.id)).toEqual(['m1', 'r2'])
    const session = foldAll('basic', [
      ...twoTurns(),
      rec(14, 'branch/created', { branchId: 'late', parentBranchId: 'main', fromMessageId: 'm2' }),
      rec(15, 'branch/created', { branchId: 'early', parentBranchId: 'main', fromMessageId: 'm1' }),
    ])
    const onMain = foldedView(session, [], { branchId: 'main' })
    expect(onMain.messages.find((m) => m.id === 'm1')?.branches).toEqual({ index: 0, ids: ['main', 'early'], current: 1 })
    expect(onMain.messages.find((m) => m.id === 'm2')?.branches).toEqual({ index: 0, ids: ['main', 'late'] })
  })

  it('摆哪条分支就是那条分支链:根分支是原回答,b1 是同一条用户消息 + 重答;分叉那条用户消息挂着「几条、看的第几条」', () => {
    const session = retried()
    const onMain = foldedView(session, [], { branchId: 'main' })
    expect(onMain.messages.map((m) => [m.id, m.content])).toEqual([['m1', '你好'], ['r1', '你好!']])
    expect(onMain.messages[0]?.branches).toEqual({ index: 0, ids: ['main', 'b1'], current: 1 })
    const onB1 = foldedView(session, [], { branchId: 'b1' })
    expect(onB1.messages.map((m) => [m.id, m.content])).toEqual([['m1', '你好'], ['r2', '再答一次']])
    expect(onB1.messages[0]?.branches).toEqual({ index: 1, ids: ['main', 'b1'], current: 1 })
    expect(onB1.messages[1]?.branches).toBeUndefined()
    expect(foldedView(folded('basic-turn')).messages.some((m) => m.branches !== undefined)).toBe(false)
  })

  it('忙不忙、在屏上的轮都按这条分支:b1 上那一轮在跑,看根分支不忙、看 b1 忙;权限卡只画这条分支上的轮', () => {
    const session = retried(false)
    const onMain = foldedView(session, [], { branchId: 'main' })
    expect(onMain.activeMessageId).toBeUndefined()
    expect([...onMain.shownRuns]).toEqual(['r1'])
    const onB1 = foldedView(session, [], { branchId: 'b1' })
    expect(onB1.activeMessageId).toBe('r2')
    expect([...onB1.shownRuns]).toEqual(['r2'])
  })

  it('身份稳定:同一份折账同一条分支交同一批对象;切过去再切回来还是原来那几个(摆放按 (折账, 分支) 记)', () => {
    const session = retried()
    const first = foldedView(session, [], { branchId: 'main' }).messages
    foldedView(session, [], { branchId: 'b1' })
    const again = foldedView(session, [], { branchId: 'main' }).messages
    expect(again[0]).toBe(first[0])
    expect(again[1]).toBe(first[1])
    expect(foldedView(session, [], { branchId: 'b1' }).messages[0]).toBe(foldedView(session, [], { branchId: 'b1' }).messages[0])
  })
})


function finishedWith(finish: string, outcome = 'completed') {
  return foldAll('basic', records('basic-turn').map((r) => {
    if (r.type === 'request/response') return { ...r, data: { ...r.data, finish, usage: { inputTokens: 10, outputTokens: 5, reasoningTokens: 5 } } } as SealedSessionRecord
    if (r.type === 'run/end') return { ...r, data: { ...r.data, outcome } } as SealedSessionRecord
    return r
  }))
}

describe('folded-view:收场通知(10-26)', () => {
  it('一轮正常收场、最后一次请求以输出达到上限收的:回答挂旧形的 stop(output-limit,用量照账本;新后端不记上限,maxTokens 缺席);正常收场、中止的一轮都不挂', () => {
    const cut = foldedView(finishedWith('length')).messages.find((m) => m.id === 'r1')
    expect(cut?.stop).toEqual({ kind: 'output-limit', reason: 'length', outputTokens: 5, reasoningTokens: 5 })
    expect(foldedView(finishedWith('stop')).messages.find((m) => m.id === 'r1')?.stop).toBeUndefined()
    expect(foldedView(finishedWith('length', 'aborted')).messages.find((m) => m.id === 'r1')?.stop).toBeUndefined()
  })
})

function twoTurns() {
  return [
    ...records('basic-turn'),
    rec(10, 'message/user', { id: 'm2', branchId: 'main', content: '第二句', attachments: [], source: 'user' }),
    rec(11, 'run/start', { runId: 'r2', branchId: 'main', userMessageId: 'm2', providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
    rec(12, 'part/end', { runId: 'r2', requestIndex: 0, partIndex: 0, kind: 'text', content: '第二答', startedAt: 5011, endedAt: 5012 }),
    rec(13, 'run/end', { runId: 'r2', outcome: 'completed' }),
  ]
}

function turnOn(seq: number, branchId: string, userId: string, runId: string, text: string, source = 'user') {
  return [
    rec(seq, 'message/user', { id: userId, branchId, content: text, attachments: [], source }),
    rec(seq + 1, 'run/start', { runId, branchId, userMessageId: userId, providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
    rec(seq + 2, 'part/end', { runId, requestIndex: 0, partIndex: 0, kind: 'text', content: `答:${text}`, startedAt: 5000 + seq, endedAt: 5001 + seq }),
    rec(seq + 3, 'run/end', { runId, outcome: 'completed' }),
  ]
}

describe('folded-view:改了再发(10-26)', () => {
  it('起了一轮的用户消息挂 turnStart,分叉点进 forkPoints:第一句是会话开头(null),后面的句子是它前面那条回答', () => {
    const view = foldedView(foldAll('basic', twoTurns()))
    const byId = new Map(view.messages.map((m) => [m.id, m]))
    expect([byId.get('m1')?.turnStart, byId.get('m2')?.turnStart, byId.get('r1')?.turnStart]).toEqual([true, true, undefined])
    expect([...view.forkPoints]).toEqual([['m1', null], ['m2', 'r1']])
  })

  it('改第二句:从 r1 开的分支 e1 上第一句是改过的话;原来那句与改过的那句在这一处是两个版本(原来的在前),两边各看各的', () => {
    const session = foldAll('basic', [
      ...twoTurns(),
      rec(14, 'branch/created', { branchId: 'e1', parentBranchId: 'main', fromMessageId: 'r1' }),
      ...turnOn(15, 'e1', 'm2b', 'r3', '第二句改'),
    ])
    const onMain = foldedView(session, [], { branchId: 'main' })
    expect(onMain.messages.map((m) => m.id)).toEqual(['m1', 'r1', 'm2', 'r2'])
    expect(onMain.messages[2]?.branches).toEqual({ index: 0, ids: ['main', 'e1'], current: 1 })
    expect(onMain.messages[0]?.branches).toBeUndefined()
    const onEdit = foldedView(session, [], { branchId: 'e1' })
    expect(onEdit.messages.map((m) => [m.id, m.content])).toEqual([['m1', '你好'], ['r1', '你好!'], ['m2b', '第二句改'], ['r3', '答:第二句改']])
    expect(onEdit.messages[2]?.branches).toEqual({ index: 1, ids: ['main', 'e1'], current: 1 })
    expect(onEdit.forkPoints.get('m2b')).toBe('r1')
  })

  it('改第一句:从会话开头开(fromMessageId null);同一处的重试也算一个版本,几个版本按开出来的先后', () => {
    const session = foldAll('basic', [
      ...twoTurns(),
      rec(14, 'branch/created', { branchId: 'b1', parentBranchId: 'main', fromMessageId: 'm1' }),
      rec(15, 'run/start', { runId: 'r9', branchId: 'b1', userMessageId: 'm1', providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
      rec(16, 'run/end', { runId: 'r9', outcome: 'completed' }),
      rec(17, 'branch/created', { branchId: 'e1', parentBranchId: 'main', fromMessageId: null }),
      ...turnOn(18, 'e1', 'm1b', 'r3', '你好呀'),
    ])
    expect(foldedView(session, [], { branchId: 'main' }).messages[0]?.branches).toEqual({ index: 0, ids: ['main', 'b1', 'e1'], current: 2 })
    expect(foldedView(session, [], { branchId: 'b1' }).messages[0]?.branches).toEqual({ index: 1, ids: ['main', 'b1', 'e1'], current: 2 })
    const onEdit = foldedView(session, [], { branchId: 'e1' })
    expect(onEdit.messages.map((m) => m.id)).toEqual(['m1b', 'r3'])
    expect(onEdit.messages[0]?.branches).toEqual({ index: 2, ids: ['main', 'b1', 'e1'], current: 2 })
  })

  it('从根分支最后一条开、根分支那一处后面什么都没有的(对比的缺省分叉点):根分支不算一个版本', () => {
    const session = foldAll('basic', [
      ...records('basic-turn'),
      rec(10, 'branch/created', { branchId: 'c1', parentBranchId: 'main', fromMessageId: 'r1', title: 'fake/fake-1' }),
      rec(11, 'branch/created', { branchId: 'c2', parentBranchId: 'main', fromMessageId: 'r1', title: 'fake/fake-counted' }),
      ...turnOn(12, 'c1', 'q1', 'a1', '再问'),
      ...turnOn(16, 'c2', 'q2', 'a2', '再问'),
    ])
    expect(foldedView(session, [], { branchId: 'c2' }).messages[2]?.branches).toEqual({ index: 1, ids: ['c1', 'c2'], current: 1 })
    expect(foldedView(session, [], { branchId: 'main' }).messages.some((m) => m.branches !== undefined)).toBe(false)
  })
})

describe('folded-view:扩展记在账本里的记录(10-26)', () => {
  it('译文挂在那条回答上(ext/translate/result 的 messageId = runId);没有这种记录就没有这一格;同一份折账摆两遍是同一个对象', () => {
    expect(foldedView(folded('basic-turn')).messages.some((m) => m.translation !== undefined)).toBe(false)
    const session = foldAll('basic', [
      ...records('basic-turn'),
      rec(10, 'ext/translate/result', { messageId: 'r1', runId: 'r1', target: 'en', text: 'Hello!' }),
    ])
    const reply = foldedView(session).messages.find((m) => m.id === 'r1')
    expect(reply?.translation).toEqual({ target: 'en', text: 'Hello!' })
    expect(foldedView(session).messages.find((m) => m.id === 'r1')).toBe(reply)
  })

  it('对比卡挂在分叉点之后那一句上(原来那句与各家分支上那句都挂):各家的状态读那条分支上那一轮;收场之后带对比那一段', () => {
    const base = [
      ...twoTurns(),
      rec(14, 'ext/model-compare/started', { jobId: 'j1', fromMessageId: 'r1', models: [{ providerId: 'fake', modelId: 'fake-1' }, { providerId: 'fake', modelId: 'fake-counted' }] }),
      rec(15, 'branch/created', { branchId: 'c1', parentBranchId: 'main', fromMessageId: 'r1', title: 'fake/fake-1' }),
      rec(16, 'branch/created', { branchId: 'c2', parentBranchId: 'main', fromMessageId: 'r1', title: 'fake/fake-counted' }),
      rec(17, 'ext/model-compare/forked', { jobId: 'j1', branchIds: ['c1', 'c2'] }),
      rec(18, 'message/user', { id: 'q1', branchId: 'c1', content: '第二句', attachments: [], source: 'job:j1' }),
      rec(19, 'run/start', { runId: 'a1', branchId: 'c1', userMessageId: 'q1', providerId: 'fake', modelId: 'fake-1', environmentHash: 'e', environment: { blocks: [] } }),
    ]
    const running = foldedView(foldAll('basic', base))
    const slot = running.messages.find((m) => m.id === 'm2')
    expect(slot?.compare).toEqual({
      runs: [{
        jobId: 'j1',
        status: 'running',
        verdict: null,
        entries: [
          { providerId: 'fake', modelId: 'fake-1', branchId: 'c1', status: 'streaming' },
          { providerId: 'fake', modelId: 'fake-counted', branchId: 'c2', status: 'pending' },
        ],
      }],
    })
    expect(slot?.branches).toEqual({ index: 0, ids: ['main', 'c1', 'c2'], current: 0 })
    const done = foldAll('basic', [
      ...base,
      rec(20, 'run/end', { runId: 'a1', outcome: 'completed' }),
      rec(21, 'ext/model-compare/ended', { jobId: 'j1', status: 'completed', verdict: '甲更好。' }),
    ])
    const onC1 = foldedView(done, [], { branchId: 'c1' }).messages.find((m) => m.id === 'q1')
    expect(onC1?.compare).toMatchObject({ runs: [{ status: 'completed', verdict: '甲更好。', entries: [{ status: 'completed' }, { status: 'completed' }] }] })
    expect(foldedView(done).messages.find((m) => m.id === 'm1')?.compare).toBeUndefined()
  })
})

describe('folded-view:扩展在这一轮做了什么', () => {
  const started = (more: Record<string, unknown>) => {
    const opening = head()
    const at = opening.findIndex((record) => record.type === 'run/start')
    return foldAll('s', [...opening.with(at, { ...opening[at], data: { ...(opening[at].data as object), ...more } } as SealedSessionRecord), ended(20)])
  }

  it('换了模型写明用了什么、谁换的、原来是什么;没生效的写明是哪几只;都没有就没有这一格', () => {
    const swapped = replyOf(foldedView(started({ modelSwap: { by: '省钱', instead: { providerId: 'fake', modelId: '贵的' } }, withoutExtensions: ['慢的'] })))
    expect(swapped.extensionMarks).toEqual({ modelSwap: { model: swapped.model, by: '省钱', instead: '贵的' }, inactive: ['慢的'] })
    expect(replyOf(foldedView(started({})))).not.toHaveProperty('extensionMarks')
  })
})

describe('folded-view:服务自己跑过的工具', () => {
  const call = (id: string, toolId: string): FoldedPart => ({ kind: 'tool', requestIndex: 0, id, toolId, args: { command: 'ls' }, ranBy: 'My API', startedAt: 5, endedAt: 6, status: 'done', ok: true, result: { text: '有\n[exit 3]' } })
  const text = (content: string, requestIndex = 0): FoldedPart => ({ kind: 'text', requestIndex, content, truncated: false })
  const drawn = (parts: FoldedPart[], live: LivePart[] = []) => {
    const base = folded('basic-turn').messages.find((m) => m.role === 'assistant')!
    const session = folded('basic-turn')
    const messages = session.messages.map((m) => (m.id === base.id ? { ...base, status: live.length > 0 ? 'streaming' : 'completed', parts } as typeof base : m))
    return anchorMessage(foldedView({ ...session, messages }, live).messages.at(-1)! as never).map((node) => (node.node === 'tool' ? `[${node.call.toolName}]` : 'text' in node ? node.text : node.node))
  }

  it('同一次回答里,工具前后的文字各在各的位置,正在写的那段也是', () => {
    expect(drawn([text('先查'), call('a', 'bash'), call('b', 'exit'), text('再查'), call('c', 'bash'), text('答案'), text('下一次', 1)])).toEqual(['先查', '[bash]', '[exit]', '再查', '[bash]', '答案下一次'])
    expect(drawn([text('先查'), call('a', 'bash')], [{ runId: 'r1', requestIndex: 0, partIndex: 1, kind: 'text', text: '正在写', seq: 1 }])).toEqual(['先查', '[bash]', '正在写'])
  })

  it('不带用时,也不按同名的自带工具解读结果;卡片写明由谁执行', () => {
    const base = folded('basic-turn').messages.find((m) => m.role === 'assistant')!
    const shown = projectFoldedMessage({ ...base, parts: [call('a', 'bash')] } as typeof base).toolCalls![0]
    expect(shown).toMatchObject({ ranBy: 'My API', result: { output: '有\n[exit 3]' } })
    expect(shown).not.toHaveProperty('durationMs')
    expect(shown.result).not.toHaveProperty('metadata')
    expect(resolveToolPresenter(shown).row(shown)).toMatchObject({ name: 'bash', icon: 'Wrench', summary: t('chat.tool.ranBy', { name: 'My API' }) })
  })
})
