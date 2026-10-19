import { describe, expect, expectTypeOf, it } from 'vitest'
import type { CommandInput, CommandOutput, QueryOutput, SignalPayload } from '../contract-define.js'
import { ALL_CONTRACTS } from '../contract-roster.js'
import { sessionContract, type SessionContract } from '../session.js'

describe('契约', () => {
  it('类型从契约一处派生到两头', () => {
    expectTypeOf<CommandInput<SessionContract, 'send'>>().toEqualTypeOf<{ sessionId: string; text: string; messageId?: string | undefined; attachments?: ({ path: string } | { name: string; mime: string; data: string })[] | undefined; branchId?: string | undefined }>()
    expectTypeOf<CommandOutput<SessionContract, 'send'>>().toEqualTypeOf<{ messageId: string; runId: string; steered: boolean; queued: boolean }>()
    expectTypeOf<QueryOutput<SessionContract, 'inFlight'>>().toMatchTypeOf<null | { runId: string }>()
    expectTypeOf<SignalPayload<SessionContract, 'part.chunk'>>().toHaveProperty('seq')
  })

  it('入参校验在契约里:缺字段、错类型都被挡', () => {
    expect(sessionContract.commands.send.input.safeParse({ sessionId: 's', text: 'hi' }).success).toBe(true)
    expect(sessionContract.commands.send.input.safeParse({ sessionId: '', text: 'hi' }).success).toBe(false)
    expect(sessionContract.commands.send.input.safeParse({ sessionId: 's', text: 'hi', attachments: [{ path: '/a.png' }, { name: 'b.png', mime: 'image/png', data: 'iVBORw0KGgo=' }] }).success).toBe(true)
    expect(sessionContract.commands.send.input.safeParse({ sessionId: 's', text: 'hi', attachments: [{ path: '/a.png', data: 'iVBORw0KGgo=' }] }).success).toBe(false)
    expect(sessionContract.commands.send.input.safeParse({ sessionId: 's', text: 'hi', attachments: [{ name: 'b.png', mime: 'image/png', data: '不是 base64' }] }).success).toBe(false)
    expect(sessionContract.commands.respondPermission.input.safeParse({ sessionId: 's', requestId: 'p', decision: 'maybe' }).success).toBe(false)
  })

  it('名册里契约 id 唯一;每个信号都写了 recover 查询且查询存在;每条命令与查询都有一句说明', () => {
    const ids = ALL_CONTRACTS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const contract of ALL_CONTRACTS) {
      for (const [name, signal] of Object.entries(contract.signals)) {
        expect(signal.recover === null || signal.recover in contract.queries, `${contract.id}.${name}`).toBe(true)
      }
      for (const spec of [...Object.values(contract.commands), ...Object.values(contract.queries)]) expect(spec.description.length).toBeGreaterThan(0)
    }
  })
})
