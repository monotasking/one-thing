import { browserPort } from './browser-port'


export function dirRef(path: string): string {
  return `dir:${path}`
}

export async function revealPath(path: string): Promise<string | null> {
  if (!path) return null
  const port = await browserPort()
  const outcome = await port.do(dirRef(path), 'reveal', {})
  switch (outcome.kind) {
    case 'ok':
      return null
    case 'invalid':
      return outcome.message
    case 'denied':
      return outcome.reason
    case 'aborted':
      return outcome.reason ?? null
    case 'failed':
      return outcome.error.message
    default:
      return null
  }
}
