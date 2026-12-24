import { lookup } from 'node:dns/promises'
import type { LookupAddress } from 'node:dns'
import type { LookupFunction } from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'
import { PageFetchError } from '../../capability-web-fetch.js'
import { addressKind, hostOf, namesInternalHost } from './capability-local-address.js'

export type LookupAll = (hostname: string) => Promise<readonly LookupAddress[]>

export interface PublicWebOptions {
  readonly throughProxy: (url: URL) => boolean
  readonly proxied: typeof fetch
  readonly lookupAll?: LookupAll
}

export interface PublicWeb {
  readonly fetch: typeof fetch
  requirePublic(address: string): Promise<void>
  close(): Promise<void>
}

const systemLookup: LookupAll = (hostname) => lookup(hostname, { all: true })

export function createPublicWeb(options: PublicWebOptions): PublicWeb {
  const lookupAll = options.lookupAll ?? systemLookup
  const agent = new Agent({ connect: { lookup: publicOnlyLookup(lookupAll) } })

  const throughProxy = async (url: URL, init: RequestInit | undefined): Promise<Response> => {
    const addresses = await lookupAll(hostOf(url)).catch(() => [])
    refuseInternal(url, addresses)
    return options.proxied(url, init)
  }

  const publicFetch = async (target: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(target instanceof Request ? target.url : target)
    refuseInternal(url, [])
    if (options.throughProxy(url)) return throughProxy(url, init)
    return await undiciFetch(url, { ...init, dispatcher: agent } as Parameters<typeof undiciFetch>[1]) as unknown as Response
  }

  const requirePublic = async (address: string): Promise<void> => {
    const url = pageUrl(address)
    refuseInternal(url, [])
    const addresses = await lookupAll(hostOf(url)).catch(() => { throw new PageFetchError('unknown-host', { host: hostOf(url) }) })
    refuseInternal(url, addresses)
  }

  return { fetch: publicFetch, requirePublic, close: () => agent.close() }
}

export function pageUrl(address: string, base?: URL): URL {
  const url = URL.parse(address, base?.href)
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '') throw new PageFetchError('bad-url')
  return url
}

function refuseInternal(url: URL, addresses: readonly LookupAddress[]): void {
  if (namesInternalHost(url) || addresses.some(({ address }) => addressKind(address) === 'internal')) throw new PageFetchError('internal-address', { host: hostOf(url) })
}

function publicOnlyLookup(lookupAll: LookupAll): LookupFunction {
  return (hostname, options, callback) => {
    void lookupAll(hostname).then((addresses) => {
      const [first, ...rest] = addresses.filter(({ address }) => addressKind(address) !== 'internal')
      if (first === undefined) callback(new PageFetchError('internal-address', { host: hostname }), '', 0)
      else if (options.all === true) callback(null, [first, ...rest])
      else callback(null, first.address, first.family)
    }, (err: NodeJS.ErrnoException) => { callback(err, '', 0) })
  }
}
