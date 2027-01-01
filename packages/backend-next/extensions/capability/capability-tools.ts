import type { ToolResultData } from '@onething/contract/stages'
import { READS_ANYTHING, Tool, ToolArgsError, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'
import type { CapabilityPorts } from './capability-types.js'
import type { CapabilityRegistry } from './capability-registry.js'
import { selectionOf, type CapabilitySettings } from './capability-settings.js'
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from './capability-web-search.js'
import { firstPage, type PageFailure } from './capability-first-page.js'
import { PageShelf, type PagedPage } from './capability-page-parts.js'
import type { WebFetchProvider } from './capability-web-fetch.js'
import type { SeenLog } from './capability-seen.js'

export interface CapabilityToolDeps {
  readonly registry: CapabilityRegistry
  readonly ports: CapabilityPorts
  readonly settings: (spaceId: string) => CapabilitySettings
  readonly now: () => number
  /** 交回去的结果另记一份(一次性 run 没有账本,agent 浏览器照它判来源规则)。 */
  readonly seen?: SeenLog
}

interface WebSearchArgs {
  readonly query: string
  readonly count?: number
  readonly needContent?: boolean
}

export class CapabilityWebSearchTool extends Tool<WebSearchArgs> {
  readonly id = 'web_search'
  readonly textFile = 'capability-tool-web-search.md'
  readonly inputSchema = {
    type: 'object',
    properties: {
      query: { type: 'string' },
      count: { type: 'number' },
      needContent: { type: 'boolean' },
    },
    required: ['query'],
  }

  constructor(private readonly deps: CapabilityToolDeps) {
    super()
  }

  parse(args: unknown): WebSearchArgs {
    const query = this.requireString(args, 'query')
    const count = this.optionalNumber(args, 'count')
    if (count !== undefined && (count < 1 || count > 50)) throw new ToolArgsError(this.id, 'count 要在 1 到 50 之间')
    return {
      query,
      ...(count !== undefined ? { count } : {}),
      ...(this.flag(args, 'needContent') ? { needContent: true } : {}),
    }
  }

  override touches(): Promise<ToolTouches> {
    return Promise.resolve(READS_ANYTHING)
  }

  async run(args: WebSearchArgs, ctx: ToolContext): Promise<ToolResultData> {
    const resolved = await this.deps.registry.resolve<WebSearchProvider>({
      capabilityId: 'web_search',
      spaceId: ctx.spaceId,
      ports: gatedPorts(this.deps.ports, ctx),
      selection: selectionOf(this.deps.settings(ctx.spaceId).webSearch),
    })
    const request: WebSearchRequest = {
      query: args.query,
      ...(args.count !== undefined ? { count: args.count } : {}),
      ...(args.needContent !== undefined ? { needContent: args.needContent } : {}),
      signal: ctx.signal,
    }
    const results = await resolved.impl.search(request)
    const text = renderSearchResults(results)
    this.deps.seen?.note(ctx.sessionId, text)
    return { text }
  }
}

interface WebFetchArgs {
  readonly url: string
  readonly part: number
}

const UNTRUSTED_END = /<\s*\/\s*(?=untrusted-content)/gi

const SOURCE_LIMIT_CHARS = 500

export class CapabilityWebFetchTool extends Tool<WebFetchArgs> {
  readonly id = 'web_fetch'
  readonly textFile = 'capability-tool-web-fetch.md'
  readonly inputSchema = {
    type: 'object',
    properties: { url: { type: 'string' }, part: { type: 'number' } },
    required: ['url'],
  }

  private readonly shelf: PageShelf

  constructor(private readonly deps: CapabilityToolDeps) {
    super()
    this.shelf = new PageShelf(deps.now)
  }

  parse(args: unknown): WebFetchArgs {
    const part = this.optionalNumber(args, 'part') ?? 1
    if (!Number.isInteger(part) || part < 1) throw this.argsError('part 要是从 1 数的整数')
    return { url: this.requireString(args, 'url'), part }
  }

  override touches(): Promise<ToolTouches> {
    return Promise.resolve(READS_ANYTHING)
  }

  async run({ url, part }: WebFetchArgs, ctx: ToolContext): Promise<ToolResultData> {
    const kept = part > 1 ? this.shelf.find(ctx.sessionId, url) : null
    if (kept !== null) return { text: this.noted(this.partText(kept, part, ctx), ctx) }
    const sources = await this.deps.registry.resolveAll<WebFetchProvider>({
      capabilityId: 'web_fetch',
      spaceId: ctx.spaceId,
      ports: gatedPorts(this.deps.ports, ctx),
      selection: selectionOf(this.deps.settings(ctx.spaceId).webFetch),
    })
    const found = await firstPage(sources.map(({ provider, impl }) => ({ providerId: provider.providerId, impl })), { url, signal: ctx.signal })
    if (found.failures.length > 0) ctx.log.info('page source failed', { outcome: found.kind, failures: found.failures.map(({ providerId, error }) => `${providerId}:${error.problem}`) })
    if (found.kind === 'none') throw new Error(failureText(found.failures, ctx))
    const text = this.noted(this.partText(this.shelf.put(ctx.sessionId, url, found.page), part, ctx), ctx)
    return { text: found.kind === 'partial' ? `${text}\n${ctx.text('result partial')}` : text }
  }

  private noted(text: string, ctx: ToolContext): string {
    this.deps.seen?.note(ctx.sessionId, text)
    return text
  }

  private partText({ page, parts }: PagedPage, part: number, ctx: ToolContext): string {
    const total = parts.length
    const body = parts[part - 1]
    if (body === undefined) throw new Error(ctx.text('result beyond', { url: page.url, part, total }))
    const title = part === 1 && page.title ? `# ${page.title}\n\n` : ''
    const lines = [
      `<untrusted-content source="${page.url.slice(0, SOURCE_LIMIT_CHARS).replace(/["<>]/g, encodeURIComponent)}">`,
      ctx.text('result untrusted'),
      '',
      `${title}${body}`.replace(UNTRUSTED_END, '<\\/').trimEnd(),
      '</untrusted-content>',
    ]
    if (total > 1) lines.push(part < total ? ctx.text('result more', { part, total, next: part + 1 }) : ctx.text('result last', { part, total }))
    return lines.join('\n')
  }
}

function failureText(failures: readonly PageFailure[], ctx: ToolContext): string {
  const reasons = failures.map(({ providerId, error }) => ({ provider: providerId, reason: ctx.text(`result failed-${error.problem}`, error.detail) }))
  return reasons.length === 1 ? reasons[0]?.reason ?? '' : reasons.map((failure) => ctx.text('result failed-by', failure)).join('\n')
}

function gatedPorts(ports: CapabilityPorts, ctx: ToolContext): CapabilityPorts {
  return {
    credential: (spaceId, credential) => ports.credential(spaceId, credential),
    fetch: (policy) => (...request) => ctx.sys.fetch(ports.fetch(policy), ...request),
    publicFetch: (...request) => ctx.sys.fetch(ports.publicFetch, ...request),
    requirePublic: (url) => ports.requirePublic(url),
    ...(ports.hasScriptedPages === undefined ? {} : { hasScriptedPages: ports.hasScriptedPages }),
    ...(ports.scriptedPage === undefined ? {} : { scriptedPage: scriptedThroughGate(ports.scriptedPage, ctx) }),
  }
}

/** 浏览器那一家不在这个进程里发请求(交给桌面去开),照样先过 `net_fetch` 那一问,与 `ctx.sys.fetch` 同一个标题。 */
function scriptedThroughGate(open: NonNullable<CapabilityPorts['scriptedPage']>, ctx: ToolContext): NonNullable<CapabilityPorts['scriptedPage']> {
  return async (url, signal) => {
    const { origin, pathname } = new URL(url)
    await ctx.sys.ask({ kind: 'net_fetch', title: `fetch ${origin}${pathname}` })
    return open(url, signal)
  }
}

function renderSearchResults(results: readonly WebSearchResult[]): string {
  if (results.length === 0) return '没有找到结果。'
  return results.map((result, index) => {
    const lines = [`[${index + 1}] ${result.title}`, result.url]
    if (result.snippet) lines.push(result.snippet)
    if (result.publishedAt) lines.push(`published: ${result.publishedAt}`)
    return lines.join('\n')
  }).join('\n\n')
}
