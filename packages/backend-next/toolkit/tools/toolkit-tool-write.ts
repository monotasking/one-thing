import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ToolResultData } from '@onething/contract/stages'
import { FileTool } from '../toolkit-file-tool.js'
import type { ToolContext } from '../toolkit-tool.js'

export class WriteTool extends FileTool<{ path: string; content: string }> {
  readonly id = 'write'
  readonly textFile = 'toolkit/tools/toolkit-tool-write.md'
  readonly inputSchema = { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] }
  readonly effects = ['fs_write']
  protected readonly access = 'write'

  parse(args: unknown): { path: string; content: string } {
    const content = (args as Record<string, unknown> | null)?.content
    if (typeof content !== 'string') throw this.argsError('content 要是字符串')
    return { path: this.requireString(args, 'path'), content }
  }

  async run(args: { path: string; content: string }, ctx: ToolContext): Promise<ToolResultData> {
    const absolute = this.resolve(ctx.workdir, args.path)
    await fs.mkdir(path.dirname(absolute), { recursive: true })
    await fs.writeFile(absolute, args.content)
    return { text: `已写 ${args.path}(${Buffer.byteLength(args.content, 'utf8')} 字节)` }
  }
}

export const writeTool = new WriteTool()
