import path from 'node:path'
import { Tool, type ToolContext } from './toolkit-tool.js'

export const FILE_TOOL_OUTPUT_LIMIT_BYTES = 200 * 1024

export abstract class FileTool<Args> extends Tool<Args> {
  protected resolve(ctx: ToolContext, relativeOrAbsolute: string): string {
    const root = path.resolve(ctx.workdir)
    const resolved = path.resolve(root, relativeOrAbsolute)
    if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw this.argsError(`路径 ${relativeOrAbsolute} 在工作目录之外`)
    return resolved
  }

  protected cap(buffer: Buffer): string {
    const text = buffer.subarray(0, FILE_TOOL_OUTPUT_LIMIT_BYTES).toString('utf8')
    return buffer.length > FILE_TOOL_OUTPUT_LIMIT_BYTES ? `${text}\n[截断:共 ${buffer.length} 字节]` : text
  }
}
