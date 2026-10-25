import { Agent, Dispatcher, EnvHttpProxyAgent, ProxyAgent, Socks5ProxyAgent } from 'undici'
import type { ProxyRoute } from '@onething/contract/proxy'
import { environmentHasProxy, hostnameOf, routeOf, type EnvironmentProxy } from './proxy-route.js'
import type { ProxySettings } from './proxy-settings.js'

const ENVIRONMENT_ONLY: ProxySettings = { source: 'environment', enabled: false, url: '', bypass: '' }

interface ProxyDispatcher {
  readonly url: string
  readonly dispatcher: Dispatcher
}

export function proxyDispatcherFor(url: string): Dispatcher {
  if (new URL(url).protocol === 'socks5:') return new Agent({ factory: (_origin, options) => new Socks5ProxyAgent(url, options) })
  return new ProxyAgent({ uri: url, proxyTunnel: false })
}

export class ProxyRouter extends Dispatcher {
  private readonly direct = new Agent()
  private readonly environment: Dispatcher
  private settings: ProxySettings = ENVIRONMENT_ONLY
  private proxy: ProxyDispatcher | null = null

  constructor(readonly environmentProxy: EnvironmentProxy) {
    super()
    this.environment = environmentHasProxy(environmentProxy)
      ? new EnvHttpProxyAgent({ httpProxy: environmentProxy.httpProxy, httpsProxy: environmentProxy.httpsProxy, noProxy: environmentProxy.noProxy, proxyTunnel: false })
      : this.direct
  }

  use(settings: ProxySettings): void {
    this.settings = settings
    const url = settings.source === 'settings' && settings.enabled ? settings.url.trim() : null
    if ((this.proxy?.url ?? null) === url) return
    const replaced = this.proxy
    this.proxy = url === null ? null : { url, dispatcher: proxyDispatcherFor(url) }
    if (replaced !== null) void replaced.dispatcher.close()
  }

  routeFor(target: string | URL): ProxyRoute {
    return routeOf(hostnameOf(target), this.settings)
  }

  carriesThroughProxy(target: string | URL): boolean {
    const route = this.routeFor(target)
    return route === 'proxy' || (route === 'environment' && environmentHasProxy(this.environmentProxy))
  }

  override dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
    return this.dispatcherFor(options.origin === undefined ? 'direct' : this.routeFor(options.origin)).dispatch(options, handler)
  }

  override async close(): Promise<void> {
    await Promise.all(this.dispatchers().map((dispatcher) => dispatcher.close()))
  }

  override async destroy(): Promise<void> {
    await Promise.all(this.dispatchers().map((dispatcher) => dispatcher.destroy()))
  }

  private dispatcherFor(route: ProxyRoute): Dispatcher {
    if (route === 'environment') return this.environment
    if (route === 'proxy' && this.proxy !== null) return this.proxy.dispatcher
    return this.direct
  }

  private dispatchers(): Dispatcher[] {
    return [...new Set([this.direct, this.environment, ...(this.proxy === null ? [] : [this.proxy.dispatcher])])]
  }
}
