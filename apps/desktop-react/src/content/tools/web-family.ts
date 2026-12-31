import type { ProjectedToolCall } from '../model/segments'

export const WEB_TOOL_NAMES: ReadonlySet<string> = new Set(['web_search', 'web_open'])

export function isWebToolName(name: string): boolean {
  return WEB_TOOL_NAMES.has(name)
}

export function isWebCall(call: ProjectedToolCall): boolean {
  return call.ranBy === undefined && isWebToolName(call.toolName || call.toolId)
}

export function isSearchCall(call: ProjectedToolCall): boolean {
  return call.ranBy === undefined && (call.toolName || call.toolId) === 'web_search'
}

export function domainOf(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url
  } catch {
    return url
  }
}

export function looksLikeHost(domain: string | undefined): boolean {
  return domain !== undefined && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain)
}
