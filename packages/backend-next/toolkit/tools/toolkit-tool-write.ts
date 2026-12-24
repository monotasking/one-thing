import type { ToolResultData } from '@onething/contract/stages'
import { FileTool } from '../toolkit-file-tool.js'
import type { HandleRange } from '@onething/backend-next/handle'
import type { ToolTouches } from '../toolkit-touches.js'
import type { ToolContext } from '../toolkit-tool.js'

const HANDLE_PATH = /^#(\S+)$/
const GIVEN_HANDLE = /^#([^\s:]+)(?::(\d+)(?:-(\d+))?)?$/

interface WriteArgs {
  readonly path: string
  readonly handle: string | null
  readonly content: string | null
  readonly from: string | null
  readonly given: { readonly name: string; readonly range: HandleRange | null } | null
}

export class WriteTool extends FileTool<WriteArgs> {
  readonly id = 'write'
  readonly textFile = 'toolkit/tools/toolkit-tool-write.md'
  readonly inputSchema = { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, from: { type: 'string' } }, required: ['path'] }
  protected readonly access = 'write'

  parse(args: unknown): WriteArgs {
    const record = (args as Record<string, unknown> | null) ?? {}
    const target = this.requireString(args, 'path')
    const handle = HANDLE_PATH.exec(target)?.[1] ?? null
    const content = record.content
    const from = record.from
    if (content !== undefined && typeof content !== 'string') throw this.argsError('content 要是字符串')
    if (from !== undefined && (typeof from !== 'string' || from.length === 0)) throw this.argsError('from 要是文件路径或 #号')
    if (handle === null && typeof content !== 'string') throw this.argsError('写文件要给 content(写完后文件的全部内容)')
    if (handle === null && from !== undefined) throw this.argsError('from 只用在写 #名字 时交东西;写文件请给 content')
    if (handle !== null && content === undefined && from === undefined) throw this.argsError(`写 #${handle} 要给 content 或 from`)
    return { path: target, handle, content: typeof content === 'string' ? content : null, from: typeof from === 'string' ? from : null, given: typeof from === 'string' ? this.givenOf(from) : null }
  }

  private givenOf(from: string): WriteArgs['given'] {
    if (!from.startsWith('#')) return null
    const [, name, first, last] = GIVEN_HANDLE.exec(from) ?? []
    if (name === undefined) throw this.argsError('from 写成 #号、#号:起 或 #号:起-止')
    if (first === undefined) return { name, range: null }
    const range = { from: Number(first), to: Number(last ?? first) }
    if (range.from < 1 || range.to < range.from) throw this.argsError('from 的范围从 1 数,止不能小于起')
    return { name, range }
  }

  override async touches(args: WriteArgs, ctx: Pick<ToolContext, 'workdir'>): Promise<ToolTouches> {
    if (args.handle === null) return super.touches(args, ctx)
    return { read: args.from === null || args.given !== null ? [] : await this.namesOf(ctx.workdir, args.from), write: [`handle:${args.handle}`] }
  }

  async run(args: WriteArgs, ctx: ToolContext): Promise<ToolResultData> {
    if (args.handle !== null) {
      const gift = args.given === null ? null : await ctx.handles.take(args.given.name, args.given.range)
      const files = args.from === null || gift !== null ? [] : [await ctx.fileOf(args.from)]
      return { text: await ctx.handles.write(args.handle, { text: args.content, files, gift }) }
    }
    const content = args.content ?? ''
    const file = await ctx.sys.open(args.path, 'write')
    await file.replace(content)
    return { text: `已写 ${args.path}(${Buffer.byteLength(content, 'utf8')} 字节)` }
  }
}

export const writeTool = new WriteTool()
