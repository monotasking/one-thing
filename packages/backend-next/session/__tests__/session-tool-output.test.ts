import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SIGNAL_BATCH_MS } from '@onething/backend-next/signal'
import { defineExtension } from '@onething/backend-next/extension'
import { Tool, TOOL_OUTPUT_SIGNAL, type ToolOutputSignal } from '@onething/backend-next/toolkit'
import type { Session } from '../session.js'
import { buildWorld, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld() })
afterEach(async () => { await world.dispose() })

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 1000 && !(await condition()); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(await condition()).toBe(true)
}

describe('bash 的实时输出与完整输出文件(bash.md §3–§4)', () => {
  it('§7.2 跑着时原始输出约 16ms 一批经 tool.output 信号按 seq 推出(带会话、轮次、调用 id),全在 toolCall/result 落账之前;信号不落账,最终结果落账', async () => {
    const timeline: string[] = []
    const outputs: ToolOutputSignal[] = []
    world.signals.on<ToolOutputSignal>(TOOL_OUTPUT_SIGNAL, (signal) => { outputs.push(signal); timeline.push(`signal ${signal.seq}`) })
    world.sessions.onAppended(({ record }) => { timeline.push(record.type) })
    world.fake.script([
      { toolCalls: [{ id: 'b1', name: 'bash', args: { command: "printf 'one\\n'; sleep 0.3; printf '\\033[1mtwo\\033[0m\\n'; sleep 0.3; printf 'three\\n'" } }] },
      { parts: [{ kind: 'text', text: '跑完了' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { yolo: true } })
    const ticking = setInterval(() => { world.clock.advance(SIGNAL_BATCH_MS) }, 10)
    try {
      await session.send({ text: '跑一下' })
      expect((await session.idle())?.outcome).toBe('completed')
    } finally {
      clearInterval(ticking)
    }
    const records = await session.records()
    const runId = (records.find((r) => r.type === 'run/start')?.data as { runId: string }).runId
    expect(outputs.length).toBeGreaterThanOrEqual(3)
    expect(outputs.map((o) => o.seq)).toEqual(outputs.map((_, index) => index + 1))
    expect(outputs.every((o) => o.sessionId === session.id && o.runId === runId && o.toolCallId === 'b1')).toBe(true)
    expect(outputs.map((o) => o.text).join('')).toBe('one\r\n\u001b[1mtwo\u001b[0m\r\nthree\r\n')
    expect(timeline.indexOf(`signal ${outputs.length}`)).toBeLessThan(timeline.indexOf('toolCall/result'))
    expect(JSON.stringify(records)).not.toContain('\\r\\n')
    expect(records.find((r) => r.type === 'toolCall/result')?.data).toMatchObject({ id: 'b1', ok: true, result: { text: 'one\ntwo\nthree\n[exit 0]' } })
  })

  it('§7.3 超过 32KB 的结果里给出完整输出的路径,模型接着 read 那个文件不问;会话删除时它的输出目录整个删掉', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const saved = path.join(world.root, 'store', 'sessions', session.id, 'outputs', 'b1.log')
    world.fake.script([
      { toolCalls: [{ id: 'b1', name: 'bash', args: { command: 'seq 1 9000' } }] },
      { toolCalls: [{ id: 'r1', name: 'read', args: { path: saved, offset: 9000 } }] },
      { parts: [{ kind: 'text', text: '看到了' }] },
    ])
    await session.send({ text: '数到九千' })
    await waitFor(() => session.pendingPermissions().length === 1)
    expect(session.pendingPermissions()[0]).toMatchObject({ toolCallId: 'b1', title: 'seq 1 9000' })
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    expect((await session.idle())?.outcome).toBe('completed')
    const records = await session.records()
    expect(records.filter((r) => r.type === 'permission/asked')).toHaveLength(1)
    const results = records.filter((r) => r.type === 'toolCall/result').map((r) => r.data as { id: string; ok: boolean; result: { text: string } })
    expect(results[0].result.text).toContain(`字节;完整输出是 #1,用 read 读,也在 ${saved}]`)
    expect(results[1]).toMatchObject({ id: 'r1', ok: true, result: { text: '9000\t9000\n9001\t[exit 0]\n[第 9000–9001 行,到文件末尾]' } })
    await session.appendMeta({ type: 'session/deleted', data: {} })
    await waitFor(() => fs.access(path.dirname(saved)).then(() => false, () => true))
  })
})

describe('不是 bash 的工具回了大结果(task-model.md §4.2)', () => {
  const DAY_MS = 24 * 60 * 60 * 1000
  const manual = Array.from({ length: 5_000 }, (_, i) => `第 ${i + 1} 节 ${'字'.repeat(24)}`).join('\n')

  class ManualTool extends Tool<Record<string, never>> {
    readonly id = 'manual'
    readonly description = '回一整本手册'
    readonly inputSchema = { type: 'object', properties: {} }
    readonly effects: readonly string[] = []
    parse(): Record<string, never> { return {} }
    run(): Promise<{ text: string }> { return Promise.resolve({ text: manual }) }
  }

  const manualExtension = defineExtension({ manifest: { id: 'manual', name: 'manual', version: '0', description: '登记 manual 工具' }, activate(api) { api.tools.register(new ManualTool()) } })

  async function readResult(session: Session, callId: string, file: string, offset: number): Promise<string> {
    world.fake.script([{ toolCalls: [{ id: callId, name: 'read', args: { path: file, offset } }] }, { parts: [{ kind: 'text', text: '读到了' }] }])
    await session.send({ text: '读' })
    expect((await session.idle())?.outcome).toBe('completed')
    const records = await session.records()
    expect(records.filter((record) => record.type === 'permission/asked')).toEqual([])
    return (records.filter((record) => record.type === 'toolCall/result').at(-1)?.data as { result: { text: string } }).result.text
  }

  async function readWhole(session: Session, file: string, callPrefix: string): Promise<string> {
    const lines: string[] = []
    for (let offset: number | null = 1; offset !== null;) {
      const page: string[] = (await readResult(session, `${callPrefix}-${offset}`, file, offset)).split('\n')
      const footer = page.pop() ?? ''
      lines.push(...page.map((line) => line.slice(line.indexOf('\t') + 1)))
      const next = /offset=(\d+) 继续/.exec(footer)
      offset = next === null ? null : Number(next[1])
    }
    return lines.join('\n')
  }

  it('模型拿到头、尾与路径;按路径一页页读到的与原文逐字相同,一次都不问;后端重启后照样读得到;7 天没读就清掉,再读答已清理;没超 32KB 的结果不留文件', async () => {
    await world.dispose()
    world = await buildWorld({ extensions: [manualExtension] })
    const session = await world.sessions.create({ workdir: world.workdir })
    world.fake.script([{ toolCalls: [{ id: 'm1', name: 'manual', args: {} }] }, { parts: [{ kind: 'text', text: '看完了' }] }])
    await session.send({ text: '拿手册' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(Buffer.byteLength(manual, 'utf8')).toBeGreaterThan(400 * 1024)
    const shown = (world.fake.requests[1].messages.flatMap((message) => message.content).find((part) => part.kind === 'tool_result') as { content: string }).content
    expect(shown.startsWith('第 1 节')).toBe(true)
    expect(shown.endsWith(manual.slice(-1_000))).toBe(true)
    const file = String(/也在 (.+)\]/.exec(shown)?.[1])
    expect(await readWhole(session, file, 'before')).toBe(manual)
    expect(await fs.readdir(path.dirname(file))).toEqual(['m1.log'])

    world = await world.reopen()
    const reopened = await world.sessions.open(session.id)
    expect(await readWhole(reopened, file, 'after')).toBe(manual)

    world = await world.reopen({ offlineMs: 7 * DAY_MS + 1 })
    await waitFor(() => fs.access(file).then(() => false, () => true))
    expect(await readResult(await world.sessions.open(session.id), 'gone', file, 1)).toBe(`${file} 是以前一次工具调用的完整输出,已经清理掉了;还需要就重跑一次`)
  }, 30_000)

  it('别的会话的完整输出不在放行之列:照旧要问', async () => {
    await world.dispose()
    world = await buildWorld({ extensions: [manualExtension] })
    const owner = await world.sessions.create({ workdir: world.workdir })
    world.fake.script([{ toolCalls: [{ id: 'm1', name: 'manual', args: {} }] }, { parts: [{ kind: 'text', text: '看完了' }] }])
    await owner.send({ text: '拿手册' })
    await owner.idle()
    const stranger = await world.sessions.create({ workdir: world.workdir })
    world.fake.script([{ toolCalls: [{ id: 'r1', name: 'read', args: { path: path.join(world.root, 'store', 'sessions', owner.id, 'outputs', 'm1.log') } }] }, { parts: [{ kind: 'text', text: '没读成' }] }])
    await stranger.send({ text: '偷看' })
    await waitFor(() => stranger.pendingPermissions().length === 1)
    stranger.respondPermission(stranger.pendingPermissions()[0].requestId, 'deny')
    await stranger.idle()
  })
})
