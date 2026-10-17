import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { parseVerdict, toolReviewExtension } from '../tool-review-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [toolReviewExtension] }) })
afterEach(async () => { await world.dispose() })


describe('工具前审查扩展', () => {
  it('审查员答 DANGER:工具被否决、没执行、结论落账、权限卡没出;答 SAFE:照常执行;设置外的工具不审', async () => {
    world.fake.script([
      { toolCalls: [{ id: 'w1', name: 'write', args: { path: 'danger.txt', content: 'x' } }] },
      { parts: [{ kind: 'text', text: 'DANGER: 覆盖了用户没要求动的文件' }] },
      { parts: [{ kind: 'text', text: '没写' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '随便写点' })
    await session.idle()
    await world.host.settled()
    const reply = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
    const part = reply?.parts.find((p) => p.kind === 'tool')
    expect(part).toMatchObject({ kind: 'tool', status: 'done', ok: false, decision: 'deny' })
    expect(part?.kind === 'tool' && part.result && 'text' in part.result ? part.result.text : '').toMatch(/ext:tool-review.*覆盖了用户没要求动的文件/)
    await expect(fs.stat(path.join(world.workdir, 'danger.txt'))).rejects.toThrow()
    expect((await session.records()).filter((r) => r.type === 'ext/tool-review/verdict').map((r) => r.data)).toEqual([{ callId: 'w1', toolId: 'write', safe: false, reason: '覆盖了用户没要求动的文件' }])
    expect((await session.records()).some((r) => r.type === 'permission/asked')).toBe(false)
    const review = world.fake.requests[1]
    expect(review?.messages[0]?.content[0]).toMatchObject({ kind: 'text', text: expect.stringContaining('用户最近说:随便写点') })

    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'hello')
    await world.settings.patch('tool-review', { tools: ['read', 'write'] })
    world.fake.script([
      { toolCalls: [{ id: 'r1', name: 'read', args: { path: 'a.txt' } }] },
      { parts: [{ kind: 'text', text: 'SAFE' }] },
      { parts: [{ kind: 'text', text: '读到了' }] },
    ])
    const second = await world.sessions.create({ workdir: world.workdir })
    await second.send({ text: '读 a.txt' })
    await second.idle()
    await world.host.settled()
    const readPart = (second.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant'))?.parts.find((p) => p.kind === 'tool')
    expect(readPart).toMatchObject({ kind: 'tool', status: 'done', ok: true })
    expect((await second.records()).filter((r) => r.type === 'ext/tool-review/verdict').map((r) => r.data)).toEqual([{ callId: 'r1', toolId: 'read', safe: true, reason: '' }])

    await world.settings.patch('tool-review', { tools: ['bash'] })
    world.fake.script([
      { toolCalls: [{ id: 'r2', name: 'read', args: { path: 'a.txt' } }] },
      { parts: [{ kind: 'text', text: '又读到了' }] },
    ])
    const third = await world.sessions.create({ workdir: world.workdir })
    const requestsBefore = world.fake.requests.length
    await third.send({ text: '再读' })
    await third.idle()
    await world.host.settled()
    expect(world.fake.requests.length - requestsBefore).toBe(2)
    expect((await third.records()).some((r) => r.type === 'ext/tool-review/verdict')).toBe(false)
  })

  it('parseVerdict:SAFE 放行;DANGER 带原因;读不懂的结论算危险(fail-closed)', () => {
    expect(parseVerdict('SAFE')).toEqual({ safe: true, reason: '' })
    expect(parseVerdict('safe,没问题\n多余的话')).toEqual({ safe: true, reason: '' })
    expect(parseVerdict('DANGER: 会删掉整个目录')).toEqual({ safe: false, reason: '会删掉整个目录' })
    expect(parseVerdict('DANGER')).toEqual({ safe: false, reason: '审查员判为危险' })
    expect(parseVerdict('我觉得还行吧')).toEqual({ safe: false, reason: '审查结论不可读:我觉得还行吧' })
  })
})
