/**
 * 能力的两只工具：`web_search` / `web_fetch`。
 *
 * 工具不认识任何 provider：按 `ctx.spaceId` 从设置取这个空间的选择，再问能力注册表。
 * 缺凭证 / 没有可用 provider 都由注册表抛错，工具把它原样变成这次调用的失败。
 */
import path from 'node:path'
import type { ToolResultData } from '@onething/contract/stages'
import { FileTool, READS_ANYTHING, Tool, ToolArgsError, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'
import type { CapabilityPorts } from './capability-types.js'
import type { CapabilityRegistry } from './capability-registry.js'
import { selectionOf, type CapabilitySettings } from './capability-settings.js'
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from './capability-web-search.js'
import type { WebFetchProvider } from './capability-web-fetch.js'
import type { OcrProvider } from './capability-ocr.js'

export interface CapabilityToolDeps {
  readonly registry: CapabilityRegistry
  readonly ports: CapabilityPorts
  readonly settings: (spaceId: string) => CapabilitySettings
}

interface OcrArgs {
  readonly path: string
}

const OCR_MAX_BYTES = 100 * 1024 * 1024

const OCR_MIME: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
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

/**
 * `ocr` 工具：把一个本地图片 / PDF 识别成逐页文本。
 *
 * 只在**当前模型没有视觉能力**时由 agent 扩展补进工具面（判据在
 * `agent-extension.ts`），有视觉的模型直接收图，不重复 OCR。
 */
export class CapabilityOcrTool extends FileTool<OcrArgs> {
  readonly id = 'ocr'
  readonly textFile = 'capability-tool-ocr.md'
  readonly textValues = { maxMb: OCR_MAX_BYTES / 1024 / 1024 }
  readonly inputSchema = {
    type: 'object',
    properties: {
      path: { type: 'string' },
    },
    required: ['path'],
  }
  protected readonly access = 'read'

  constructor(private readonly deps: CapabilityToolDeps) {
    super()
  }

  parse(args: unknown): OcrArgs {
    return { path: this.requireString(args, 'path') }
  }

  async run(args: OcrArgs, ctx: ToolContext): Promise<ToolResultData> {
    const file = await ctx.sys.open(args.path, 'read')
    const facts = await file.facts()
    if (!facts.isFile || facts.size > OCR_MAX_BYTES) throw new ToolArgsError(this.id, `${args.path} 不是可读文件`)
    const resolved = await this.deps.registry.resolve<OcrProvider>({
      capabilityId: 'ocr',
      spaceId: ctx.spaceId,
      ports: gatedPorts(this.deps.ports, ctx),
      selection: selectionOf(this.deps.settings(ctx.spaceId).ocr),
    })
    const result = await resolved.impl.recognize({
      data: await file.bytes(),
      filename: path.basename(file.path),
      mimeType: OCR_MIME[path.extname(file.path).toLowerCase()],
      purpose: 'text_recognition',
      signal: ctx.signal,
    })
    return { text: renderOcr(result.pages) }
  }
}

function renderOcr(pages: readonly { readonly index: number; readonly text: string; readonly finishReason?: 'stop' | 'length' }[]): string {
  if (pages.length === 0) return '没有识别到文字。'
  return pages.map((page) => `[第 ${page.index + 1} 页${page.finishReason === 'length' ? '(截断)' : ''}]\n${page.text}`).join('\n\n')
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
