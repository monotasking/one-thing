import path from 'node:path'
import { Tool, type ToolContext } from './toolkit-tool.js'

export abstract class FileTool<Args> extends Tool<Args> {
  protected resolve(ctx: ToolContext, relativeOrAbsolute: string): string {
    const root = path.resolve(ctx.workdir)
    const resolved = path.resolve(root, relativeOrAbsolute)
    if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw this.argsError(`路径 ${relativeOrAbsolute} 在工作目录之外`)
    return resolved
  }
}
