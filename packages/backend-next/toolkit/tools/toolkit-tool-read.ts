import path from 'node:path'
import type { ToolResultData } from '@onething/contract/stages'
import { FILE_LINES_DEFAULT_LIMIT } from '@onething/backend-next/handle'
import { FileTool } from '../toolkit-file-tool.js'
import { TOOL_RESULT_INLINE_LIMIT_BYTES } from '../toolkit-clip.js'
import { IMAGE_HEAD_BYTES, imageFactsOf, imageMimeOf } from '@onething/contract/image-size'
import { PDF_MIME, isPdf, pdfPagesOf } from '../toolkit-pdf.js'
import type { OpenedFile } from '../toolkit-opened-file.js'
import { TOUCHES_NOTHING, type ToolTouches } from '../toolkit-touches.js'
import type { ToolContext } from '../toolkit-tool.js'

export const READ_DEFAULT_LIMIT_LINES = FILE_LINES_DEFAULT_LIMIT
export const READ_MAX_LINE_CHARS = 2000
export const READ_OUTPUT_LIMIT_BYTES = TOOL_RESULT_INLINE_LIMIT_BYTES
const READ_FOOTER_RESERVE_BYTES = 256
const READ_NUMBERED_LINES_BUDGET_BYTES = READ_OUTPUT_LIMIT_BYTES - READ_FOOTER_RESERVE_BYTES
const BINARY_SNIFF_BYTES = 8192
const IMAGE_BASE64_LIMIT_BYTES = 5 * 1024 * 1024
export const READ_IMAGE_LIMIT_BYTES = (IMAGE_BASE64_LIMIT_BYTES / 4) * 3
export const READ_IMAGE_LIMIT_SIDE = 8000
export const READ_PDF_LIMIT_BYTES = 10 * 1024 * 1024
export const READ_PDF_LIMIT_PAGES = 100
const HANDLE_PATH = /^#(\w+)$/

interface ReadArgs {
  readonly path: string
  readonly handle: string | null
  readonly offset: number
  readonly limit: number
  readonly handleOffset: number | null
  readonly handleLimit: number | null
}

interface ReadPage {
  readonly lines: readonly string[]
  readonly reachedEnd: boolean
  readonly totalSeen: number
}

