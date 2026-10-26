import type { CompatibleEndpointCard } from '@onething/contract/openai-compatible'
import type { ExtensionApi, SpaceProviderRegistration } from '@onething/backend-next/extension'
import { CompatibleEndpointProvider } from './openai-compatible-provider.js'
import type { CompatibleEndpoint, EndpointPlan } from './openai-compatible-settings.js'

interface RegisteredEndpoint {
  readonly signature: string
  readonly unregister: () => void
}

export class CompatibleEndpoints {
  private readonly registered = new Map<string, RegisteredEndpoint>()
  private readonly registrationProblems = new Map<EndpointPlan, string>()
  private plans: readonly EndpointPlan[] = []
  private settled: Promise<void> = Promise.resolve()
  private closed = false

  constructor(private readonly providers: SpaceProviderRegistration, private readonly log: ExtensionApi['log']) {}

  replace(plans: readonly EndpointPlan[]): Promise<void> {
    this.settled = this.settled.then(() => this.apply(plans)).catch((err: unknown) => { this.log.error('openai-compatible endpoints apply failed', { err }) })
    return this.settled
  }

  async cards(): Promise<CompatibleEndpointCard[]> {
    await this.settled
    return this.plans.map((plan) => {
      const registration = this.registrationProblems.get(plan)
      const problems = registration === undefined ? plan.problems : [...plan.problems, registration]
      return { id: plan.id, name: plan.name, baseUrl: plan.baseUrl, thinkingWire: plan.thinkingWire, models: [...plan.modelIds], problem: problems.length === 0 ? null : problems.join(';') }
    })
  }

  async close(): Promise<void> {
    this.closed = true
    await this.settled
    for (const entry of this.registered.values()) entry.unregister()
    this.registered.clear()
  }

  private async apply(plans: readonly EndpointPlan[]): Promise<void> {
    this.plans = plans
    const wanted = new Map(plans.filter((plan) => plan.endpoint !== null).map((plan) => [plan.id, plan]))
    for (const [id, entry] of [...this.registered.entries()]) {
      if (wanted.get(id)?.signature === entry.signature) continue
      entry.unregister()
      this.registered.delete(id)
    }
    this.registrationProblems.clear()
    for (const plan of plans) {
      if (this.closed) return
      if (plan.endpoint === null) {
        this.log.warn('openai-compatible endpoint skipped', { endpointId: plan.id, problems: plan.problems })
        continue
      }
      if (this.registered.has(plan.id)) continue
      await this.register(plan, plan.endpoint)
    }
  }

  private async register(plan: EndpointPlan, endpoint: CompatibleEndpoint): Promise<void> {
    try {
      const unregister = await this.providers.registerWithApiKey({
        providerId: endpoint.id,
        name: endpoint.name,
        ...(endpoint.apiKeyEnv === null ? {} : { envVar: endpoint.apiKeyEnv }),
        ownBaseUrl: true,
        create: (apiKey) => new CompatibleEndpointProvider(endpoint, apiKey),
      })
      this.registered.set(plan.id, { signature: plan.signature, unregister })
    } catch (err) {
      if (!(err instanceof Error)) throw err
      const problem = `登记不上:${err.message}`
      this.registrationProblems.set(plan, problem)
      this.log.warn('openai-compatible endpoint skipped', { endpointId: plan.id, problems: [problem] })
    }
  }
}
