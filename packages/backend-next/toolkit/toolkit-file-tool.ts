import { promises as fs } from 'node:fs'
import path from 'node:path'
import { Tool } from './toolkit-tool.js'

export abstract class FileTool<Args extends { readonly path: string }> extends Tool<Args> {
  async touches(args: Args, workdir: string): Promise<readonly string[]> {
    return [await canonicalPath(this.resolve(workdir, args.path))]
  }

  protected resolve(workdir: string, relativeOrAbsolute: string): string {
    const root = path.resolve(workdir)
    const resolved = path.resolve(root, relativeOrAbsolute)
    if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw this.argsError(`路径 ${relativeOrAbsolute} 在工作目录之外`)
    return resolved
  }
}

async function canonicalPath(absolute: string): Promise<string> {
  const missing: string[] = []
  let existing = absolute
  for (;;) {
    try {
      return path.join(await fs.realpath(existing), ...missing.reverse())
    } catch {
      const parent = path.dirname(existing)
      if (parent === existing) return absolute
      missing.push(path.basename(existing))
      existing = parent
    }
  }
}
