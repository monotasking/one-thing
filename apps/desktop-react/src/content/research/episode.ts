import type {
  ProjectedToolCall,
  ResearchActivity,
  ResearchEpisodeModel,
  ResearchQueryGroup,
  ResearchSource,
  ResearchStep,
  ToolStepModel,
} from '../model/segments'
import { presentToolStep } from '../assemble/present'
import { argString, toolDetails } from '../tools/result'
import { toolTone } from '../tools/status'
import { domainOf, isSearchCall } from '../tools/web-family'


export function presentResearchEpisode(
  calls: readonly ProjectedToolCall[],
): ResearchEpisodeModel {
  const groups: ResearchQueryGroup[] = []
  const steps: ToolStepModel[] = []
  const sources: ResearchSource[] = []
  const trail: ResearchStep[] = []
  const byUrl = new Map<string, ResearchSource>()

  let failed = 0
  let failedSearches = 0
  let durationTotal: number | undefined
  let running = false
  let active: ResearchActivity | undefined

  for (const call of calls) {
    steps.push(presentToolStep(call))
    const tone = toolTone(call.status)
    if (tone === 'bad') {
      failed += 1
      if (isSearchCall(call)) failedSearches += 1
    }
    if (tone === 'busy') {
      running = true
      active = activityOf(call)
    }
    if (call.durationMs !== undefined) durationTotal = (durationTotal ?? 0) + call.durationMs

    if (isSearchCall(call)) collectSearch(call, groups, byUrl, sources, trail)
    else collectOpen(call, groups, byUrl, sources, trail)
  }

  const queries = groups
    .map((group) => group.query)
    .filter((query): query is string => query !== undefined)

  return {
    groups,
    sources,
    queries,
    steps,
    trail,
    openedCount: sources.filter((source) => source.openStatus === 'ok').length,
    failed,
    failedSearches,
    unreadCount: sources.filter((source) => source.openStatus === 'failed').length,
    ...(durationTotal !== undefined ? { durationMs: durationTotal } : {}),
    running,
    ...(active ? { active } : {}),
  }
}

export function researchStep(
  episode: ResearchEpisodeModel,
  callId: string | undefined,
): ToolStepModel | undefined {
  if (!callId) return undefined
  return episode.steps.find((step) => step.row.callId === callId)
}

export function sourceStep(
  episode: ResearchEpisodeModel,
  source: ResearchSource,
): ToolStepModel | undefined {
  return researchStep(episode, source.openCallId) ?? researchStep(episode, source.callId)
}

export function stackDomains(sources: readonly ResearchSource[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const source of sources) {
    if (seen.has(source.domain)) continue
    seen.add(source.domain)
    out.push(source.domain)
  }
  return out
}


function collectSearch(
  call: ProjectedToolCall,
  groups: ResearchQueryGroup[],
  byUrl: Map<string, ResearchSource>,
  sources: ResearchSource[],
  trail: ResearchStep[],
): void {
  const meta = toolDetails(call)
  const searches = recordArray(meta?.searches)
  const status = stepStatus(call)

  if (searches.length > 0) {
    searches.forEach((search, index) => {
      const group = pushGroup(groups, {
        id: `${call.id}#s${index}`,
        query: str(search.query) ?? fallbackQuery(call, meta),
        callId: call.id,
      })
      const results = recordArray(search.results)
      for (const result of results) {
        addResult(group, byUrl, sources, call, result)
      }
      trail.push(searchStep(group, status, num(search.resultCount) ?? results.length))
    })
    return
  }

  const group = pushGroup(groups, {
    id: `${call.id}#s0`,
    query: fallbackQuery(call, meta),
    callId: call.id,
  })
  const results = recordArray(meta?.results)
  for (const result of results) {
    addResult(group, byUrl, sources, call, result)
  }
  trail.push(
    searchStep(group, status, status === 'ok' ? (num(meta?.resultCount) ?? results.length) : undefined),
  )
}

function searchStep(
  group: ResearchQueryGroup,
  status: ResearchStep['status'],
  resultCount: number | undefined,
): ResearchStep {
  return {
    id: group.id,
    kind: 'search',
    status,
    ...(group.query ? { query: group.query } : {}),
    ...(status === 'ok' && resultCount !== undefined ? { resultCount } : {}),
  }
}

function stepStatus(call: ProjectedToolCall): ResearchStep['status'] {
  const tone = toolTone(call.status)
  return tone === 'bad' ? 'failed' : tone === 'ok' ? 'ok' : 'running'
}

function collectOpen(
  call: ProjectedToolCall,
  groups: ResearchQueryGroup[],
  byUrl: Map<string, ResearchSource>,
  sources: ResearchSource[],
  trail: ResearchStep[],
): void {
  const meta = toolDetails(call)
  const page = recordArray(meta?.pages)[0]
  const result = recordArray(meta?.results)[0]

  const url = argString(call, 'url') ?? str(page?.url) ?? str(result?.url) ?? str(meta?.query)
  if (!url) return

  const group = groups[groups.length - 1] ?? unshiftUnattributed(groups)
  const source = addSource(group, byUrl, sources, {
    url,
    callId: call.id,
    title: argString(call, 'title') ?? str(page?.title) ?? str(result?.title),
    ...markedText(str(page?.excerpt) ?? str(page?.description) ?? str(result?.snippet)),
  })

  source.opened = true
  source.openCallId = call.id
  const openStatus = openStatusOf(call, page)
  if (openStatus) source.openStatus = openStatus
  const openedTitle = argString(call, 'title') ?? str(page?.title)
  if (openedTitle) source.title = openedTitle
  const opened = markedText(str(page?.excerpt) ?? str(page?.description))
  if (opened.excerpt) {
    source.excerpt = opened.excerpt
    if (opened.excerptMarks) source.excerptMarks = opened.excerptMarks
    else delete source.excerptMarks
  }

  trail.push({
    id: `${call.id}#open`,
    kind: 'open',
    status: openStatus ?? 'running',
    domain: source.domain,
    ...(source.title ? { title: source.title } : {}),
  })
}

