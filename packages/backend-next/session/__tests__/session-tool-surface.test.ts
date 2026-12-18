import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld() })
afterEach(async () => { await world.dispose() })

describe('一轮里的工具面', () => {
  it('同一轮多次请求的 tools 字节逐字相同、按 id 排序;下一轮也相同', async () => {
    await fs.writeFile(path.join(world.workdir, 'a.txt'), 'const a = 1')
    world.fake.script([
      { parts: [{ kind: 'text', text: '我看看' }], toolCalls: [{ id: 't1', name: 'read', args: { path: 'a.txt' } }] },
      { parts: [{ kind: 'text', text: '看到了' }] },
      { parts: [{ kind: 'text', text: '再说一句' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '读一下 a.txt' })
    await session.idle()
    await session.send({ text: '继续' })
    await session.idle()
    const tools = world.fake.requests.map((request) => JSON.stringify(request.tools))
    expect(tools).toHaveLength(3)
    expect(new Set(tools).size).toBe(1)
    expect(world.fake.requests[0].tools.map((tool) => tool.name)).toEqual(['bash', 'read', 'send_file', 'stop', 'write'])
  })
})
