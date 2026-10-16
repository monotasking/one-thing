import path from 'node:path'
import { Tool } from './toolkit-tool.js'

export abstract class FileTool<Args extends { readonly path: string }> extends Tool<Args> {
  touches(args: Args, workdir: string): readonly string[] {
    return [this.resolve(workdir, args.path)]
  }

  protected resolve(workdir: string, relativeOrAbsolute: string): string {
    const root = path.resolve(workdir)
    const resolved = path.resolve(root, relativeOrAbsolute)
    if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw this.argsError(`路径 ${relativeOrAbsolute} 在工作目录之外`)
    return resolved
  }
}