function openStatusOf(
  call: ProjectedToolCall,
  page: Record<string, unknown> | undefined,
): 'ok' | 'failed' | undefined {
  const tone = toolTone(call.status)
  if (tone === 'bad') return 'failed'
  if (page && (page.status === 'failed' || typeof page.error === 'string')) return 'failed'
  return tone === 'ok' ? 'ok' : undefined
}

function addResult(
  group: ResearchQueryGroup,
  byUrl: Map<string, ResearchSource>,
  sources: ResearchSource[],
  call: ProjectedToolCall,
  result: Record<string, unknown>,
): void {
  const url = str(result.url)
  if (!url) return
  addSource(group, byUrl, sources, {
    url,
    callId: call.id,
    title: str(result.title),
    ...markedText(str(result.snippet)),
  })
}

interface SourceInit {
  url: string
  callId: string
  title?: string
  excerpt?: string
  excerptMarks?: ReadonlyArray<readonly [number, number]>
}

function addSource(
  group: ResearchQueryGroup,
  byUrl: Map<string, ResearchSource>,
  sources: ResearchSource[],
  init: SourceInit,
): ResearchSource {
  const existing = byUrl.get(init.url)
  if (existing) {
    if (!existing.title && init.title) existing.title = init.title
    if (!existing.excerpt && init.excerpt) {
      existing.excerpt = init.excerpt
      if (init.excerptMarks) existing.excerptMarks = init.excerptMarks
    }
    return existing
  }
  const source: ResearchSource = {
    id: `${init.callId}#${sources.length}`,
    url: init.url,
    domain: domainOf(init.url) ?? init.url,
    callId: init.callId,
    opened: false,
    ...(init.title ? { title: init.title } : {}),
    ...(init.excerpt ? { excerpt: init.excerpt } : {}),
    ...(init.excerpt && init.excerptMarks ? { excerptMarks: init.excerptMarks } : {}),
  }
  byUrl.set(init.url, source)
  sources.push(source)
  group.sources.push(source)
  return source
}

function pushGroup(
  groups: ResearchQueryGroup[],
  init: { id: string; query?: string; callId: string },
): ResearchQueryGroup {
  const group: ResearchQueryGroup = {
    id: init.id,
    callId: init.callId,
    sources: [],
    ...(init.query ? { query: init.query } : {}),
  }
  groups.push(group)
  return group
}

function unshiftUnattributed(groups: ResearchQueryGroup[]): ResearchQueryGroup {
  const group: ResearchQueryGroup = { id: 'unattributed', sources: [] }
  groups.unshift(group)
  return group
}

function activityOf(call: ProjectedToolCall): ResearchActivity {
  if (isSearchCall(call)) {
    const query = argString(call, 'query') ?? str(toolDetails(call)?.query)
    return { kind: 'search', ...(query ? { query } : {}) }
  }
  const url = argString(call, 'url')
  const domain = domainOf(url)
  const title = argString(call, 'title')
  return { kind: 'open', ...(domain ? { domain } : {}), ...(title ? { title } : {}) }
}

function fallbackQuery(
  call: ProjectedToolCall,
  meta: Record<string, unknown> | undefined,
): string | undefined {
  return str(meta?.query) ?? argString(call, 'query')
}


export function plainText(value: string | undefined): string | undefined {
  return markedText(value).excerpt
}

export function markedText(value: string | undefined): {
  excerpt?: string
  excerptMarks?: ReadonlyArray<readonly [number, number]>
} {
  if (!value) return {}
  const parts: { text: string; hit: boolean }[] = []
  let depth = 0
  for (const token of value.split(/(<[^>]*>)/)) {
    if (token.startsWith('<') && token.endsWith('>')) {
      const tag = /^<\s*(\/?)\s*(b|strong|em|mark)\b/i.exec(token)
      if (tag) depth = Math.max(0, depth + (tag[1] ? -1 : 1))
      continue
    }
    if (token) parts.push({ text: decodeEntities(token), hit: depth > 0 })
  }

  let text = ''
  const marks: [number, number][] = []
  for (const part of parts) {
    let chunk = part.text.replace(/\s+/g, ' ')
    if (chunk.startsWith(' ') && (text === '' || text.endsWith(' '))) chunk = chunk.slice(1)
    if (!chunk) continue
    if (part.hit) {
      const lead = chunk.length - chunk.trimStart().length
      const core = chunk.trim()
      if (core) {
        const start = text.length + lead
        const last = marks[marks.length - 1]
        if (last && last[1] === start) last[1] = start + core.length
        else marks.push([start, start + core.length])
      }
    }
    text += chunk
  }
  const trimmed = text.trimEnd()
  if (!trimmed) return {}
  const kept = marks
    .map(([start, end]) => [start, Math.min(end, trimmed.length)] as [number, number])
    .filter(([start, end]) => end > start)
  return { excerpt: trimmed, ...(kept.length > 0 ? { excerptMarks: kept } : {}) }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function recordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item): item is Record<string, unknown> =>
      typeof item === 'object' && item !== null && !Array.isArray(item),
  )
}
