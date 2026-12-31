import type { CredentialFault } from '@onething/contract/credentials'
import type { Logger } from '@onething/backend-next/logging'
import { Provider, type ModelInfo, type ProviderCapabilities, type ProviderConfiguration, type ProviderSink, type ToolRanElsewhere, type ProviderStreamRequest, type ProviderStreamResult, type Tokenizer } from '@onething/backend-next/provider'

type ModelList = Parameters<Provider['adoptModelList']>[0]

export interface KeyAttempt {
  readonly credentialId: string | null
  readonly provider: Provider
}

export interface KeyFailoverSource {
  attempts(): Promise<readonly KeyAttempt[]>
  failed(credentialId: string, fault: CredentialFault): Promise<void>
  succeeded(credentialId: string): Promise<void>
}

export class KeyFailoverProvider extends Provider {
  readonly id: string
  readonly capabilities: ProviderCapabilities
  override readonly notForChat: readonly RegExp[]
  override readonly thinkingRules: Provider['thinkingRules']
  override readonly modelsDevProvider: string | null
  override readonly billing: Provider['billing']
  override readonly modelsInstalledByUser: boolean
  private adopted: { readonly list: ModelList } | null = null
  private readonly caughtUp = new WeakMap<Provider, { readonly list: ModelList }>()

  constructor(private readonly template: Provider, private readonly source: KeyFailoverSource, private readonly log: Logger, private readonly configured: () => ProviderConfiguration = () => 'configured') {
    super()
    this.id = template.id
    this.capabilities = template.capabilities
    this.notForChat = template.notForChat
    this.thinkingRules = template.thinkingRules
    this.modelsDevProvider = template.modelsDevProvider
    this.billing = template.billing
    this.modelsInstalledByUser = template.modelsInstalledByUser
  }

  catalog(): readonly ModelInfo[] {
    return this.template.catalog()
  }

  override models(): readonly ModelInfo[] {
    return this.template.models()
  }

  override priceMultiplierAt(modelId: string, time: number): number {
    return this.template.priceMultiplierAt(modelId, time)
  }

  override get endpoint(): Provider['endpoint'] {
    return this.template.endpoint
  }

  override open(signal: AbortSignal): Promise<() => void> {
    return this.template.open(signal)
  }

  override keyMissing(): boolean {
    return this.template.keyMissing()
  }

  override configuration(): ProviderConfiguration {
    return this.configured()
  }

  override listingKey(): string {
    return this.template.listingKey()
  }

  override listModels(signal: AbortSignal): ReturnType<Provider['listModels']> {
    return this.template.listModels(signal)
  }

  override adoptModelList(listed: ModelList): boolean {
    const adopted = { list: listed }
    this.adopted = adopted
    this.caughtUp.set(this.template, adopted)
    return this.template.adoptModelList(listed)
  }

  override tokenizer(modelId: string): Tokenizer | null {
    return this.template.tokenizer(modelId)
  }

  override keyFault(error: unknown): CredentialFault | null {
    return this.template.keyFault(error)
  }

  async streamTurn(request: ProviderStreamRequest, sink: ProviderSink): Promise<ProviderStreamResult> {
    const attempts = await this.source.attempts()
    for (const [index, attempt] of attempts.entries()) {
      this.catchUp(attempt.provider)
      const watched = new WatchedSink(sink)
      try {
        const result = await attempt.provider.streamTurn(request, watched)
        if (attempt.credentialId !== null) await this.source.succeeded(attempt.credentialId)
        return result
      } catch (err) {
        const fault = attempt.credentialId === null ? null : attempt.provider.keyFault(err)
        if (fault === null || attempt.credentialId === null) throw err
        await this.source.failed(attempt.credentialId, fault)
        if (watched.started || request.signal.aborted || index === attempts.length - 1) throw err
        this.log.warn('provider key failed, trying the next one', { providerId: this.id, credentialId: attempt.credentialId, fault, remaining: attempts.length - index - 1 })
      }
    }
    throw new Error(`服务商 ${this.id} 一把能用的钥匙都没有`)
  }

  private catchUp(provider: Provider): void {
    if (this.adopted === null || this.caughtUp.get(provider) === this.adopted) return
    provider.adoptModelList(this.adopted.list)
    this.caughtUp.set(provider, this.adopted)
  }
}

class WatchedSink implements ProviderSink {
  started = false

  constructor(private readonly sink: ProviderSink) {}

  partStart(...args: Parameters<ProviderSink['partStart']>): void {
    this.started = true
    this.sink.partStart(...args)
  }

  chunk(...args: Parameters<ProviderSink['chunk']>): void {
    this.started = true
    this.sink.chunk(...args)
  }

  partEnd(...args: Parameters<ProviderSink['partEnd']>): void {
    this.started = true
    this.sink.partEnd(...args)
  }

  toolRan(tool: ToolRanElsewhere): void {
    this.started = true
    this.sink.toolRan?.(tool)
  }
}
