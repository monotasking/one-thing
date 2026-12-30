import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import { createStderrLogger } from '@onething/backend-next/logging'
import { buildWorld, type World } from './session-world.js'

const NOTED = 'session task recompute failed'

interface Stage {
  readonly w: World
  readonly api: ExtensionApi
}

interface Trigger {
  readonly name: string
  readonly touched: string
  prepare?(stage: Stage): Promise<void>
  fire(stage: Stage): Promise<unknown>
}

const TRIGGERS: readonly Trigger[] = [
  { name: '扩展只通知这一个会话', touched: 'S', fire: async ({ api }) => { api.sessions.invalidate('S') } },
  {
    name: '后台命令跑完',
    touched: 'S',
    prepare: async ({ w }) => {
      const session = await w.sessions.open('S')
      await session.configure({ set: { yolo: true } })
      w.fake.script([{ toolCalls: [{ id: 'bg', name: 'bash', args: { command: 'sleep 0.5', wait: 0 } }] }, { parts: [{ kind: 'text', text: '起好了' }] }])
      await session.send({ text: '在后台跑' })
      await session.idle()
      expect(w.calls.facts('S')).toHaveLength(1)
    },
    fire: async ({ w }) => { await until(() => w.calls.facts('S').every((call) => call.state !== 'running'), '后台命令跑完') },
  },
  { name: '在会话里改模型', touched: 'S', fire: async ({ w }) => { await expect((await w.sessions.open('S')).configure({ set: { model: { providerId: 'fake', modelId: 'fake-counted' } } })).rejects.toThrow(/两只扩展都写了/) } },
  { name: '给项目里的线程改名', touched: 'P', fire: async ({ w }) => { await w.sessions.rename('T', '新名字', 'user') } },
  { name: '在有线程的项目里发一句话', touched: 'T', fire: async ({ w }) => { await expect((await w.sessions.open('P')).send({ text: '说话' })).rejects.toThrow(/两只扩展都写了/) } },
]

let world: World | null = null
const loose: unknown[] = []
const catchLoose = (err: unknown): void => { loose.push(err) }

beforeEach(() => {
  loose.length = 0
  process.on('unhandledRejection', catchLoose)
})

afterEach(async () => {
  await world?.dispose()
  world = null
  process.off('unhandledRejection', catchLoose)
})

async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`等不到:${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('两只扩展抢着写同一格:后端不退出', () => {
  it.each(TRIGGERS)('$name:没有漏接的错误(漏一个进程就退出),记一行日志写明是哪个会话;不抢了之后照常聊', async ({ touched, prepare, fire }) => {
    const now = { fighting: false }
    const lines: string[] = []
    const apis: ExtensionApi[] = []
    const writer = (id: string) => defineExtension({
      manifest: { id, name: id, version: '0', description: '' },
      activate: (api) => {
        apis.push(api)
        api.stages.transform('settings', () => (now.fighting ? { executor: id } : {}))
      },
    })
    const w = world = await buildWorld({ extensions: [writer('left'), writer('right')], log: createStderrLogger('test', (line) => { lines.push(line) }) })
    await w.sessions.create({ id: 'P', kind: 'project', workdir: w.workdir })
    await w.sessions.create({ id: 'T', parentSessionId: 'P', title: '旧名字' })
    await w.sessions.create({ id: 'S', workdir: w.workdir })
    const stage = { w, api: apis[0] }
    await prepare?.(stage)
    now.fighting = true
    apis[0].sessions.invalidate()
    await new Promise((resolve) => setTimeout(resolve, 20))
    lines.length = 0
    await fire(stage)
    const noted = (): boolean => lines.some((line) => line.includes(NOTED) && line.includes('ExtensionConflictError') && line.includes(`"sessionId":"${touched}"`))
    await until(() => noted() || loose.length > 0, '日志或漏接的错误')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(loose).toEqual([])
    expect(noted()).toBe(true)
    now.fighting = false
    apis[0].sessions.invalidate()
    for (const id of ['S', 'P']) {
      const session = await w.sessions.open(id)
      await session.send({ text: '接着聊' })
      expect((await session.idle())?.outcome).toBe('completed')
    }
  }, 15_000)
})
