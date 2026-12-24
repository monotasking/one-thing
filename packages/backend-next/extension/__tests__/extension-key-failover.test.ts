import { describe, expect, it } from 'vitest'
import type { CredentialFault } from '@onething/contract/credentials'
import { noopLogger } from '@onething/backend-next/logging'
import { Provider, ProviderHttpError, type ModelInfo, type ProviderCapabilities, type ProviderSink, type ProviderStreamRequest, type ProviderStreamResult } from '@onething/backend-next/provider'
import { KeyFailoverProvider, type KeyAttempt } from '../extension-key-failover.js'

const MODEL: ModelInfo = { id: 'm1', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: { levels: ['off'], default: 'off' }, inputs: { image: false, document: false } }
const DONE: ProviderStreamResult = { finish: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [] }

type Script = (sink: ProviderSink, request: ProviderStreamRequest) => Promise<ProviderStreamResult>

class Scripted extends Provider {
  readonly id = 'acme'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: false, imageOutput: false }
  calls = 0

  constructor(private readonly script: Script) {
    super()
  }

  catalog(): readonly ModelInfo[] {
    return [MODEL]
  }

  async streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    this.calls += 1
    return this.script(sink, request)
  }
}

const answers = (text: string): Scripted => new Scripted(async (sink) => {
  sink.partStart(0, 'text')
  sink.chunk(0, text)
  sink.partEnd(0, text)
  return DONE
})
const fails = (status: number, body: string, code: string | null = null): Scripted => new Scripted(async () => { throw new ProviderHttpError('acme', status, body, code) })

function harness(attempts: Array<{ id: string | null; provider: Scripted }>) {
  const failed: Array<[string, CredentialFault]> = []
  const succeeded: string[] = []
  const list: KeyAttempt[] = attempts.map((one) => ({ credentialId: one.id, provider: one.provider }))
  const failover = new KeyFailoverProvider(list[0]!.provider, {
    attempts: async () => list,
    failed: async (id, fault) => { failed.push([id, fault]) },
    succeeded: async (id) => { succeeded.push(id) },
  }, noopLogger)
  const seen: string[] = []
  const sink: ProviderSink = { partStart: (i, kind) => seen.push(`start:${i}:${kind}`), chunk: (_i, text) => seen.push(`chunk:${text}`), partEnd: (_i, content) => seen.push(`end:${content}`) }
  const run = (signal: AbortSignal = new AbortController().signal) => failover.streamTurn({ modelId: 'm1', system: '', messages: [], tools: [], params: {}, signal }, sink)
  return { failover, failed, succeeded, seen, run }
}

