import { OpenAIChatProvider, ProviderHttpError, positiveNumber, type ListedModel, type ModelInfo, type ProviderCapabilities, type ReasoningReplay } from '@onething/backend-next/extension'

const LMSTUDIO_KEY_WHEN_OPEN = 'lm-studio'

interface LmstudioListedModel {
  readonly type?: string
  readonly key?: string
  readonly max_context_length?: number | null
  readonly loaded_instances?: readonly { readonly config?: { readonly context_length?: number } }[]
  readonly capabilities?: { readonly vision?: boolean; readonly reasoning?: unknown }
}

export class LmstudioProvider extends OpenAIChatProvider {
  readonly id = 'lmstudio'
  readonly capabilities: ProviderCapabilities = { tools: true, reasoning: true, imageOutput: false }
  override readonly modelsInstalledByUser = true

  constructor(private readonly apiKey: string, private readonly fetchImpl?: typeof fetch, baseUrlOverride: string | null = null) {
    super({ baseUrl: 'http://127.0.0.1:1234/v1', baseUrlOverride, apiKey: apiKey === '' ? LMSTUDIO_KEY_WHEN_OPEN : apiKey, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  }

  catalog(): readonly ModelInfo[] {
    return []
  }

  override async listModels(signal: AbortSignal): Promise<readonly ListedModel[]> {
    const address = new URL('/api/v1/models', this.endpoint.current)
    const response = await (this.fetchImpl ?? fetch)(address, { signal, ...(this.apiKey === '' ? {} : { headers: { authorization: `Bearer ${this.apiKey}` } }) }).catch((err: unknown) => {
      if (err instanceof TypeError) throw new ProviderHttpError(this.id, 0, `连不上 ${this.endpoint.current},LM Studio 的本机服务没在运行`)
      throw err
    })
    if (!response.ok) throw new ProviderHttpError(this.id, response.status, await response.text())
    const { models } = await response.json() as { readonly models?: readonly LmstudioListedModel[] }
    return this.listedModelsOf(models ?? [])
  }

  protected override listedModelOf(raw: Readonly<Record<string, unknown>>): ListedModel | null {
    const { type, key, max_context_length: longest, loaded_instances: loaded, capabilities } = raw as LmstudioListedModel
    if (type !== 'llm' || key === undefined) return null
    const contextWindow = positiveNumber(loaded?.[0]?.config?.context_length) ?? positiveNumber(longest)
    return { id: key, ...(contextWindow === undefined ? {} : { contextWindow, maxOutputTokens: contextWindow }), pricePerMillionTokens: { input: 0, output: 0 }, inputs: { image: capabilities?.vision === true, document: false }, thinking: { thinks: capabilities?.reasoning !== undefined } }
  }

  protected override reasoningDelta(delta: Readonly<Record<string, unknown>>): string | null {
    const text = delta.reasoning_content ?? delta.reasoning
    return typeof text === 'string' ? text : null
  }

  protected override reasoningReplay(): ReasoningReplay {
    return 'turn'
  }
}
