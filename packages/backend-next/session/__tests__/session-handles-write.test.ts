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

async function writeOwn(w: World, name: string, args: Record<string, unknown>): Promise<Delivery> {
  const session = await w.sessions.create({ id: `S-${name}`, workdir: w.workdir })
  await session.send({ text: relayCall('write', { path: '#0', ...args }) })
  await session.idle()
  return { ...toolResult(session, 'write'), notices: session.fold().notices }
}

describe('write #0 from:把文件放进自己的对话', () => {
  it('工作目录里的普通文件:本会话里出现一条 file 通知,附件是 realpath、名字、类型与字节数,文字是 content(不给就是文件名);不问人', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    await fs.writeFile(path.join(w.workdir, 'report.md'), '# 报告\n')
    const real = await fs.realpath(path.join(w.workdir, 'report.md'))
    const captioned = await writeOwn(w, 'caption', { from: 'report.md', content: '周报在这' })
    expect(captioned.ok).toBe(true)
    expect(captioned.notices.filter((n) => n.kind === 'file')).toEqual([expect.objectContaining({
      kind: 'file', text: '周报在这', from: expect.objectContaining({ sessionId: 'S-caption', by: 'core' }),
      attachments: [{ path: real, name: 'report.md', mime: 'text/markdown', bytes: 9 }],
    })])
    const plain = await writeOwn(w, 'plain', { from: 'report.md' })
    expect(plain.notices.filter((n) => n.kind === 'file').map((n) => n.text)).toEqual(['report.md'])
    expect((await (await w.sessions.open('S-plain')).records()).some((r) => r.type === 'permission/asked')).toBe(false)
  }, 20_000)

  it('拒:只给 content 不给文件、超过 20MB、不是普通文件;都不记通知', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    const big = path.join(w.workdir, 'big.bin')
    await fs.writeFile(big, '')
    await fs.truncate(big, NOTICE_ATTACHMENT_MAX_BYTES + 1)
    await fs.mkdir(path.join(w.workdir, 'dir'))
    const cases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['text-only', { content: '你好' }, /要说的话直接说就行/],
      ['big', { from: 'big.bin' }, /超过 20MB/],
      ['dir', { from: 'dir' }, /不是普通文件/],
    ]
    for (const [name, args, reason] of cases) {
      const delivery = await writeOwn(w, name, args)
      expect([name, delivery.ok]).toEqual([name, false])
      expect(delivery.text).toMatch(reason)
      expect(delivery.notices.filter((n) => n.kind === 'file')).toEqual([])
    }
  }, 20_000)

  it('符号链接:交它指向的真实文件;能不能交和 read 一样按读的范围判,范围里的不问人', async () => {
    const w = world = await buildWorld({ extensions: [relayExtension] })
    const outside = path.join(w.root, 'secret.txt')
    await fs.writeFile(outside, '机密')
    await fs.symlink(outside, path.join(w.workdir, 'link.txt'))
    const delivery = await writeOwn(w, 'link', { from: 'link.txt' })
    expect(delivery.ok).toBe(true)
    expect(delivery.notices.filter((n) => n.kind === 'file').map((n) => n.attachments[0]?.path)).toEqual([await fs.realpath(outside)])
    expect((await (await w.sessions.open('S-link')).records()).some((r) => r.type === 'permission/asked')).toBe(false)
  }, 20_000)
})
