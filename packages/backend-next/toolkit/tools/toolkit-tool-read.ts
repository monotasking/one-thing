import { promises as fs } from 'node:fs'
import type { ToolResultData } from '@onething/contract/stages'
import { FileTool } from '../toolkit-file-tool.js'
import type { ToolContext } from '../toolkit-tool.js'

export class ReadTool extends FileTool<{ path: string }> {
  readonly id = 'read'
  readonly description = '读工作目录里的一个文本文件。'
  readonly inputSchema = { type: 'object', properties: { path: { type: 'string', description: '相对工作目录的路径' } }, required: ['path'] }
  readonly effects = ['fs_read']

  parse(args: unknown): { path: string } {
    return { path: this.requireString(args, 'path') }
  }

  async run(args: { path: string }, ctx: ToolContext): Promise<ToolResultData> {
    const buffer = await fs.readFile(this.resolve(ctx, args.path))
    return { text: this.cap(buffer) }
  }
}

export const readTool = new ReadTool()