describe('KeyFailoverProvider:一次请求里按先后换钥匙', () => {
  it.each([
    ['额度用完(429 insufficient_quota)', fails(429, 'You exceeded your current quota', 'insufficient_quota'), 'quota'],
    ['欠费(402)', fails(402, 'Insufficient Balance'), 'quota'],
    ['钥匙无效(401)', fails(401, 'Incorrect API key provided'), 'invalid'],
    ['被拒(403)', fails(403, 'permission denied'), 'forbidden'],
    ['被限流(429)', fails(429, 'Rate limit reached for requests', 'rate_limit_exceeded'), 'rate-limited'],
    ['400 里明说钥匙不对', fails(400, 'API key not valid. Please pass a valid API key.'), 'invalid'],
  ] as const)('%s:换下一把答出来,前一把记下原因,答出来的那一把记成功', async (_label, first, fault) => {
    const second = answers('好')
    const h = harness([{ id: 'k1', provider: first }, { id: 'k2', provider: second }])
    expect(await h.run()).toEqual(DONE)
    expect(h.seen).toEqual(['start:0:text', 'chunk:好', 'end:好'])
    expect(h.failed).toEqual([['k1', fault]])
    expect(h.succeeded).toEqual(['k2'])
  })

  it.each([
    ['服务商出错(503)', fails(503, 'overloaded')],
    ['429 之外的 5xx 也不算(529 overloaded)', fails(529, 'Overloaded')],
    ['连不上(fetch failed)', new Scripted(async () => { throw new TypeError('fetch failed') })],
    ['超时(状态 0 的连接错)', fails(0, 'Request timed out.')],
    ['请求本身不对(400)', fails(400, 'max_tokens is too large')],
  ] as const)('%s:不是钥匙的问题,不换、不记,错原样抛出;第二把没被碰', async (_label, first) => {
    const second = answers('好')
    const h = harness([{ id: 'k1', provider: first }, { id: 'k2', provider: second }])
    await expect(h.run()).rejects.toBeDefined()
    expect([h.failed, h.succeeded, second.calls]).toEqual([[], [], 0])
  })

  it('流已经开始(吐过一个块,哪怕只是工具输入开了头)之后的钥匙错:不换,记下原因,错抛给这一轮', async () => {
    const midway = new Scripted(async (sink) => {
      sink.partStart(0, 'tool_input', { id: 'c1', name: 'read' })
      throw new ProviderHttpError('acme', 429, 'insufficient_quota', 'insufficient_quota')
    })
    const second = answers('好')
    const h = harness([{ id: 'k1', provider: midway }, { id: 'k2', provider: second }])
    await expect(h.run()).rejects.toMatchObject({ status: 429 })
    expect([h.seen, h.failed, second.calls]).toEqual([['start:0:tool_input'], [['k1', 'quota']], 0])
  })

  it('全部失败:每一把都试、都记,抛的是最后一把的错', async () => {
    const h = harness([{ id: 'k1', provider: fails(402, 'pay') }, { id: 'k2', provider: fails(401, 'bad key') }, { id: 'k3', provider: fails(429, 'slow down') }])
    await expect(h.run()).rejects.toMatchObject({ status: 429 })
    expect(h.failed).toEqual([['k1', 'quota'], ['k2', 'invalid'], ['k3', 'rate-limited']])
  })

  it('用户中止了:不换下一把;环境变量那一把(没有凭证 id)出错也不换、不记', async () => {
    const controller = new AbortController()
    const aborting = new Scripted(async () => {
      controller.abort()
      throw new ProviderHttpError('acme', 429, 'insufficient_quota', 'insufficient_quota')
    })
    const second = answers('好')
    const aborted = harness([{ id: 'k1', provider: aborting }, { id: 'k2', provider: second }])
    await expect(aborted.run(controller.signal)).rejects.toMatchObject({ status: 429 })
    expect(second.calls).toBe(0)
    const env = harness([{ id: null, provider: fails(401, 'no key') }, { id: 'k2', provider: answers('好') }])
    await expect(env.run()).rejects.toMatchObject({ status: 401 })
    expect([env.failed, env.succeeded]).toEqual([[], []])
  })

  it('目录与拉回来的型号表照第一把(样板)那一份;后面几把第一次被用上时补上同一份型号表', async () => {
    const first = fails(429, 'insufficient_quota', 'insufficient_quota')
    const second = answers('好')
    const h = harness([{ id: 'k1', provider: first }, { id: 'k2', provider: second }])
    expect(h.failover.models()).toEqual([MODEL])
    expect(h.failover.adoptModelList([{ ...MODEL, id: 'm2' }])).toBe(true)
    expect(h.failover.models().map((model) => model.id)).toEqual(first.models().map((model) => model.id))
    expect(second.models().map((model) => model.id)).toEqual(['m1'])
    await h.run()
    expect(second.models().map((model) => model.id)).toEqual(first.models().map((model) => model.id))
    expect(h.failover.id).toBe('acme')
    expect(h.failover.capabilities).toBe(first.capabilities)
  })
})

describe('KeyFailoverProvider 交出模板的自述', () => {
  it('不给聊天用的 id 规则与按型号认思考档的规则原样照模板交出(模型列表合并时读的是包着的这一层)', () => {
    class Ruled extends Scripted {
      override readonly notForChat = [/embed/]
      override readonly thinkingRules = [{ id: /^m/, thinking: { levels: ['off', 'high'] as const, default: 'high' as const } }]
    }
    const template = new Ruled(async () => DONE)
    const failover = new KeyFailoverProvider(template, { attempts: async () => [], failed: async () => {}, succeeded: async () => {} }, noopLogger)
    expect(failover.notForChat).toBe(template.notForChat)
    expect(failover.thinkingRules).toBe(template.thinkingRules)
  })

  it('时段倍数照模板的答(计费读的是包着的这一层)', () => {
    class Peaked extends Scripted {
      override priceMultiplierAt(_modelId: string, time: number): number {
        return time === 1 ? 2 : 1
      }
    }
    const failover = new KeyFailoverProvider(new Peaked(async () => DONE), { attempts: async () => [], failed: async () => {}, succeeded: async () => {} }, noopLogger)
    expect([failover.priceMultiplierAt('m', 1), failover.priceMultiplierAt('m', 2)]).toEqual([2, 1])
  })
})

