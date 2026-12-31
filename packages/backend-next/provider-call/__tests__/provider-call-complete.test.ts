import { afterEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

describe('辅助模型调用(complete)', () => {
  it('只交回答正文:思考 part 不进 Completion.text', async () => {
    world = await buildWorld()
    world.fake.script([{ parts: [{ kind: 'reasoning', text: '我们需要回答中文标题,不超过24字,只答标题本身' }, { kind: 'text', text: 'Hono 框架简介' }], usage: { inputTokens: 5, outputTokens: 10, reasoningTokens: 6 } }])
    const result = await world.models.complete(
      {
        providerId: 'fake',
        modelId: 'fake-1',
        system: '',
        messages: [{ id: 'm', role: 'user', content: [{ kind: 'text', text: '起个标题' }] }],
        purpose: 'title',
      },
      { sessionId: 's', spaceId: 'default', runId: null, providerId: 'fake', signal: new AbortController().signal, log: world.host as never },
    )
    expect(result.text).toBe('Hono 框架简介')
    expect(result.usage.reasoningTokens).toBeGreaterThan(0)
  })
})
