import type { GitRef, GitRefs } from '../../data/git-source'

export type BranchSection = 'local' | 'merged' | 'remote' | 'tag'

export type BranchRow =
  | { readonly kind: 'all'; readonly id: 'all'; readonly depth: 0 }
  | { readonly kind: 'section'; readonly id: string; readonly section: BranchSection; readonly depth: number; readonly open: boolean }
  | { readonly kind: 'folder'; readonly id: string; readonly name: string; readonly depth: number; readonly open: boolean }
  | { readonly kind: 'ref'; readonly id: string; readonly ref: GitRef; readonly label: string; readonly depth: number; readonly current: boolean; readonly elsewhere: boolean }

export const FOLDED_AT_FIRST: ReadonlySet<string> = new Set(['section:merged', 'section:remote', 'section:tag'])

export const shortRefName = (ref: string): string => ref.replace(/^refs\/(?:heads|remotes|tags)\//, '')

const byRecency = (a: GitRef, b: GitRef): number => (b.committedAt ?? 0) - (a.committedAt ?? 0) || a.name.localeCompare(b.name)

const folderOf = (name: string): string | null => {
  const slash = name.indexOf('/')
  return slash > 0 ? name.slice(0, slash) : null
}

export function checkedOutElsewhere(refs: GitRefs, ref: GitRef): boolean {
  return ref.worktree !== null && ref.ref !== refs.head.branch && ref.worktree !== refs.root
}

export function branchRows(refs: GitRefs, query: string, toggled: ReadonlySet<string>): BranchRow[] {
  const wanted = query.trim().toLowerCase()
  const isOpen = (id: string) => wanted !== '' || FOLDED_AT_FIRST.has(id) === toggled.has(id)
  const rows: BranchRow[] = wanted === '' ? [{ kind: 'all', id: 'all', depth: 0 }] : []
  const found = refs.refs.filter((ref) => ref.name.toLowerCase().includes(wanted))

  const pushRef = (ref: GitRef, depth: number, label = ref.name) => {
    rows.push({ kind: 'ref', id: ref.ref, ref, label, depth, current: ref.ref === refs.head.branch, elsewhere: checkedOutElsewhere(refs, ref) })
  }

  const pushGrouped = (group: readonly GitRef[], depth: number, scope: string) => {
    const folders = new Map<string, GitRef[]>()
    for (const ref of group) {
      const folder = folderOf(ref.name)
      if (folder !== null) folders.set(folder, [...(folders.get(folder) ?? []), ref])
    }
    const placed = new Set<string>()
    for (const ref of group) {
      const folder = folderOf(ref.name)
      const members = folder === null ? [] : (folders.get(folder) ?? [])
      if (folder === null || members.length < 2) {
        pushRef(ref, depth)
        continue
      }
      if (placed.has(folder)) continue
      placed.add(folder)
      const id = `folder:${scope}/${folder}`
      const open = isOpen(id)
      rows.push({ kind: 'folder', id, name: folder, depth, open })
      if (open) for (const member of members) pushRef(member, depth + 1, member.name.slice(folder.length + 1))
    }
  }

  const pushSection = (section: BranchSection, depth: number, fill: () => void) => {
    const id = `section:${section}`
    const open = isOpen(id)
    rows.push({ kind: 'section', id, section, depth, open })
    if (open) fill()
  }

  const local = found.filter((ref) => ref.kind === 'branch').sort(byRecency)
  const remote = found.filter((ref) => ref.kind === 'remote').sort(byRecency)
  const tags = found.filter((ref) => ref.kind === 'tag').sort(byRecency)
  const pinned = (ref: GitRef) => ref.ref === refs.head.branch || ref.ref === refs.main

  if (local.length > 0) {
    pushSection('local', 0, () => {
      const current = local.filter((ref) => ref.ref === refs.head.branch)
      for (const ref of [...current, ...local.filter((one) => pinned(one) && !current.includes(one))]) pushRef(ref, 1)
      pushGrouped(local.filter((ref) => !pinned(ref) && !ref.merged), 1, 'local')
      const merged = local.filter((ref) => !pinned(ref) && ref.merged)
      if (merged.length > 0) pushSection('merged', 1, () => pushGrouped(merged, 2, 'merged'))
    })
  }
  if (remote.length > 0) pushSection('remote', 0, () => pushGrouped(remote, 1, 'remote'))
  if (tags.length > 0) pushSection('tag', 0, () => pushGrouped(tags, 1, 'tag'))
  return rows
}
