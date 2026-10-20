import { createReadStream, promises as fs } from 'node:fs'
import { createInterface } from 'node:readline'
import type { ToolResultData } from '@onething/contract/stages'
import { FileTool } from '../toolkit-file-tool.js'
import { TOOL_RESULT_INLINE_LIMIT_BYTES } from '../toolkit-runner.js'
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
  readonly description = '读一个文本文件,按行分页:offset 是起始行(从 1 数),limit 是最多几行;每行前面带行号,结尾一行说明读到哪了、怎么继续。'
  readonly inputSchema = {
    type: 'object',
    properties: {
      path: { type: 'string', description: '相对工作目录的路径,或绝对路径' },
      offset: { type: 'integer', description: '从第几行开始读,从 1 数,缺省 1' },
      limit: { type: 'integer', description: `最多读几行,缺省 ${READ_DEFAULT_LIMIT_LINES}` },
    },
    required: ['path'],
  }
  readonly effects = ['fs_read']
  protected readonly access = 'read'
  readonly usage = [
    'path 相对工作目录,或写绝对路径;没有工作目录的会话只收绝对路径。',
    `按行分页:offset 从 1 数,limit 缺省 ${READ_DEFAULT_LIMIT_LINES} 行;一页另有 ${READ_OUTPUT_LIMIT_BYTES / 1024}KB 上限,先到哪个停在哪。`,
    '每行前面是行号加一个 tab,不是文件内容。',
    '末尾一行说到没到文件末尾,没到就写着下一页的 offset。',
    `超过 ${READ_MAX_LINE_CHARS} 字符的行截断并注明总长;目录答「用 bash 的 ls」,二进制文件只答大小。`,
  ].join('\n')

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
    const stat = await fs.stat(absolute)
    if (stat.isDirectory()) return { text: `${args.path} 是目录,用 bash 的 ls 看它` }
    if (await looksBinary(absolute)) return { text: `${args.path} 是二进制文件(${stat.size} 字节),read 只读文本` }
    const page = await readPage(absolute, args.offset, args.limit)
    if (page.lines.length === 0) return { text: page.totalSeen === 0 ? `${args.path} 是空文件` : `${args.path} 只有 ${page.totalSeen} 行,offset=${args.offset} 超出了` }
    const last = args.offset + page.lines.length - 1
    const width = String(last).length
    const body = page.lines.map((line, i) => `${String(args.offset + i).padStart(width)}\t${line}`).join('\n')
    const footer = page.reachedEnd ? `[第 ${args.offset}–${last} 行,到文件末尾]` : `[第 ${args.offset}–${last} 行,后面还有;用 offset=${last + 1} 继续]`
    return { text: `${body}\n${footer}` }
  }
}

async function readPage(file: string, offset: number, limit: number): Promise<ReadPage> {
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
      const line = raw.length > READ_MAX_LINE_CHARS ? `${raw.slice(0, READ_MAX_LINE_CHARS)}…[此行截断,共 ${raw.length} 字符]` : raw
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
