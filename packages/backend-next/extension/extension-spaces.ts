import type { Logger } from '@onething/backend-next/logging'

export type SpaceDisposer = () => void | Promise<void>

export type SpaceVisit = (spaceId: string, onDispose: (dispose: SpaceDisposer) => void) => void | Promise<void>

export interface SpaceSubscription {
  readonly settled: Promise<void>
  off(): Promise<void>
}

interface SpaceScope {
  closed: boolean
  readonly disposers: SpaceDisposer[]
}

interface Subscriber {
  readonly owner: string
  readonly visit: SpaceVisit
  readonly scopes: Map<string, SpaceScope>
}

export interface ExtensionSpaceScopesOptions {
  readonly log: Logger
}

export class ExtensionSpaceScopes {
  private readonly open = new Set<string>()
  private readonly subscribers = new Set<Subscriber>()

  constructor(private readonly options: ExtensionSpaceScopesOptions) {}

  each(owner: string, visit: SpaceVisit): SpaceSubscription {
    const subscriber: Subscriber = { owner, visit, scopes: new Map() }
    this.subscribers.add(subscriber)
    const visits: Promise<void>[] = []
    try {
      for (const spaceId of this.open) visits.push(this.enter(subscriber, spaceId))
    } catch (err) {
      void this.leave(subscriber)
      throw err
    }
    return { settled: Promise.all(visits).then(() => undefined), off: () => this.leave(subscriber) }
  }

  async openSpace(spaceId: string): Promise<void> {
    if (this.open.has(spaceId)) return
    this.open.add(spaceId)
    await Promise.all([...this.subscribers].map(async (subscriber) => {
      try {
        await this.enter(subscriber, spaceId)
      } catch (err) {
        this.options.log.warn('extension space visit failed', { ext: subscriber.owner, spaceId, err })
      }
    }))
  }

  async closeSpace(spaceId: string): Promise<void> {
    this.open.delete(spaceId)
    await settleAll([...this.subscribers].map((subscriber) => this.exit(subscriber, spaceId)))
  }

  private enter(subscriber: Subscriber, spaceId: string): Promise<void> {
    const scope: SpaceScope = { closed: false, disposers: [] }
    subscriber.scopes.set(spaceId, scope)
    const visited = subscriber.visit(spaceId, (dispose) => {
      if (scope.closed) void this.run(subscriber, spaceId, dispose)
      else scope.disposers.push(dispose)
    })
    return Promise.resolve(visited)
  }

  private exit(subscriber: Subscriber, spaceId: string): Promise<void> {
    const scope = subscriber.scopes.get(spaceId)
    if (scope === undefined) return Promise.resolve()
    subscriber.scopes.delete(spaceId)
    scope.closed = true
    return settleAll(scope.disposers.splice(0).reverse().map((dispose) => this.run(subscriber, spaceId, dispose)))
  }

  private leave(subscriber: Subscriber): Promise<void> {
    if (!this.subscribers.delete(subscriber)) return Promise.resolve()
    return settleAll([...subscriber.scopes.keys()].map((spaceId) => this.exit(subscriber, spaceId)))
  }

  private run(subscriber: Subscriber, spaceId: string, dispose: SpaceDisposer): Promise<void> {
    const warn = (err: unknown): void => { this.options.log.warn('extension space dispose failed', { ext: subscriber.owner, spaceId, err }) }
    try {
      return Promise.resolve(dispose()).catch(warn)
    } catch (err) {
      warn(err)
      return Promise.resolve()
    }
  }
}

function settleAll(runs: readonly Promise<void>[]): Promise<void> {
  return Promise.all(runs).then(() => undefined)
}
