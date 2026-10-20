import path from 'node:path'
import { canonicalPath, canRead, canWrite } from '@onething/backend-next/permission'
import { Tool, type TableQuestion, type ToolContext } from './toolkit-tool.js'

const RELATIVE_PATH_WITHOUT_WORKDIR = '这个会话没有工作目录,请写绝对路径'

export function insideWorkdir(workdir: string, file: string): string | null {
  const root = path.resolve(workdir)
  const resolved = path.resolve(root, file)
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) return null
  return path.relative(root, resolved)
}

export abstract class FileTool<Args extends { readonly path: string }> extends Tool<Args> {
  protected abstract readonly access: 'read' | 'write'

  override async touches(args: Args, ctx: Pick<ToolContext, 'workdir'>): Promise<readonly string[]> {
    return [await canonicalPath(this.resolve(ctx.workdir, args.path))]
  }

  override async insideTable(args: Args, question: TableQuestion): Promise<boolean> {
    const real = await canonicalPath(this.resolve(question.workdir, args.path))
    return this.access === 'read' ? canRead(question.table, real) : canWrite(question.table, real)
  }

  protected resolve(workdir: string | null, relativeOrAbsolute: string): string {
    if (path.isAbsolute(relativeOrAbsolute)) return path.resolve(relativeOrAbsolute)
    if (workdir === null) throw this.argsError(`${RELATIVE_PATH_WITHOUT_WORKDIR}(收到的是 ${relativeOrAbsolute})`)
    return path.resolve(workdir, relativeOrAbsolute)
  }
}
