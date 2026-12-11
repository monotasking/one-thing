import type { ProjectedToolCall } from '../../model/segments'
import type { ToolPresenter } from '../presenter'
import { partialString } from '../partial-json'
import { baseToolRow, partialToolArgs, truncate } from '../row'
import { argString, toolDetails, toolOutputText } from '../result'
import { domainOf, isWebCall } from '../web-family'

export const webPresenter: ToolPresenter = {
  match: (call) => isWebCall(call),
  drawer: () => 'content',

  row: (call) => {
    const tool = call.toolName || call.toolId
    const query = argString(call, 'query')
    const url = argString(call, 'url')
    const label = tool === 'web_open' ? argString(call, 'title') ?? hostOf(url) : query
    const count = resultCount(call)
    return baseToolRow(call, {
      icon: 'Globe',
      workingLabel: { key: 'chat.tool.working.web' },
      workingCountLabel: { key: 'chat.tool.count.web' },
      workingSummaryLabel: { one: 'chat.tool.summary.web.one', many: 'chat.tool.summary.web.many' },
      ...(label ? { name: truncate(label, 64), title: url ?? query } : {}),
      ...(count !== undefined && call.status === 'completed'
        ? { outcome: { key: 'chat.tool.results', vars: { n: count } } as const }
        : {}),
    })
  },

  partial: (call) => {
    const args = partialToolArgs(call)
    const query = partialString(args, 'query')
    const url = partialString(args, 'url')
    const label = query ?? hostOf(url)
    return {
      icon: 'Globe',
      ...(label ? { name: truncate(label, 64), title: url ?? query } : {}),
    }
  },

  detail: (call) => {
    const items = sourceItemsOf(call)
    if (items.length > 0) return [{ kind: 'sources', items }]
    const source = toolOutputText(call)
    return source === undefined ? [] : [{ kind: 'code', lang: null, source, closed: true }]
  },
}

function sourceItemsOf(call: ProjectedToolCall): { title: string; url: string; domain?: string }[] {
  const details = toolDetails(call)
  if (!details) return []
  const raw: unknown[] = []
  for (const key of ['results', 'pages']) {
    const value = details[key]
    if (Array.isArray(value)) raw.push(...value)
  }
  for (const value of Array.isArray(details.searches) ? details.searches : []) {
    if (value && typeof value === 'object' && Array.isArray((value as { results?: unknown[] }).results)) {
      raw.push(...(value as { results: unknown[] }).results)
    }
  }
  const out: { title: string; url: string; domain?: string }[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as { title?: unknown; url?: unknown; source?: unknown }
    if (typeof row.url !== 'string' || !row.url || seen.has(row.url)) continue
    seen.add(row.url)
    const title = typeof row.title === 'string' && row.title ? row.title : row.url
    const domain = domainOf(row.url) ?? (typeof row.source === 'string' ? row.source : undefined)
    out.push({ title, url: row.url, ...(domain ? { domain } : {}) })
  }
  return out
}

function resultCount(call: ProjectedToolCall): number | undefined {
  const details = toolDetails(call)
  if (!details) return undefined
  for (const key of ['results', 'pages', 'searches']) {
    const value = details[key]
    if (Array.isArray(value)) return value.length
  }
  return undefined
}

function hostOf(url: string | undefined): string | undefined {
  const domain = domainOf(url)
  return domain === undefined ? undefined : truncate(domain, 48)
}
