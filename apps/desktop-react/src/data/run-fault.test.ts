import { describe, expect, it } from 'vitest'
import { resetsAtOf, runFaultOf } from './run-fault'

const kindOf = (message: string) => runFaultOf({ message }).kind

describe('runFaultOf:真实账本里出现过的原文归到哪一类', () => {
  it.each([
    ['opencode 返回 429:429 OpenCode Go usage limit reached (5-hour, resets in 1h 59m). To keep going now, turn on Use balance', 'quota'],
    ['chatgpt 返回 429:subscription_sharing_usage_limit_exceeded:ChatGPT 订阅额度用完了', 'quota'],
    ['deepseek 返回 402:402 Insufficient Balance (request_id: 1)', 'balance'],
    ['claude 返回 400:400 {"error":{"message":"Your credit balance is too low to access the Anthropic API."}}', 'balance'],
    ['Grok request failed (403): You have run out of credits or need a Grok subscription.', 'balance'],
    ['claude 返回 0:Connection error.', 'network'],
    ['fetch failed', 'network'],
    ['terminated', 'network'],
    ['other side closed', 'network'],
    ['deepseek 返回 401:没有配置这家服务商的 API 钥匙', 'key'],
    ['nvidia 返回 401:401 {"status":401,"title":"Unauthorized"}', 'key'],
    ['Authentication Fails, Your api key: ****KKDk is invalid', 'key'],
    ['DeepSeek API error: 400 {"error":{"message":"This model\'s maximum context length is 1048576 tokens. However, you requested 1084813 tokens"}}', 'context'],
    ['Codex stream error: Your input exceeds the context window of this model.', 'context'],
    ['kimi agent loop API error: 429 {"error":{"message":"The engine is currently overloaded, please try again later"}}', 'busy'],
    ['Codex request failed (500)', 'busy'],
    ['nvidia 返回 404:404 {"title":"Not Found"}', 'model'],
    ['gpt-5 这个模型已经不能用了:OpenAI 说没有这个模型', 'model'],
    ['opencode 返回 400:400 Every provider serving this model trains on request data.', 'refused'],
    ['这一轮被打断了', 'interrupted'],
    ['READS_HANDLES_ONLY is not defined', 'other'],
  ])('%s → %s', (message, kind) => {
    expect(kindOf(message)).toBe(kind)
  })

  it('恢复时刻从那一轮收场的时候算起,凑到整分钟再多等一分钟;没写就是没有', () => {
    const at = 1_200_000
    expect(resetsAtOf('(5-hour, resets in 1h 59m)', at)).toBe(at + 120 * 60_000)
    expect(resetsAtOf('(weekly, resets in 2d 19h 55m)', at)).toBe(at + (2 * 24 * 60 + 19 * 60 + 56) * 60_000)
    expect(resetsAtOf('Insufficient Balance', at)).toBeNull()
    expect(runFaultOf({ message: '返回 429:usage limit reached (resets in 5m)', at }).resetsAt).toBe(at + 360_000)
  })

  it('太长的那种带上要了多少、最多多少', () => {
    expect(runFaultOf({ message: "This model's maximum context length is 1048576 tokens. However, you requested 1084813 tokens" }).size).toEqual({ asked: 1084813, limit: 1048576 })
  })
})
