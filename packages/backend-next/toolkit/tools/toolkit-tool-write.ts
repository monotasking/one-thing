import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ToolResultData } from '@onething/contract/stages'
import { FileTool } from '../toolkit-file-tool.js'
import type { ToolContext } from '../toolkit-tool.js'

export class WriteTool extends FileTool<{ path: string; content: string }> {
  readonly id = 'write'
  readonly description = '把文本整份写进一个文件,没有就建。'
  readonly inputSchema = { type: 'object', properties: { path: { type: 'string', description: '相对工作目录的路径,或绝对路径' }, content: { type: 'string' } }, required: ['path', 'content'] }
  readonly effects = ['fs_write']
  protected readonly access = 'write'
  readonly usage = [
    '整份覆盖:content 就是写完后文件的全部内容,没有追加,也没有局部替换。',
    'path 相对工作目录,或写绝对路径;没有工作目录的会话只收绝对路径。文件不在就新建,缺的父目录一并建。',
    '改已有文件:先 read 读全,再整份写回;没改的部分照抄,read 加的行号不要抄进去。',
  ].join('\n')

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
