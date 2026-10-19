import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage, FoldedNotice } from '@onething/contract/session-fold'
import { NOTICE_ATTACHMENT_MAX_BYTES } from '@onething/contract/session-records'
import type { Session } from '../session-commands.js'
import { buildWorld, type World } from './session-world.js'
import { relayCall, relayExtension } from './session-relay-tools.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

interface Delivery {
  readonly text: string
  readonly ok: boolean
  readonly notices: readonly FoldedNotice[]
}

function toolResult(session: Session, toolId: string): { text: string; ok: boolean } {
  const run = session.fold().messages.find((m): m is FoldedAssistantMessage => m.role === 'assistant')
  const part = run?.parts.find((p) => p.kind === 'tool' && p.toolId === toolId)
  if (part?.kind !== 'tool' || part.result === undefined || !('text' in part.result) || typeof part.result.text !== 'string') throw new Error(`${toolId} 没有结果`)
  return { text: part.result.text, ok: part.ok === true }
}

async function deliverFromThread(w: World, name: string, args: Record<string, unknown>, toolId = 'send_file'): Promise<Delivery> {
  const thread = await w.sessions.create({ id: `T-${name}`, workdir: w.workdir })
  const origin = await w.sessions.create({ id: `C-${name}` })
  await origin.send({ text: relayCall('relay_send', { to: thread.id, text: relayCall(toolId, args) }) })
  for (const session of [origin, thread, origin]) await session.idle()
  return { ...toolResult(thread, toolId), notices: origin.fold().notices }
}

describe('核心工具 send_file:把工作目录里的文件交给发起这一轮的人', () => {
  it('工作目录里的普通文件:来源会话里出现一条 file 通知,附件是 realpath、名字、类型与字节数,文字是 caption(不给就是文件名);效果只读,不问人', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    await fs.writeFile(path.join(w.workdir, 'report.md'), '# 报告\n')
    const real = await fs.realpath(path.join(w.workdir, 'report.md'))
    const captioned = await deliverFromThread(w, 'caption', { path: 'report.md', caption: '周报在这' })
    expect(captioned.ok).toBe(true)
    expect(captioned.text).toMatch(/已把 report\.md/)
    expect(captioned.notices.filter((n) => n.kind === 'file')).toEqual([expect.objectContaining({
      kind: 'file', text: '周报在这', from: expect.objectContaining({ sessionId: 'T-caption', by: 'core' }),
      attachments: [{ path: real, name: 'report.md', mime: 'text/markdown', bytes: 9 }],
    })])
    const plain = await deliverFromThread(w, 'plain', { path: 'report.md' })
    expect(plain.notices.filter((n) => n.kind === 'file').map((n) => n.text)).toEqual(['report.md'])
    expect((await (await w.sessions.open('T-plain')).records()).some((r) => r.type === 'permission/asked')).toBe(false)
  }, 20_000)

  it('拒:工作目录之外、符号链接逃出去、超过 20MB、不是普通文件、这一轮是本会话自己发起的;扩展工具直接调 ctx.deliver 也过同一道检查;都不推通知', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    const outside = path.join(w.root, 'secret.txt')
    await fs.writeFile(outside, '机密')
    await fs.symlink(outside, path.join(w.workdir, 'link.txt'))
    const big = path.join(w.workdir, 'big.bin')
    await fs.writeFile(big, '')
    await fs.truncate(big, NOTICE_ATTACHMENT_MAX_BYTES + 1)
    await fs.mkdir(path.join(w.workdir, 'dir'))
    const cases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['outside', { path: '../secret.txt' }, /在工作目录之外/],
      ['symlink', { path: 'link.txt' }, /解析符号链接后在工作目录之外/],
      ['big', { path: 'big.bin' }, /超过 20MB/],
      ['dir', { path: 'dir' }, /不是普通文件/],
    ]
    for (const [name, args, reason] of cases) {
      const delivery = await deliverFromThread(w, name, args)
      expect([name, delivery.ok]).toEqual([name, false])
      expect(delivery.text).toMatch(reason)
      expect(delivery.notices.filter((n) => n.kind === 'file')).toEqual([])
    }
    await fs.writeFile(path.join(w.workdir, 'mine.txt'), '自己的')
    const self = await w.sessions.create({ id: 'T-self', workdir: w.workdir })
    await self.send({ text: relayCall('send_file', { path: 'mine.txt' }) })
    await self.idle()
    expect(toolResult(self, 'send_file')).toEqual({ ok: false, text: expect.stringMatching(/这一轮不是从别的会话发起的,没有人可交/) })
    expect(self.fold().notices).toEqual([])
    const sneaky = await deliverFromThread(w, 'extension', { path: outside }, 'relay_deliver')
    expect(sneaky).toMatchObject({ ok: false, text: expect.stringMatching(/在工作目录之外/) })
    expect(sneaky.notices.filter((n) => n.kind === 'file')).toEqual([])
  }, 20_000)
})
