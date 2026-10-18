import { promises as fs } from 'node:fs'
import path from 'node:path'
import { NO_WORKDIR_REFUSAL, Tool, type ToolContext } from './toolkit-tool.js'

export function insideWorkdir(workdir: string, file: string): string | null {
  const root = path.resolve(workdir)
  const resolved = path.resolve(root, file)
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) return null
  return path.relative(root, resolved)
}

export abstract class FileTool<Args extends { readonly path: string }> extends Tool<Args> {
  override refusal(workdir: string | null): string | null {
    return workdir === null ? NO_WORKDIR_REFUSAL : null
  }

  override async touches(args: Args, ctx: Pick<ToolContext, 'workdir'>): Promise<readonly string[]> {
    return [await canonicalPath(this.resolve(ctx.workdir, args.path))]
  }

  protected resolve(workdir: string | null, relativeOrAbsolute: string): string {
    if (workdir === null) throw new Error(NO_WORKDIR_REFUSAL)
    const relative = insideWorkdir(workdir, relativeOrAbsolute)
    if (relative === null) throw this.argsError(`路径 ${relativeOrAbsolute} 在工作目录之外`)
    return path.join(path.resolve(workdir), relative)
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
