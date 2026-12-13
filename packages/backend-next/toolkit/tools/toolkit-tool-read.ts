import { createReadStream, promises as fs } from 'node:fs'
import { createInterface } from 'node:readline'
import type { ToolResultData } from '@onething/contract/stages'
import { FileTool } from '../toolkit-file-tool.js'
import { TOOL_RESULT_INLINE_LIMIT_BYTES } from '../toolkit-clip.js'
import type { ToolContext } from '../toolkit-tool.js'

export const READ_DEFAULT_LIMIT_LINES = 400
export const READ_MAX_LINE_CHARS = 2000
export const READ_OUTPUT_LIMIT_BYTES = TOOL_RESULT_INLINE_LIMIT_BYTES
const READ_FOOTER_RESERVE_BYTES = 256
const READ_NUMBERED_LINES_BUDGET_BYTES = READ_OUTPUT_LIMIT_BYTES - READ_FOOTER_RESERVE_BYTES
const BINARY_SNIFF_BYTES = 8192

interface ReadArgs {
  readonly path: string
  readonly offset: number
  readonly limit: number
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
  readonly effects = ['fs_read']
  protected readonly access = 'read'

  parse(args: unknown): ReadArgs {
    const offset = this.optionalNumber(args, 'offset')
    const limit = this.optionalNumber(args, 'limit')
    return {
      path: this.requireString(args, 'path'),
      offset: offset !== undefined && offset >= 1 ? Math.floor(offset) : 1,
      limit: limit !== undefined && limit >= 1 ? Math.floor(limit) : READ_DEFAULT_LIMIT_LINES,
    }
  }

  async run(args: ReadArgs, ctx: ToolContext): Promise<ToolResultData> {
    const absolute = this.resolve(ctx.workdir, args.path)
    const stat = await fs.stat(absolute).catch(async (err: unknown) => {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' && await ctx.outputs.owns(absolute)) return null
      throw err
    })
    if (stat === null) return { text: ctx.text('result removed', { path: args.path }) }
    await ctx.outputs.markRead(absolute)
    if (stat.isDirectory()) return { text: ctx.text('result directory', { path: args.path }) }
    if (await looksBinary(absolute)) return { text: ctx.text('result binary', { path: args.path, bytes: stat.size }) }
    const truncated = (raw: string): string => `${raw.slice(0, READ_MAX_LINE_CHARS)}${ctx.text('result line-truncated', { chars: raw.length })}`
    const page = await readPage(absolute, args.offset, args.limit, truncated)
    if (page.lines.length === 0) return { text: page.totalSeen === 0 ? ctx.text('result empty', { path: args.path }) : ctx.text('result beyond', { path: args.path, lines: page.totalSeen, offset: args.offset }) }
    const last = args.offset + page.lines.length - 1
    const width = String(last).length
    const body = page.lines.map((line, i) => `${String(args.offset + i).padStart(width)}\t${line}`).join('\n')
    const footer = page.reachedEnd ? ctx.text('result end', { from: args.offset, to: last }) : ctx.text('result more', { from: args.offset, to: last, next: last + 1 })
    return { text: `${body}\n${footer}` }
  }
}

async function readPage(file: string, offset: number, limit: number, truncated: (raw: string) => string): Promise<ReadPage> {
  const stream = createReadStream(file, { encoding: 'utf8' })
  const reader = createInterface({ input: stream, crlfDelay: Infinity })
  const lines: string[] = []
  const lineNumberWidthAtMost = String(offset + limit - 1).length
  let seen = 0
  let bytes = 0
  let reachedEnd = true
  try {
    for await (const raw of reader) {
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
  } finally {
    reader.close()
    stream.destroy()
  }
  return { lines, reachedEnd, totalSeen: seen }
}

async function looksBinary(file: string): Promise<boolean> {
  const handle = await fs.open(file, 'r')
  try {
    const buffer = Buffer.alloc(BINARY_SNIFF_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, BINARY_SNIFF_BYTES, 0)
    return buffer.subarray(0, bytesRead).includes(0)
  } finally {
    await handle.close()
  }
}

export const readTool = new ReadTool()
