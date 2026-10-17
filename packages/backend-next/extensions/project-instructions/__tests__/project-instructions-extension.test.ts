import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { PROJECT_INSTRUCTIONS_LIMIT_BYTES, projectInstructionsExtension } from '../project-instructions-extension.js'

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [projectInstructionsExtension] }) })
afterEach(async () => { await world.dispose() })

const systemOf = (requestIndex: number): string => world.fake.requests[requestIndex].system
const withoutToolUsage = (system: string): string => system.replace(/^<tool-usage>\n[\s\S]*?\n<\/tool-usage>(\n\n|$)/, '')

describe('project-instructions 扩展', () => {
  it('根目录 AGENTS.md 全文进系统提示的 project 段;改了文件下一轮系统提示是新内容;删了段就没了;环境块里没有它', async () => {
    await fs.writeFile(path.join(world.workdir, 'AGENTS.md'), '# 规矩\n不许加注释')
    const session = await world.sessions.create({ workdir: world.workdir })
    await waitFor(() => session.environment().promptSystem.some((b) => b.id === 'project'))
    await session.send({ text: '一' })
    await session.idle()
    expect(systemOf(0).startsWith('<tool-usage>\n')).toBe(true)
    expect(withoutToolUsage(systemOf(0))).toBe('<project-instructions>\n# 规矩\n不许加注释\n</project-instructions>')
    expect(world.fake.requests[0].messages.map((m) => m.role)).toEqual(['user'])
    await fs.writeFile(path.join(world.workdir, 'AGENTS.md'), '第二版')
    await waitFor(() => session.environment().promptSystem.find((b) => b.id === 'project')?.text.includes('第二版') === true)
    await session.send({ text: '二' })
    await session.idle()
    expect(withoutToolUsage(systemOf(1))).toBe('<project-instructions>\n第二版\n</project-instructions>')
    await fs.rm(path.join(world.workdir, 'AGENTS.md'))
    await waitFor(() => !session.environment().promptSystem.some((b) => b.id === 'project'))
    await session.send({ text: '三' })
    await session.idle()
    expect(withoutToolUsage(systemOf(2))).toBe('')
  })

  it('没有 AGENTS.md 就读 CLAUDE.md;超过 16KB 截断并说明;两个都没有就没有 project 块', async () => {
    await fs.writeFile(path.join(world.workdir, 'CLAUDE.md'), 'x'.repeat(PROJECT_INSTRUCTIONS_LIMIT_BYTES + 100))
    const session = await world.sessions.create({ workdir: world.workdir })
    await waitFor(() => session.environment().promptSystem.some((b) => b.id === 'project'))
    const block = session.environment().promptSystem.find((b) => b.id === 'project')!
    expect(block.text.replace(/\n<\/project-instructions>$/, '').endsWith(`\n[截断:共 ${PROJECT_INSTRUCTIONS_LIMIT_BYTES + 100} 字节,只给前 ${PROJECT_INSTRUCTIONS_LIMIT_BYTES} 字节]`)).toBe(true)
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
