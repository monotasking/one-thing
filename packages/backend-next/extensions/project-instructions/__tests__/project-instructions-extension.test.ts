import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { PROJECT_INSTRUCTIONS_LIMIT_BYTES, projectInstructionsExtension } from '../project-instructions-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [projectInstructionsExtension] }) })
afterEach(async () => { await world.dispose() })

const reminder = (requestIndex: number): string | null => {
  const message = world.fake.requests[requestIndex].messages.filter((m) => m.role === 'system').at(-1)
  return message ? (message.content[0] as { text: string }).text : null
}

describe('project-instructions 扩展', () => {
  it('根目录 AGENTS.md 全文进第一轮;改了文件下一轮只多 project 一行;删了就标 removed', async () => {
    await fs.writeFile(path.join(world.workdir, 'AGENTS.md'), '# 规矩\n不许加注释')
    const session = await world.sessions.create({ workdir: world.workdir })
    await waitFor(() => session.environment().promptTurn.some((b) => b.key === 'project'))
    await session.send({ text: '一' })
    await session.idle()
    expect(reminder(0)).toBe('<system-reminder>\nproject: # 规矩\n不许加注释\n</system-reminder>')
    await fs.writeFile(path.join(world.workdir, 'AGENTS.md'), '第二版')
    await waitFor(() => session.environment().promptTurn.find((b) => b.key === 'project')?.text === '第二版')
    await session.send({ text: '二' })
    await session.idle()
    expect(reminder(1)).toBe('<system-reminder>\nproject: 第二版\n</system-reminder>')
    await fs.rm(path.join(world.workdir, 'AGENTS.md'))
    await waitFor(() => !session.environment().promptTurn.some((b) => b.key === 'project'))
    await session.send({ text: '三' })
    await session.idle()
    expect(reminder(2)).toBe('<system-reminder>\nproject: (removed)\n</system-reminder>')
  })

  it('没有 AGENTS.md 就读 CLAUDE.md;超过 16KB 截断并说明;两个都没有就没有 project 块', async () => {
    await fs.writeFile(path.join(world.workdir, 'CLAUDE.md'), 'x'.repeat(PROJECT_INSTRUCTIONS_LIMIT_BYTES + 100))
    const session = await world.sessions.create({ workdir: world.workdir })
    await waitFor(() => session.environment().promptTurn.some((b) => b.key === 'project'))
    const block = session.environment().promptTurn.find((b) => b.key === 'project')!
    expect(String(block.text).endsWith(`\n[截断:共 ${PROJECT_INSTRUCTIONS_LIMIT_BYTES + 100} 字节,只给前 ${PROJECT_INSTRUCTIONS_LIMIT_BYTES} 字节]`)).toBe(true)
    const bare = await world.sessions.create({ workdir: path.join(world.root, 'empty') })
    await fs.mkdir(path.join(world.root, 'empty'), { recursive: true })
    await bare.send({ text: '一' })
    await bare.idle()
    expect(world.fake.requests[0].messages.map((m) => m.role)).toEqual(['user'])
  })
})

async function waitFor(condition: () => boolean, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}
