import { NO_THINKING, OpenAIChatProvider, type ApiKeySource, type ModelInfo, type ProviderCapabilities } from '@onething/backend-next/extension'

export const FAKE_OAUTH_PROVIDER_ID = 'fake-oauth'

export class FakeOAuthProvider extends OpenAIChatProvider {
  readonly id = FAKE_OAUTH_PROVIDER_ID
  override readonly capabilities: ProviderCapabilities = { tools: true, reasoning: false, imageOutput: false }

  constructor(issuer: string, access: ApiKeySource, fetchImpl?: typeof fetch) {
    super({ baseUrl: `${issuer}/v1`, apiKey: access, maxRetries: 0, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return [{ id: 'fake-oauth-m1', contextWindow: 8_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 0, output: 0 }, thinking: NO_THINKING, inputs: { image: false, document: false } }]
  }
}
