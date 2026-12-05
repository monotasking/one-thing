/**
 * 能力的两只工具：`web_search` / `web_fetch`。
 *
 * 工具不认识任何 provider：按 `ctx.spaceId` 从设置取这个空间的选择，再问能力注册表。
 * 缺凭证 / 没有可用 provider 都由注册表抛错，工具把它原样变成这次调用的失败。
 */
import path from 'node:path'
import type { ToolResultData } from '@onething/contract/stages'
import type { FileAccess } from '@onething/backend-next/extension'
import { FileTool, Tool, ToolArgsError, type ToolContext } from '@onething/backend-next/extension'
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
  readonly files: FileAccess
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
  readonly description = 'Search the web and return candidate sources (title, URL, snippet). Use web_fetch to read a page in full.'
  readonly inputSchema = {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'The search query' },
      count: { type: 'number', description: 'Number of results (1-50, default 10)' },
      needContent: { type: 'boolean', description: 'Ask the provider to include page content when available' },
    },
    required: ['query'],
  }
  readonly effects: readonly string[] = ['net_fetch']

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

  async run(args: WebSearchArgs, ctx: ToolContext): Promise<ToolResultData> {
    const resolved = await this.deps.registry.resolve<WebSearchProvider>({
      capabilityId: 'web_search',
      spaceId: ctx.spaceId,
      ports: this.deps.ports,
      selection: selectionOf(this.deps.settings(ctx.spaceId).webSearch),
    })
    const request: WebSearchRequest = {
      query: args.query,
      ...(args.count !== undefined ? { count: args.count } : {}),
      ...(args.needContent !== undefined ? { needContent: args.needContent } : {}),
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
  readonly description = 'Fetch one web page and return its readable content as Markdown.'
  readonly inputSchema = {
    type: 'object',
    properties: { url: { type: 'string', description: 'HTTP or HTTPS URL' } },
    required: ['url'],
  }
  readonly effects: readonly string[] = ['net_fetch']

  constructor(private readonly deps: CapabilityToolDeps) {
    super()
  }

  parse(args: unknown): WebFetchArgs {
    return { url: this.requireString(args, 'url') }
  }

  async run(args: WebFetchArgs, ctx: ToolContext): Promise<ToolResultData> {
    const resolved = await this.deps.registry.resolve<WebFetchProvider>({
      capabilityId: 'web_fetch',
      spaceId: ctx.spaceId,
      ports: this.deps.ports,
      selection: selectionOf(this.deps.settings(ctx.spaceId).webFetch),
    })
    const page = await resolved.impl.fetchPage({ url: args.url })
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
  readonly description = 'Read text from an image or PDF with OCR. Returns page-by-page text. Use this when the current model cannot see images.'
  readonly inputSchema = {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Relative path to the file, or an absolute path' },
    },
    required: ['path'],
  }
  readonly effects: readonly string[] = ['fs_read', 'net_fetch']
  protected readonly access = 'read'
  readonly usage = [
    'path 相对工作目录,或写绝对路径;没有工作目录的会话只收绝对路径。',
    '支持 PDF 与常见图片;返回逐页文本,不返回图片本身。',
    `单文件上限 ${OCR_MAX_BYTES / 1024 / 1024}MB。`,
  ].join('\n')

  constructor(private readonly deps: CapabilityToolDeps) {
    super()
  }

  parse(args: unknown): OcrArgs {
    return { path: this.requireString(args, 'path') }
  }

  async run(args: OcrArgs, ctx: ToolContext): Promise<ToolResultData> {
    const file = this.resolve(ctx.workdir, args.path)
    const data = await this.deps.files.readBytes(file, OCR_MAX_BYTES)
    if (data === null) throw new ToolArgsError(this.id, `${args.path} 不是可读文件`)
    const resolved = await this.deps.registry.resolve<OcrProvider>({
      capabilityId: 'ocr',
      spaceId: ctx.spaceId,
      ports: this.deps.ports,
      selection: selectionOf(this.deps.settings(ctx.spaceId).ocr),
    })
    const result = await resolved.impl.recognize({
      data,
      filename: path.basename(file),
      mimeType: OCR_MIME[path.extname(file).toLowerCase()],
      purpose: 'text_recognition',
    })
    return { text: renderOcr(result.pages) }
  }
}

function renderOcr(pages: readonly { readonly index: number; readonly text: string; readonly finishReason?: 'stop' | 'length' }[]): string {
  if (pages.length === 0) return '没有识别到文字。'
  return pages.map((page) => `[第 ${page.index + 1} 页${page.finishReason === 'length' ? '(截断)' : ''}]\n${page.text}`).join('\n\n')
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
