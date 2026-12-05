import { baseNameOf } from '../data/files-source'

/**
 * **文件标签上的名字**(2026-11-25)。
 *
 * 规则只有两句:
 *  · 没有同名的其它打开文件 → 文件名(完整,不砍扩展名);
 *  · 有同名 → 从它们的**最近公共目录**往下量出来的相对路径。文件名仍是完整
 *    的那一段,只是前面多了能区分目录的那几节。
 *
 * 「最近公共目录」而不是整条绝对路径:两个 `src/a.ts` / `test/a.ts` 应该显示
 * `src/a.ts` / `test/a.ts`,而不是把 `/Users/.../repo` 重复两遍。`/a/x/a.ts` 与
 * `/b/x/a.ts` 的公共目录是 `/`,相对路径是 `a/x/a.ts` / `b/x/a.ts` —— 仍然不是
 * 整条绝对路径。
 *
 * 同一个路径开了两格(用户拖一份到旁边对照)不算「同名不同文件」:它们本来就
 * 是同一份东西,显示文件名即可。
 *
 * 纯函数、零 store:同屏打开了谁由宿主一次算好传进来。
 */
export function fileTabLabelOf(path: string, openPaths: readonly string[]): string {
  const name = baseNameOf(path)
  const sameName = [...new Set(openPaths.filter((one) => baseNameOf(one) === name))]
  if (sameName.length < 2) return name

  const common = commonDirOf(sameName)
  if (common === '') return path
  const prefix = common === '/' ? '/' : `${common}/`
  return path.startsWith(prefix) ? path.slice(prefix.length) : path
}

/** 这些路径的最近公共目录;没有共同目录(或混了绝对 / 相对)时答空串。 */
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
  // `['', 'a']` 的公共部分是 `''`,但它仍是一条绝对路径的共同根。
  return joined === '' && dirs.every((dir) => dir.startsWith('/')) ? '/' : joined
}

function dirOf(path: string): string {
  const at = path.lastIndexOf('/')
  if (at < 0) return ''
  if (at === 0) return '/'
  return path.slice(0, at)
}
