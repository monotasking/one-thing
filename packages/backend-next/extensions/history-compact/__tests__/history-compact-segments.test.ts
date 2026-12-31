import { afterEach, describe, expect, it } from 'vitest'
import { defineExtension as defineOutside, type ModelRequest } from '@onething/extension-sdk'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { historyCompactExtension } from '../history-compact-extension.js'

const worlds: World[] = []
afterEach(async () => { for (const world of worlds.splice(0)) await world.dispose() })

const WINDOWS: Readonly<Record<string, number>> = { large: 1_000_000, small: 128_000 }
const sizeOf = ({ system, messages }: ModelRequest): number => Math.ceil((system.length + JSON.stringify(messages.map(({ content }) => content)).length) / 4)
const saidIn = ({ messages }: ModelRequest): string => messages.flatMap(({ content }) => content.map((part) => (part.kind === 'text' ? part.text : ''))).join('')

async function open() {
  const summaries: ModelRequest[] = []
  const over: string[] = []
  const strict = defineOutside({
    manifest: { id: 'strict', name: 'Strict', version: '1', description: '' },
    activate(api) {
      api.providers.register({
        id: 'strict', name: 'Strict', needsKey: false,
        models: Object.entries(WINDOWS).map(([id, contextWindow]) => ({ id, contextWindow, maxOutputTokens: 8_192 })),
        async *stream(request) {
          const tokens = sizeOf(request)
          if (tokens + (request.params.maxTokens ?? 0) > WINDOWS[request.modelId]) {
            over.push(`${request.purpose} ${tokens}`)
            throw new Error('太长了')
          }
          if (request.purpose === 'history-compact') summaries.push(request)
          yield { type: 'text', text: request.purpose === 'history-compact' ? `摘要${summaries.length}` : '好' }
          yield { type: 'end', finish: 'stop', usage: { inputTokens: tokens, outputTokens: 2 } }
        },
      })
    },
  })
  const world = await buildWorld({ extensions: [historyCompactExtension, strict as never] })
  worlds.push(world)
  const session = await world.sessions.create({ workdir: world.workdir })
  await session.configure({ set: { model: { providerId: 'strict', modelId: 'large' } } })
  const say = async (text: string) => {
    await session.send({ text })
    return session.idle()
  }
  return { session, say, summaries, over }
}

const round = (n: number, chars: number): string => `第${n}轮开头 ${'字词 abc\n'.repeat(chars / 7)} 第${n}轮结尾`

describe('历史一次装不下时分段写摘要', () => {
  it('50 万 token 的历史换到 128K 的模型:分几段依次写,每段都装得下、接着上一段的摘要,内容不丢,压完能接着聊', async () => {
    const { session, say, summaries, over } = await open()
    for (let n = 1; n <= 10; n++) expect((await say(round(n, 200_000)))?.outcome).toBe('completed')
    for (let n = 11; n <= 14; n++) await say(`第${n}轮`)
    expect(summaries).toEqual([])
    await session.configure({ set: { model: { providerId: 'strict', modelId: 'small' } } })
    expect((await say('还在吗'))?.outcome).toBe('completed')
    expect(over).toEqual([])
    expect(summaries.length).toBeGreaterThanOrEqual(5)
    expect(summaries.length).toBeLessThanOrEqual(8)
    const texts = summaries.map(saidIn)
    expect(texts[0]).not.toContain('此前摘要')
    texts.slice(1).forEach((text, index) => { expect(text.startsWith(`此前摘要:\n摘要${index + 1}\n\n`)).toBe(true) })
    for (let n = 1; n <= 10; n++) {
      expect(texts.join('')).toContain(`第${n}轮开头`)
      expect(texts.join('')).toContain(`第${n}轮结尾`)
    }
    expect((await session.records()).filter(({ type }) => type === 'session/compacted')).toMatchObject([{ data: { summary: `[此前对话的摘要]\n摘要${summaries.length}`, by: 'ext:history-compact' } }])
    expect((await say('再聊一句'))?.outcome).toBe('completed')
  }, 60_000)

  it('单独一条就比窗口长:切开,前后都在,表情符号不切坏', async () => {
    const { session, say, summaries, over } = await open()
    await say(`开头${'😀'.repeat(400_000)}结尾`)
    for (let n = 2; n <= 5; n++) await say(`第${n}轮`)
    await session.configure({ set: { model: { providerId: 'strict', modelId: 'small' } } })
    expect((await say('还在吗'))?.outcome).toBe('completed')
    expect(over).toEqual([])
    const texts = summaries.map(saidIn)
    expect(texts.length).toBeGreaterThan(1)
    expect(texts[0]).toContain('开头')
    expect(texts.at(-1)).toContain('结尾')
    expect(texts[1]).toContain('(接着上一段的同一条)')
    expect(texts.join('').match(/😀/gu)).toHaveLength(400_000)
    for (const text of texts) expect(text).not.toMatch(/\p{Surrogate}/u)
  }, 60_000)

  it('中间一段失败:整个不算压成,这一轮停下,什么都不记', async () => {
    const { session, say, summaries } = await open()
    for (let n = 1; n <= 4; n++) await say(round(n, 200_000))
    for (let n = 5; n <= 8; n++) await say(`第${n}轮`)
    await session.configure({ set: { model: { providerId: 'strict', modelId: 'small' } } })
    const push = summaries.push.bind(summaries)
    summaries.push = (...items) => {
      if (summaries.length === 1) throw new Error('断了')
      return push(...items)
    }
    expect((await say('还在吗'))?.outcome).toBe('failed')
    expect((await session.records()).filter(({ type }) => type === 'session/compacted')).toEqual([])
  }, 60_000)
})
