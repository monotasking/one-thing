import type { FoldedMessage } from '@onething/contract/session-fold'

export function seenTextOf(messages: readonly FoldedMessage[]): string {
  const pieces: string[] = []
  for (const message of messages) {
    if (message.deleted === true) continue
    if (message.role === 'user') {
      if (typeof message.content === 'string') pieces.push(message.content)
      continue
    }
    for (const part of message.parts) {
      if (part.kind !== 'tool' || part.result === undefined) continue
      if ('text' in part.result && typeof part.result.text === 'string') pieces.push(part.result.text)
    }
  }
  return pieces.join('\n')
}

function variantsOf(url: URL): string[] {
  const withoutHash = `${url.origin}${url.pathname}${url.search}`
  const variants = new Set([url.href, withoutHash, withoutHash.replace(/\/$/, '')])
  return [...variants].filter((variant) => variant.length > 0)
}

export function urlSeenIn(seen: string, address: string): boolean {
  const url = URL.parse(address)
  if (url === null) return false
  if (variantsOf(url).some((variant) => seen.includes(variant))) return true
  const bare = url.pathname === '/' && url.search === ''
  return bare && seen.includes(url.host)
}
