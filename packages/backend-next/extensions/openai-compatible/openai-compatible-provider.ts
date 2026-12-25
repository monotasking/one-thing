import type { CompatibleThinkingWire } from '@onething/contract/openai-compatible'
import type { ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, type ModelInfo, type ProviderCapabilities, type ReasoningReplay, type ThinkingRule } from '@onething/backend-next/extension'
import { WIRE_THINKING, type CompatibleEndpoint } from './openai-compatible-settings.js'

export const COMPATIBLE_NOT_FOR_CHAT: readonly RegExp[] = [
  /embed/i, /rerank/i, /whisper/i, /\btts\b|-tts\b/i, /\basr\b|-asr\b/i, /transcri/i, /moderation/i, /dall-e/i, /image/i, /flux/i, /stable-diffusion|sdxl/i, /\bbge-/i,
]

const EVERY_MODEL = /^/

const WIRE_BODY: Readonly<Record<Exclude<CompatibleThinkingWire, 'none'>, (level: ThinkingLevel) => Record<string, unknown>>> = {
  reasoning_effort: (level) => (level === 'on' ? {} : { reasoning_effort: level === 'off' ? 'none' : level }),
  enable_thinking: (level) => ({ enable_thinking: level !== 'off' }),
  thinking_type: (level) => ({ thinking: { type: level === 'off' ? 'disabled' : 'enabled' } }),
  chat_template_kwargs: (level) => ({ chat_template_kwargs: { enable_thinking: level !== 'off' } }),
}

export class CompatibleEndpointProvider extends OpenAIChatProvider {
  readonly id: string
  override readonly capabilities: ProviderCapabilities
  override readonly notForChat = COMPATIBLE_NOT_FOR_CHAT
  override readonly billing = 'unpriced'
  override readonly thinkingRules: readonly ThinkingRule[]

  constructor(private readonly definition: CompatibleEndpoint, apiKey: string, fetchImpl?: typeof fetch) {
    super({ baseUrl: definition.baseUrl, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.id = definition.id
    const wireThinking = WIRE_THINKING[definition.thinkingWire]
    this.thinkingRules = wireThinking === null ? [] : [{ id: EVERY_MODEL, thinking: wireThinking }]
    this.capabilities = { tools: true, reasoning: wireThinking !== null || definition.models.some((model) => model.thinking.levels.some((level) => level !== 'off')), imageOutput: false }
  }

  catalog(): readonly ModelInfo[] {
    return this.definition.models
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    const wire = this.definition.thinkingWire
    return wire === 'none' ? {} : WIRE_BODY[wire](level)
  }

  protected override reasoningReplay(): ReasoningReplay {
    const wire = this.definition.thinkingWire
    return wire === 'none' ? 'none' : wire === 'thinking_type' ? 'all' : 'turn'
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    return super.reasoningDelta(delta) ?? (typeof delta.reasoning === 'string' ? delta.reasoning : null)
  }
}
