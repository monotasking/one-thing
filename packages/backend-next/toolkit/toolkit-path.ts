import path from 'node:path'
import { ToolArgsError } from './toolkit-tool.js'

export function resolveInsideWorkdir(toolId: string, workdir: string, relativeOrAbsolute: string): string {
  const resolved = path.resolve(workdir, relativeOrAbsolute)
  const root = path.resolve(workdir)
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw new ToolArgsError(toolId, `路径 ${relativeOrAbsolute} 在工作目录之外`)
  return resolved
}