export class ReadTool extends FileTool<ReadArgs> {
  readonly id = 'read'
  readonly textFile = 'toolkit/tools/toolkit-tool-read.md'
  readonly textValues = { defaultLimit: READ_DEFAULT_LIMIT_LINES, pageKb: READ_OUTPUT_LIMIT_BYTES / 1024, maxLineChars: READ_MAX_LINE_CHARS }
  readonly inputSchema = { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'integer' }, limit: { type: 'integer' } }, required: ['path'] }
  protected readonly access = 'read'

  parse(args: unknown): ReadArgs {
    const path = this.requireString(args, 'path')
    const offset = this.optionalNumber(args, 'offset')
    const limit = this.optionalNumber(args, 'limit')
    return {
      path,
      handle: HANDLE_PATH.exec(path)?.[1] ?? null,
      offset: offset !== undefined && offset >= 1 ? Math.floor(offset) : 1,
      limit: limit !== undefined && limit >= 1 ? Math.floor(limit) : READ_DEFAULT_LIMIT_LINES,
      handleOffset: offset === undefined || Math.floor(offset) === 0 ? null : Math.floor(offset),
      handleLimit: limit !== undefined && limit >= 1 ? Math.floor(limit) : null,
    }
  }

  override async touches(args: ReadArgs, ctx: Pick<ToolContext, 'workdir'>): Promise<ToolTouches> {
    return args.handle === null ? super.touches(args, ctx) : TOUCHES_NOTHING
  }

  async run(args: ReadArgs, ctx: ToolContext): Promise<ToolResultData> {
    if (args.handle !== null) return this.readHandle(args.handle, args, ctx)
    const file = await ctx.sys.open(args.path, 'read')
    const facts = await file.facts().catch(async (err: unknown) => {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' && await ctx.outputs.owns(file.path)) return null
      throw err
    })
    if (facts === null) return { text: ctx.text('result removed', { path: args.path }) }
    await ctx.outputs.markRead(file.path)
    if (facts.isDirectory) return { text: ctx.text('result directory', { path: args.path }) }
    const head = await file.head(BINARY_SNIFF_BYTES)
    if (imageMimeOf(head.subarray(0, IMAGE_HEAD_BYTES)) !== null) return this.readImage(file, facts.size, args, ctx)
    if (isPdf(head)) return this.readPdf(file, facts.size, args, ctx)
    if (head.includes(0)) return { text: ctx.text('result binary', { path: args.path, bytes: facts.size }) }
    const truncated = (raw: string): string => `${raw.slice(0, READ_MAX_LINE_CHARS)}${ctx.text('result line-truncated', { chars: raw.length })}`
    const page = await readPage(file, args.offset, args.limit, truncated)
    if (page.lines.length === 0) return { text: page.totalSeen === 0 ? ctx.text('result empty', { path: args.path }) : ctx.text('result beyond', { path: args.path, lines: page.totalSeen, offset: args.offset }) }
    const last = args.offset + page.lines.length - 1
    const width = String(last).length
    const body = page.lines.map((line, i) => `${String(args.offset + i).padStart(width)}\t${line}`).join('\n')
    const footer = page.reachedEnd ? ctx.text('result end', { from: args.offset, to: last }) : ctx.text('result more', { from: args.offset, to: last, next: last + 1 })
    return { text: `${body}\n${footer}` }
  }

  private async readImage(file: OpenedFile, size: number, args: ReadArgs, ctx: ToolContext): Promise<ToolResultData> {
    const tooLarge = (width: string): string => ctx.text('result image-too-large', { path: args.path, size: sizeText(size), sides: width, limit: sizeText(READ_IMAGE_LIMIT_BYTES), side: READ_IMAGE_LIMIT_SIDE })
    if (size > READ_IMAGE_LIMIT_BYTES) return { text: tooLarge('') }
    const bytes = await file.bytes()
    const facts = imageFactsOf(bytes)
    if (facts === null || !facts.whole) return { text: ctx.text('result image-broken', { path: args.path }) }
    const { mime, width, height } = facts
    if (bytes.length > READ_IMAGE_LIMIT_BYTES || Math.max(width, height) > READ_IMAGE_LIMIT_SIDE) return { text: tooLarge(`,${width}×${height}`) }
    return {
      text: ctx.text('result image', { path: args.path, mime, width, height, size: sizeText(bytes.length) }),
      media: [{ name: path.basename(file.path), ref: await ctx.keepMedia(bytes, mime) }],
    }
  }

  private async readPdf(file: OpenedFile, size: number, args: ReadArgs, ctx: ToolContext): Promise<ToolResultData> {
    const tooLarge = (length: string): string => ctx.text('result pdf-too-large', { path: args.path, size: sizeText(size), length, limit: sizeText(READ_PDF_LIMIT_BYTES), pages: READ_PDF_LIMIT_PAGES })
    if (size > READ_PDF_LIMIT_BYTES) return { text: tooLarge('') }
    const bytes = await file.bytes()
    const pages = pdfPagesOf(bytes)
    if (pages === null) return { text: ctx.text('result pdf-unreadable', { path: args.path }) }
    if (bytes.length > READ_PDF_LIMIT_BYTES || pages > READ_PDF_LIMIT_PAGES) return { text: tooLarge(`,${pages} 页`) }
    return {
      text: ctx.text('result pdf', { path: args.path, pages, size: sizeText(bytes.length) }),
      media: [{ name: path.basename(file.path), ref: await ctx.keepMedia(bytes, PDF_MIME), pages }],
    }
  }

  private async readHandle(name: string, args: ReadArgs, ctx: ToolContext): Promise<ToolResultData> {
    const reading = await ctx.handles.read(name, { offset: args.handleOffset, limit: args.handleLimit, budgetBytes: READ_NUMBERED_LINES_BUDGET_BYTES })
    if (reading === null) return { text: ctx.text('result handle-unknown', { name }) }
    if (reading.row.file !== null) await ctx.outputs.markRead(reading.row.file)
    const { page, row, unit } = reading
    const title = row.label === '' ? `#${name}` : `#${name} ${row.label}`
    const state = reading.state === null ? '' : ctx.text(`result state-${reading.state.key}`, reading.state.values)
    if (page.kind === 'gone') return { text: ctx.text('result handle-gone', { title }) }
    const skipped = page.skipped > 0 && page.extent.first > 1 ? [ctx.text('result handle-skipped', { first: page.extent.first, unit })] : []
    if (page.kind === 'nothing') return { text: [...skipped, ctx.text('result handle-nothing', { title, last: page.extent.last, unit, state })].join('\n') }
    const width = String(page.items[page.items.length - 1].number).length
    const body = page.items.map((item) => {
      const text = item.text.split('\n').map((line) => (line.length > READ_MAX_LINE_CHARS ? `${line.slice(0, READ_MAX_LINE_CHARS)}${ctx.text('result line-truncated', { chars: line.length })}` : line)).join('\n\t')
      return `${String(item.number).padStart(width)}\t${text}`
    }).join('\n')
    const from = page.items[0].number
    const to = page.items[page.items.length - 1].number
    const footer = to >= page.extent.last
      ? ctx.text('result handle-end', { title, from, to, unit, state })
      : ctx.text(page.through === null ? 'result handle-more-offset' : 'result handle-more', { title, from, to, unit, last: page.extent.last, next: to + 1, state })
    return { text: [...skipped, body, footer].join('\n'), ...(page.through === null ? {} : { read: { handle: name, through: page.through } }) }
  }
}

async function readPage(file: OpenedFile, offset: number, limit: number, truncated: (raw: string) => string): Promise<ReadPage> {
  const lines: string[] = []
  const lineNumberWidthAtMost = String(offset + limit - 1).length
  let seen = 0
  let bytes = 0
  let reachedEnd = true
  for await (const raw of file.lines()) {
    seen++
    if (seen < offset) continue
    const line = raw.length > READ_MAX_LINE_CHARS ? truncated(raw) : raw
    bytes += lineNumberWidthAtMost + 1 + Buffer.byteLength(line, 'utf8') + 1
    if (lines.length >= limit || (lines.length > 0 && bytes > READ_NUMBERED_LINES_BUDGET_BYTES)) {
      reachedEnd = false
      break
    }
    lines.push(line)
  }
  return { lines, reachedEnd, totalSeen: seen }
}

function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`
}

export const readTool = new ReadTool()
