import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SIGNAL_BATCH_MS } from '@onething/backend-next/signal'
import { TOOL_OUTPUT_SIGNAL, type ToolOutputSignal } from '@onething/backend-next/toolkit'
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
    await session.setYolo(true)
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

  it('§7.3 超过 32KB 的结果里给出完整输出的路径,模型接着 read 那个文件不问;会话删除时它的临时目录整个删掉', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    const saved = path.join(world.root, 'tool-scratch', session.id, 'b1.log')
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
    expect(results[0].result.text).toContain(`字节,完整输出在 ${saved}]`)
    expect(results[1]).toMatchObject({ id: 'r1', ok: true, result: { text: '9000\t9000\n9001\t[exit 0]\n[第 9000–9001 行,到文件末尾]' } })
    await session.appendMeta({ type: 'session/deleted', data: {} })
    await waitFor(() => fs.access(path.dirname(saved)).then(() => false, () => true))
  })
})
