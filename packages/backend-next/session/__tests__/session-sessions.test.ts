import { promises as fs } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import { buildWorld, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld() })
afterEach(async () => { await world.dispose() })

async function rejection(run: () => Promise<unknown>): Promise<ContractError> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ContractError) return err
    throw err
  }
  throw new Error('没有抛')
}

describe('建会话的种类', () => {
  it('不给 kind 按有没有 workdir 定:有 = coding,没有 = chat;给了就照给的', async () => {
    const coding = await world.sessions.create({ workdir: world.workdir })
    const chat = await world.sessions.create({})
    const explicit = await world.sessions.create({ kind: 'coding', workdir: world.workdir })
    expect(coding.fold().meta).toMatchObject({ kind: 'coding', workdir: world.workdir })
    expect(chat.fold().meta).toMatchObject({ kind: 'chat', workdir: null })
    expect(explicit.fold().meta.kind).toBe('coding')
    expect(world.sessions.list().map((row) => row.meta.kind).sort()).toEqual(['chat', 'coding', 'coding'])
  })

  it('coding 不带 workdir 拒、chat 带 workdir 拒,都是契约错误码;被拒的会话不留目录也不进索引', async () => {
    const noWorkdir = await rejection(() => world.sessions.create({ id: 'rejected-coding', kind: 'coding' }))
    expect(noWorkdir.code).toBe('CODING_WITHOUT_WORKDIR')
    const withWorkdir = await rejection(() => world.sessions.create({ id: 'rejected-chat', kind: 'chat', workdir: world.workdir }))
    expect(withWorkdir.code).toBe('CHAT_WITH_WORKDIR')
    for (const id of ['rejected-coding', 'rejected-chat']) {
      expect(world.sessions.exists(id)).toBe(false)
      await expect(fs.stat(world.storage.pathOf('sessions', id))).rejects.toThrow()
    }
  })
})
