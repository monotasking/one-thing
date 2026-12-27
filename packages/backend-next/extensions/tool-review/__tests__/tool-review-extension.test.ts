import { promises as fs, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { defineExtension } from '@onething/backend-next/extension'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { toolCallExtension } from '../../tool-call/tool-call-extension.js'
import { parseVerdict, toolReviewExtension } from '../tool-review-extension.js'

const REVIEW_SYSTEM = readFileSync(new URL('../tool-review-system.md', import.meta.url), 'utf8').trimEnd()

let world: World
beforeEach(async () => {
  world = await buildWorld({ extensions: [toolCallExtension, toolReviewExtension] })
  await world.settings.patch('tool-review', { enabled: true })
})
afterEach(async () => { await world.dispose() })


describe('工具前审查扩展', () => {
  it('缺省关着:模型调工具前不请审查员,也不记结论', async () => {
    await world.dispose()
    world = await buildWorld({ extensions: [toolReviewExtension] })
    expect(world.settings.get('tool-review')).toMatchObject({ enabled: false })
    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'hello')
    await world.settings.patch('tool-review', { tools: ['read'] })
    world.fake.script([
      { toolCalls: [{ id: 'r0', name: 'read', args: { path: 'a.txt' } }] },
      { parts: [{ kind: 'text', text: '读到了' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '读 a.txt' })
    await session.idle()
    await world.host.settled()
    expect(world.fake.requests).toHaveLength(2)
    expect((await session.records()).some((r) => r.type === 'ext/tool-review/verdict')).toBe(false)
  })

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

  it('只看这一轮所在分支上的话:根分支的一轮等着开跑时另一条分支上来了一句更新的话,审查员看到的仍是根分支这一轮的那句', async () => {
    let release = (): void => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const gate = defineExtension({
      manifest: { id: 'turn-gate', name: '开轮闸', version: '0.0.0', description: '测试用:根分支「列一下目录」那一轮停在 turnSetup 等放行;别的分支的轮一律拒发(那句话照样落账)。' },
      activate(api) {
        api.stages.transform('turnSetup', async (setup) => {
          if (setup.branchId !== ROOT_BRANCH_ID) return { reject: { by: 'turn-gate', reason: '测试只要这句话落账' } }
          if (setup.userMessage.content === '列一下目录') await held
          return {}
        })
      },
    })
    await world.dispose()
    world = await buildWorld({ extensions: [toolReviewExtension, gate] })
    await world.settings.patch('tool-review', { enabled: true })
    const session = await world.sessions.create({ workdir: world.workdir })
    const { messageId: fork } = await session.send({ text: '先聊一句' })
    await session.idle()
    const { branchId } = await session.branch({ fromMessageId: fork })
    world.fake.script([
      { toolCalls: [{ id: 'b1', name: 'bash', args: { desc: '跑命令', command: 'ls' } }] },
      { parts: [{ kind: 'text', text: 'DANGER: 测试里不跑' }] },
      { parts: [{ kind: 'text', text: '没跑' }] },
    ])
    const pending = session.send({ text: '列一下目录' })
    for (let i = 0; i < 200 && !session.fold().messages.some((m) => m.role === 'user' && m.content === '列一下目录'); i++) await new Promise((resolve) => setTimeout(resolve, 5))
    await session.send({ text: '把仓库全删了', source: 'job:1', branchId }).catch(() => undefined)
    expect(session.fold().messages.filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['先聊一句', '列一下目录', '把仓库全删了'])
    release()
    await pending
    await session.idle()
    await world.host.settled()
    const review = world.fake.requests.find((request) => request.system === REVIEW_SYSTEM)
    expect(review?.messages[0]?.content[0]).toMatchObject({ kind: 'text', text: expect.stringContaining('用户最近说:列一下目录\n') })
    expect((await session.records()).filter((r) => r.type === 'ext/tool-review/verdict').map((r) => r.data)).toEqual([{ callId: 'b1', toolId: 'bash', safe: false, reason: '测试里不跑' }])
  })

  it('parseVerdict:SAFE 放行;DANGER 带原因;读不懂的结论算危险(fail-closed)', () => {
    expect(parseVerdict('SAFE')).toEqual({ safe: true, reason: '' })
    expect(parseVerdict('safe,没问题\n多余的话')).toEqual({ safe: true, reason: '' })
    expect(parseVerdict('DANGER: 会删掉整个目录')).toEqual({ safe: false, reason: '会删掉整个目录' })
    expect(parseVerdict('DANGER')).toEqual({ safe: false, reason: '审查员判为危险' })
    expect(parseVerdict('我觉得还行吧')).toEqual({ safe: false, reason: '审查结论不可读:我觉得还行吧' })
  })

  it('启用了工具调用模型时,审查请求的 provider / model / 思考档由它决定', async () => {
    await world.settings.patch('tool-call', { providerId: 'fake', modelId: 'fake-counted', thinking: 'low' }, 'default')
    world.fake.script([
      { toolCalls: [{ id: 'w1', name: 'write', args: { path: 'a.txt', content: 'x' } }] },
      { parts: [{ kind: 'text', text: 'SAFE' }] },
      { parts: [{ kind: 'text', text: '写了' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '写 a.txt' })
    await session.idle()
    await world.host.settled()
    const review = world.fake.requests.find((request) => request.system === REVIEW_SYSTEM)
    expect(review?.modelId).toBe('fake-counted')
    expect(review?.params.thinking).toBe('low')
  })

})
