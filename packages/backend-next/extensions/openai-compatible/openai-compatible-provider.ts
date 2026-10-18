import type { ThinkingLevel } from '@onething/contract/stages'
import { OpenAIChatProvider, type ModelInfo, type ProviderCapabilities } from '@onething/backend-next/extension'
import type { CompatibleEndpoint } from './openai-compatible-settings.js'

export class CompatibleEndpointProvider extends OpenAIChatProvider {
  readonly id: string
  override readonly capabilities: ProviderCapabilities

  constructor(private readonly endpoint: CompatibleEndpoint, apiKey: string, fetchImpl?: typeof fetch) {
    super({ baseUrl: endpoint.baseUrl, apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    this.id = endpoint.id
    this.capabilities = { tools: true, reasoning: endpoint.models.some((model) => model.thinking.levels.some((level) => level !== 'off')), imageOutput: false }
  }

  models(): readonly ModelInfo[] {
    return this.endpoint.models
  }

  protected override thinkingBody(level: ThinkingLevel): Record<string, unknown> {
    if (this.endpoint.thinkingWire === 'none') return {}
    return super.thinkingBody(level)
  }
}
