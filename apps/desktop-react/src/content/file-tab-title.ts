import { baseNameOf } from '../data/files-source'

export function fileTabLabelOf(path: string, openPaths: readonly string[]): string {
  const name = baseNameOf(path)
  const sameName = [...new Set(openPaths.filter((one) => baseNameOf(one) === name))]
  if (sameName.length < 2) return name

  const common = commonDirOf(sameName)
  if (common === '') return path
  const prefix = common === '/' ? '/' : `${common}/`
  return path.startsWith(prefix) ? path.slice(prefix.length) : path
}

function commonDirOf(paths: readonly string[]): string {
  const dirs = paths.map(dirOf)
  let common = dirs[0].split('/')
  for (const dir of dirs.slice(1)) {
    const parts = dir.split('/')
    let i = 0
    while (i < common.length && i < parts.length && common[i] === parts[i]) i += 1
    common = common.slice(0, i)
  }
  const joined = common.join('/')
  return joined === '' && dirs.every((dir) => dir.startsWith('/')) ? '/' : joined
}

function dirOf(path: string): string {
  const at = path.lastIndexOf('/')
  if (at < 0) return ''
  if (at === 0) return '/'
  return path.slice(0, at)
}
