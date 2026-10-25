import type { ProxyRoute, ProxyState } from '@onething/contract/proxy'
import type { ProxySettings } from './proxy-settings.js'

export interface EnvironmentProxy {
  readonly httpProxy: string
  readonly httpsProxy: string
  readonly noProxy: string
}

type Environment = Readonly<Record<string, string | undefined>>

const IPV4_LOOPBACK = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/

const IPV4_MAPPED_LOOPBACK = /^::ffff:(127\.\d{1,3}\.\d{1,3}\.\d{1,3}|7f[0-9a-f]{2}:[0-9a-f]{1,4})$/

export function environmentProxyOf(env: Environment): EnvironmentProxy {
  const read = (name: string): string => env[name] ?? env[name.toUpperCase()] ?? ''
  return { httpProxy: read('http_proxy'), httpsProxy: read('https_proxy'), noProxy: read('no_proxy') }
}

export function environmentHasProxy(environment: EnvironmentProxy): boolean {
  return environment.httpProxy.length > 0 || environment.httpsProxy.length > 0
}

export function proxyStateOf(settings: ProxySettings, environment: EnvironmentProxy): ProxyState {
  if (settings.source === 'settings') return { source: 'settings', enabled: settings.enabled, url: settings.url, bypass: settings.bypass }
  const url = environment.httpsProxy || environment.httpProxy
  return { source: 'environment', enabled: url.length > 0, url, bypass: environment.noProxy }
}

export function hostnameOf(target: string | URL): string {
  const hostname = (typeof target === 'string' ? new URL(target) : target).hostname.toLowerCase()
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

export function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '::1' || IPV4_LOOPBACK.test(hostname) || IPV4_MAPPED_LOOPBACK.test(hostname)
}

export function bypassRulesOf(text: string): string[] {
  return text.split(/[;,]/).map((rule) => rule.trim().toLowerCase()).filter((rule) => rule.length > 0)
}

export function bypassRuleMatches(hostname: string, rule: string): boolean {
  if (rule === '*') return true
  if (rule === '<local>') return !hostname.includes('.')
  if (rule.startsWith('*.')) return hostname.endsWith(rule.slice(1))
  if (rule.startsWith('.')) return hostname === rule.slice(1) || hostname.endsWith(rule)
  if (rule.endsWith('*')) return hostname.startsWith(rule.slice(0, -1))
  return hostname === (rule.startsWith('[') && rule.endsWith(']') ? rule.slice(1, -1) : rule)
}

export function routeOf(hostname: string, settings: ProxySettings): ProxyRoute {
  if (isLoopbackHost(hostname)) return 'direct'
  if (settings.source === 'environment') return 'environment'
  if (!settings.enabled) return 'direct'
  return bypassRulesOf(settings.bypass).some((rule) => bypassRuleMatches(hostname, rule)) ? 'direct' : 'proxy'
}
