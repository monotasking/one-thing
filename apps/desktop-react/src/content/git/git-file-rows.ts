import type { GitChangedFile } from '../../data/git-source'

export type FileRow =
  | { readonly kind: 'dir'; readonly id: string; readonly name: string; readonly depth: number; readonly open: boolean }
  | { readonly kind: 'file'; readonly id: string; readonly file: GitChangedFile; readonly name: string; readonly dir: string; readonly depth: number }

interface Dir {
  readonly dirs: Map<string, Dir>
  readonly files: GitChangedFile[]
}

const emptyDir = (): Dir => ({ dirs: new Map(), files: [] })

export function splitRepoPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/')
  return { dir: path.slice(0, Math.max(slash, 0)), name: path.slice(slash + 1) }
}

function treeOf(files: readonly GitChangedFile[]): Dir {
  const root = emptyDir()
  for (const file of files) {
    let at = root
    for (const segment of splitRepoPath(file.path).dir.split('/').filter(Boolean)) {
      const next = at.dirs.get(segment) ?? emptyDir()
      at.dirs.set(segment, next)
      at = next
    }
    at.files.push(file)
  }
  return root
}

function joinLoneDirs(name: string, dir: Dir): [string, Dir] {
  if (dir.dirs.size !== 1 || dir.files.length > 0) return [name, dir]
  const [[childName, child]] = dir.dirs
  return joinLoneDirs(`${name}/${childName}`, child)
}

const fileRow = (file: GitChangedFile, depth: number, dir: string): FileRow => ({ kind: 'file', id: file.path, file, name: splitRepoPath(file.path).name, dir, depth })

export function flatFileRows(files: readonly GitChangedFile[]): FileRow[] {
  return files.map((file) => fileRow(file, 0, splitRepoPath(file.path).dir))
}

export function treeFileRows(files: readonly GitChangedFile[], closed: ReadonlySet<string>): FileRow[] {
  const rows: FileRow[] = []
  const walk = (dir: Dir, depth: number, prefix: string) => {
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
