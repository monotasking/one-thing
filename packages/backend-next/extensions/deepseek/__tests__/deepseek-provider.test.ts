import { describe, expect, it } from 'vitest'
import { DeepSeekProvider } from '../deepseek-provider.js'

describe('DeepSeekProvider', () => {
  it('两个模型带上下文窗口、输出上限与单价;缓存命中按 prompt_cache_hit_tokens 记', async () => {
    const provider = new DeepSeekProvider('key', async () => new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 5, prompt_cache_hit_tokens: 60, completion_tokens_details: { reasoning_tokens: 2 } } })}\n\ndata: [DONE]\n\n`,
      { status: 200 },
    ))
    expect(provider.models().map((m) => m.id)).toEqual(['deepseek-chat', 'deepseek-reasoner'])
    expect(provider.model('deepseek-chat')?.contextWindow).toBe(128_000)
    const result = await provider.streamTurn({ modelId: 'deepseek-chat', system: '', messages: [], tools: [], params: {}, signal: new AbortController().signal }, { partStart: () => {}, chunk: () => {}, partEnd: () => {} })
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 5, cachedInputTokens: 60, reasoningTokens: 2 })
  })

  it('token 计数按官方公布的比例:一个汉字 0.6、其余字符 0.3', () => {
    const tokenizer = new DeepSeekProvider('key').tokenizer()
    expect(tokenizer.method).toBe('deepseek-char-ratio')
    expect(tokenizer.count('')).toBe(0)
    expect(tokenizer.count('abcdefghij')).toBe(3)
    expect(tokenizer.count('你好世界')).toBe(3)
    expect(tokenizer.count('你好 world')).toBe(Math.ceil(2 * 0.6 + 6 * 0.3))
  })
})
