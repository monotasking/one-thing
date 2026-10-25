import type { ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, type ModelInfo, type ProviderCapabilities } from '@onething/backend-next/extension'
import type { CompatibleEndpoint } from './openai-compatible-settings.js'

export const COMPATIBLE_NOT_FOR_CHAT: readonly RegExp[] = [
  /embed/i, /rerank/i, /whisper/i, /\btts\b|-tts\b/i, /\basr\b|-asr\b/i, /transcri/i, /moderation/i, /dall-e/i, /image/i, /flux/i, /stable-diffusion|sdxl/i, /\bbge-/i,
]

export class CompatibleEndpointProvider extends OpenAIChatProvider {
  readonly id: string
  override readonly capabilities: ProviderCapabilities
  override readonly notForChat = COMPATIBLE_NOT_FOR_CHAT

  constructor(private readonly definition: CompatibleEndpoint, apiKey: string, fetchImpl?: typeof fetch) {
    super({ baseUrl: definition.baseUrl, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.id = definition.id
    this.capabilities = { tools: true, reasoning: definition.models.some((model) => model.thinking.levels.some((level) => level !== 'off')), imageOutput: false }
  }

  catalog(): readonly ModelInfo[] {
    return this.definition.models
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    if (this.definition.thinkingWire === 'none') return {}
    return super.thinkingBody(level)
  }
}
