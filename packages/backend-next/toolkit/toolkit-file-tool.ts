import path from 'node:path'
import { canonicalPath } from '@onething/backend-next/permission'
import { resolveToolPath } from './toolkit-tool-path.js'
import { TOUCHES_NOTHING, type ToolTouches } from './toolkit-touches.js'
import { Tool, type ToolContext } from './toolkit-tool.js'

export function insideWorkdir(workdir: string, file: string): string | null {
  const root = path.resolve(workdir)
  const resolved = path.resolve(root, file)
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) return null
  return path.relative(root, resolved)
}

export abstract class FileTool<Args extends { readonly path: string }> extends Tool<Args> {
  protected abstract readonly access: 'read' | 'write'

  override async touches(args: Args, ctx: Pick<ToolContext, 'workdir'>): Promise<ToolTouches> {
    return { ...TOUCHES_NOTHING, [this.access]: await this.namesOf(ctx.workdir, args.path) }
  }

  protected async namesOf(workdir: string | null, file: string): Promise<readonly string[]> {
    const absolute = this.resolve(workdir, file)
    return [...new Set([await canonicalPath(absolute), absolute])]
  }

  private resolve(workdir: string | null, file: string): string {
    try {
      return resolveToolPath(workdir, file)
    } catch (err) {
      throw this.argsError((err as Error).message)
    }
  }
}
