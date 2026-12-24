import type { ListedFile } from '../compare/compare-source'

export type FileRow<F> =
  | { readonly kind: 'dir'; readonly id: string; readonly name: string; readonly depth: number; readonly open: boolean }
  | { readonly kind: 'file'; readonly id: string; readonly file: F; readonly name: string; readonly dir: string; readonly depth: number }

interface Dir<F> {
  readonly dirs: Map<string, Dir<F>>
  readonly files: F[]
}

const emptyDir = <F>(): Dir<F> => ({ dirs: new Map(), files: [] })

export function splitRepoPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/')
  return { dir: path.slice(0, Math.max(slash, 0)), name: path.slice(slash + 1) }
}

function treeOf<F extends ListedFile>(files: readonly F[]): Dir<F> {
  const root = emptyDir<F>()
  for (const file of files) {
    let at = root
    for (const segment of splitRepoPath(file.path).dir.split('/').filter(Boolean)) {
      const next = at.dirs.get(segment) ?? emptyDir<F>()
      at.dirs.set(segment, next)
      at = next
    }
    at.files.push(file)
  }
  return root
}

function joinLoneDirs<F>(name: string, dir: Dir<F>): [string, Dir<F>] {
  if (dir.dirs.size !== 1 || dir.files.length > 0) return [name, dir]
  const [[childName, child]] = dir.dirs
  return joinLoneDirs(`${name}/${childName}`, child)
}

const fileRow = <F extends ListedFile>(file: F, depth: number, dir: string): FileRow<F> => ({ kind: 'file', id: file.path, file, name: splitRepoPath(file.path).name, dir, depth })

export function flatFileRows<F extends ListedFile>(files: readonly F[]): FileRow<F>[] {
  return files.map((file) => fileRow(file, 0, splitRepoPath(file.path).dir))
}

export function treeFileRows<F extends ListedFile>(files: readonly F[], closed: ReadonlySet<string>): FileRow<F>[] {
  const rows: FileRow<F>[] = []
  const walk = (dir: Dir<F>, depth: number, prefix: string) => {
    for (const [segment, child] of [...dir.dirs].sort(([a], [b]) => a.localeCompare(b))) {
      const [name, inner] = joinLoneDirs(segment, child)
      const id = `${prefix}${name}/`
      const open = !closed.has(id)
      rows.push({ kind: 'dir', id, name, depth, open })
      if (open) walk(inner, depth + 1, id)
    }
    for (const file of dir.files) rows.push(fileRow(file, depth, ''))
  }
  walk(treeOf(files), 0, '')
  return rows
}
