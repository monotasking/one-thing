/**
 * 能力的两只工具：`web_search` / `web_fetch`。
 *
 * 工具不认识任何 provider：按 `ctx.spaceId` 从设置取这个空间的选择，再问能力注册表。
 * 缺凭证 / 没有可用 provider 都由注册表抛错，工具把它原样变成这次调用的失败。
 */
import type { ToolResultData } from '@onething/contract/stages'
import { READS_ANYTHING, Tool, ToolArgsError, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'
import type { CapabilityPorts } from './capability-types.js'
import type { CapabilityRegistry } from './capability-registry.js'
import { selectionOf, type CapabilitySettings } from './capability-settings.js'
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from './capability-web-search.js'
import type { WebFetchProvider } from './capability-web-fetch.js'

export interface CapabilityToolDeps {
  readonly registry: CapabilityRegistry
  readonly ports: CapabilityPorts
  readonly settings: (spaceId: string) => CapabilitySettings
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
    return { text: renderSearchResults(results) }
  }
}

interface WebFetchArgs {
  readonly url: string
}

export class CapabilityWebFetchTool extends Tool<WebFetchArgs> {
  readonly id = 'web_fetch'
  readonly textFile = 'capability-tool-web-fetch.md'
  readonly inputSchema = {
    type: 'object',
    properties: { url: { type: 'string' } },
    required: ['url'],
  }

  constructor(private readonly deps: CapabilityToolDeps) {
    super()
  }

  parse(args: unknown): WebFetchArgs {
    return { url: this.requireString(args, 'url') }
  }

  override touches(): Promise<ToolTouches> {
    return Promise.resolve(READS_ANYTHING)
  }

  async run(args: WebFetchArgs, ctx: ToolContext): Promise<ToolResultData> {
    const resolved = await this.deps.registry.resolve<WebFetchProvider>({
      capabilityId: 'web_fetch',
      spaceId: ctx.spaceId,
      ports: gatedPorts(this.deps.ports, ctx),
      selection: selectionOf(this.deps.settings(ctx.spaceId).webFetch),
    })
    const page = await resolved.impl.fetchPage({ url: args.url, signal: ctx.signal })
    const header = page.title ? `# ${page.title}\n\n${page.url}\n\n` : `${page.url}\n\n`
    return { text: page.markdown.trim().length > 0 ? `${header}${page.markdown}` : `${header}页面没有可读正文。` }
  }
}

function gatedPorts(ports: CapabilityPorts, ctx: ToolContext): CapabilityPorts {
  return { credential: (spaceId, credential) => ports.credential(spaceId, credential), fetch: (policy) => (...request) => ctx.sys.fetch(ports.fetch(policy), ...request) }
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
