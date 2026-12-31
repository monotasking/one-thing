import { providedProviderSchema, type ProvidedProvider } from '@onething/contract/extension-models'
import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import type { Clock } from '@onething/backend-next/clock'
import type { ExtensionApi } from './extension-api.js'
import { ExtensionBridge, type ExtensionLine } from './extension-bridge.js'
import type { ExtensionEnd } from './extension-child.js'
import type { ExtensionDefinition } from './extension-host.js'
import { providerFrom, type AskForAnswer } from './extension-offered-provider.js'

export const ON_DEMAND_IDLE_MS = 10 * 60_000
const WAKE_BUDGET_MS = 10_000

export interface OnDemandOptions {
  readonly manifest: ExtensionManifest
  readonly clock: Clock
  readonly open: () => ExtensionLine
  readonly tryFirst: boolean
  readonly onChange: () => void
}

export class OnDemandExtension implements ExtensionDefinition {
  readonly manifest: ExtensionManifest
  readonly ended: Promise<ExtensionEnd>
  private readonly finish: { end: () => void } = { end: () => undefined }
  private api: ExtensionApi | null = null
  private line: ExtensionLine | null = null
  private waking: Promise<ExtensionBridge> | null = null
  private running: ExtensionBridge | null = null
  private leaving: Promise<void> = Promise.resolve()
  private holders = 0
  private cancelRest: () => void = () => undefined
  private closed = false

  constructor(private readonly options: OnDemandOptions) {
    this.manifest = options.manifest
    this.ended = new Promise((resolve) => { this.finish.end = () => { resolve({ reason: '停掉了', asked: true }) } })
  }

  async activate(api: ExtensionApi): Promise<void> {
    const provided: ProvidedProvider = providedProviderSchema.parse(this.manifest.provides?.provider)
    this.api = api
    api.onDispose(() => this.close())
    if (this.options.tryFirst) {
      await this.wake()
      await this.rest()
    }
    const ask: AskForAnswer = async (request, signal, onEvent) => {
      const release = await this.hold()
      try {
        await (await this.wake()).answerModel(request, signal, onEvent)
      } finally {
        release()
      }
    }
    await api.providers.registerWithApiKey({
      providerId: provided.id,
      name: provided.name,
      ...(provided.needsKey ? {} : { ownBaseUrl: true as const }),
      create: (apiKey, { baseUrl }) => providerFrom(provided, apiKey, baseUrl, ask, () => this.hold()),
    })
  }

  isRunning(): boolean {
    return this.running !== null
  }

  async hold(): Promise<() => void> {
    const held = { now: true }
    const release = (): void => {
      if (!held.now) return
      held.now = false
      this.holders -= 1
      if (this.holders === 0) this.restLater()
    }
    this.holders += 1
    this.cancelRest()
    try {
      await this.wake()
      return release
    } catch (err) {
      release()
      throw err
    }
  }

  async close(): Promise<void> {
    this.closed = true
    this.cancelRest()
    if (this.running === null) await this.line?.close()
    await this.waking?.catch(() => undefined)
    await this.rest()
    this.finish.end()
  }

  private wake(): Promise<ExtensionBridge> {
    this.waking ??= this.start()
    return this.waking
  }

  private async start(): Promise<ExtensionBridge> {
    const { api, options: { manifest, clock, open } } = this
    await this.leaving
    if (api === null || this.closed) throw new Error(`扩展 ${manifest.name} 停掉了`)
    const line = open()
    this.line = line
    const bridge = new ExtensionBridge(manifest, api, clock, line)
    try {
      await this.inTime(bridge.start())
    } catch (err) {
      this.waking = null
      this.leaving = bridge.close()
      await this.leaving
      throw new Error(`扩展 ${manifest.name} 没能启动:${err instanceof Error ? err.message : String(err)}`)
    }
    this.running = bridge
    void line.farewell().then((reason) => this.gone(bridge, reason))
    api.sessions.invalidate()
    this.options.onChange()
    return bridge
  }

  private async inTime(starting: Promise<void>): Promise<void> {
    const late: { cancel: () => void } = { cancel: () => undefined }
    const timeout = new Promise<never>((_, reject) => { late.cancel = this.options.clock.setTimeout(() => { reject(new Error(`${WAKE_BUDGET_MS / 1000} 秒还没启动完`)) }, WAKE_BUDGET_MS) })
    try {
      await Promise.race([starting, timeout])
    } finally {
      late.cancel()
    }
  }

  private restLater(): void {
    this.cancelRest()
    if (this.closed) return
    this.cancelRest = this.options.clock.setTimeout(() => {
      if (this.running?.busy() === true) this.restLater()
      else void this.rest()
    }, ON_DEMAND_IDLE_MS)
  }

  private async rest(): Promise<void> {
    const bridge = this.running
    if (bridge === null) return
    this.running = null
    this.waking = null
    this.leaving = bridge.close()
    await this.leaving
    this.options.onChange()
  }

  private async gone(bridge: ExtensionBridge, reason: string): Promise<void> {
    if (this.running !== bridge) return
    this.api?.log.warn('extension ended', { reason })
    await this.rest()
  }
}
