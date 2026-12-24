import path from 'node:path'

const RELATIVE_PATH_WITHOUT_WORKDIR = '这个会话没有工作目录,请写绝对路径'

export function resolveToolPath(workdir: string | null, requested: string): string {
  if (path.isAbsolute(requested)) return path.resolve(requested)
  if (workdir === null) throw new Error(`${RELATIVE_PATH_WITHOUT_WORKDIR}(收到的是 ${requested})`)
  return path.resolve(workdir, requested)
}
