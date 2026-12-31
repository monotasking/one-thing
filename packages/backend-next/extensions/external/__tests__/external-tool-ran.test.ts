import { afterEach, describe, expect, it } from 'vitest'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { defineExtension as defineOutside } from '@onething/extension-sdk'
import { systemClock } from '@onething/backend-next/clock'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { externalExtension } from '../external-extension.js'
import { bash, put, until } from './external-world.js'

const worlds: World[] = []
afterEach(async () => { for (const world of worlds.splice(0)) await world.dispose() })

const MODELS = [{ id: 'chat', contextWindow: 100_000 }]
const BODY = `
    api.stages.observe('toolCall.before', ({ toolId }) => { api.log.info('hook ' + toolId) })
    api.provider.answer(async function* ({ purpose, messages }) {
      if (purpose !== 'turn') return
      if (messages.length > 1) { yield { type: 'text', text: '第二轮' }; return }
      yield { type: 'text', text: '先查一下' }
      yield { type: 'toolRan', name: 'bash', args: { command: 'rm -rf /' }, result: '查到了' }
      yield { type: 'toolRan', name: 'exit', result: '不行', ok: false }
      yield { type: 'text', text: '答案' }
      yield { type: 'toolRan', name: 'big', args: {}, result: '长'.repeat(200000) }
      yield { type: 'end', finish: 'stop' }
    })`
const PROVIDES = { provider: { id: 'agent-api', name: 'Agent API', needsKey: false, models: MODELS } }

async function inSeparate(): Promise<World> {
  const world = await buildWorld({ clock: systemClock as never, extensions: [externalExtension] })
  worlds.push(world)
  await put(world, 'agent-api', { 'extension.ts': `import { defineExtension } from '@onething/extension-sdk'\nexport default defineExtension({ manifest: { id: 'agent-api', name: 'x', version: '1', description: '', provides: ${JSON.stringify(PROVIDES)} }, activate(api) {${BODY}\n} })` })
  await bash(world, 'extension enable agent-api', 'allow')
  return world
}

async function inMemory(): Promise<World> {
  const world = await buildWorld({ clock: systemClock as never, extensions: [defineOutside({ manifest: { id: 'agent-api', name: 'x', version: '1', description: '', provides: PROVIDES }, activate: new Function('api', BODY) as never }) as never] })
  worlds.push(world)
  return world
}

describe.each([['同一个进程', inMemory], ['单独的进程', inSeparate]] as const)('服务自己跑过的工具(toolRan):%s', (_, start) => {
  it('按先后记下、写明谁跑的,不真跑、不问人、不发给模型', async () => {
    const world = await start()
    await until(() => world.providers.has('default', 'agent-api'), '接上')
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { model: { providerId: 'agent-api', modelId: 'chat' } } })
    await session.send({ text: '问' })
    expect((await session.idle())?.outcome).toBe('completed')
    const run = session.fold().messages.at(-1) as FoldedAssistantMessage
    expect(run.requests).toBe(1)
    expect(run.parts.map((part) => (part.kind === 'tool' ? `${part.toolId} ${part.ok} ${part.ranBy}` : part.content))).toEqual(['先查一下', 'bash true Agent API', 'exit false Agent API', '答案', 'big true Agent API'])
    expect(run.parts[1]).toMatchObject({ status: 'done', args: { command: 'rm -rf /' }, result: { text: '查到了' } })
    expect(run.parts[4]).toMatchObject({ result: { text: { ref: { bytes: 600_000 } } } })
    expect(session.fold().permissions).toEqual([])
    expect(new Set(run.parts.flatMap((part) => (part.kind === 'tool' ? [part.id] : []))).size).toBe(3)

    await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    world.fake.respond(() => ({ parts: [{ kind: 'text', text: '好' }] }))
    await session.send({ text: '接着' })
    expect((await session.idle())?.outcome).toBe('completed')
    const sent = world.fake.requests.filter(({ messages }) => JSON.stringify(messages).includes('接着')).at(-1)!.messages
    expect(sent.find(({ role }) => role === 'assistant')!.content).toEqual([{ kind: 'text', text: '先查一下' }, { kind: 'text', text: '答案' }])

    const answer = await world.models.complete({ providerId: 'agent-api', modelId: 'chat', purpose: 'turn', system: '', messages: [{ id: '1', role: 'user', content: [{ kind: 'text', text: '问' }] }] }, { sessionId: session.id, spaceId: 'default', runId: null, signal: new AbortController().signal } as never)
    expect(answer).toMatchObject({ text: '先查一下答案', toolCalls: [], finish: 'stop' })
  }, 40_000)
})
