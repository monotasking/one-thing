import { BlockList, isIP } from 'node:net'

export type AddressKind = 'public' | 'proxy-stand-in' | 'internal'

type Subnet = readonly [network: string, prefix: number]

function blockListOf(family: 'ipv4' | 'ipv6', subnets: readonly Subnet[]): BlockList {
  const list = new BlockList()
  for (const [network, prefix] of subnets) list.addSubnet(network, prefix, family)
  return list
}

const PROXY_STAND_IN_V4 = blockListOf('ipv4', [['198.18.0.0', 15]])

const PROXY_STAND_IN_V6 = blockListOf('ipv6', [['2001:2::', 48]])

const INTERNAL_V4 = blockListOf('ipv4', [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
])

const GLOBAL_V6 = blockListOf('ipv6', [['2000::', 3]])

const RESERVED_V6 = blockListOf('ipv6', [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]])

const EMBEDDED_IPV4 = /^(?:::ffff:|64:ff9b::)(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4})$/

const INTERNAL_NAME = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/

export function addressKind(address: string): AddressKind {
  const family = isIP(address)
  if (family === 4) return PROXY_STAND_IN_V4.check(address) ? 'proxy-stand-in' : INTERNAL_V4.check(address) ? 'internal' : 'public'
  if (family !== 6 || address.includes('%')) return 'internal'
  const embedded = embeddedIpv4(address)
  if (embedded !== null) return addressKind(embedded)
  if (PROXY_STAND_IN_V6.check(address, 'ipv6')) return 'proxy-stand-in'
  return GLOBAL_V6.check(address, 'ipv6') && !RESERVED_V6.check(address, 'ipv6') ? 'public' : 'internal'
}

export function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

export function namesInternalHost(url: URL): boolean {
  const host = hostOf(url)
  if (isIP(host) !== 0) return addressKind(host) !== 'public'
  return !host.includes('.') || INTERNAL_NAME.test(host)
}

function embeddedIpv4(address: string): string | null {
  const match = EMBEDDED_IPV4.exec(new URL(`http://[${address}]`).hostname.slice(1, -1))
  if (match === null) return null
  const high = Number.parseInt(match[1] ?? '0', 16)
  const low = Number.parseInt(match[2] ?? '0', 16)
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}
