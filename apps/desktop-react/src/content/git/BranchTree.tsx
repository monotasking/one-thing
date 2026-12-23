import { useMemo } from 'react'
import { ChevronDown, ChevronRight, Cloud, Folder, GitBranch, GitCommitHorizontal, Tag } from '../../components/icons'
import type { LucideIcon } from '../../components/icons'
import type { GitRef, GitRefs } from '../../data/git-source'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { VirtualList } from '../../ui/VirtualList'
import type { VirtualRow } from '../../ui/VirtualList'
import { branchRows } from './git-branch-tree'
import type { BranchRow, BranchSection } from './git-branch-tree'
import { GIT_ROW_H } from './CommitGraph'
import s from './GitPanel.module.css'

const SECTION_LABEL: Readonly<Record<BranchSection, MessageKey>> = {
  local: 'git.local',
  merged: 'git.merged',
  remote: 'git.remote',
  tag: 'git.tags',
}

export const REF_ICON: Readonly<Record<GitRef['kind'], LucideIcon>> = { branch: GitBranch, remote: Cloud, tag: Tag }

function Sync({ branch }: { branch: GitRef }) {
  if (!branch.ahead && !branch.behind) return null
  return (
    <span className={s.sync}>
      {branch.ahead ? `↑${branch.ahead}` : ''}
      {branch.behind ? ` ↓${branch.behind}` : ''}
    </span>
  )
}

export function BranchTree({
  refs,
  query,
  toggled,
  scope,
  active,
  onActive,
  onScope,
  onToggle,
  onMenu,
}: {
  refs: GitRefs
  query: string
  toggled: ReadonlySet<string>
  scope: string | null
  active: string | null
  onActive: (id: string) => void
  onScope: (ref: string | null) => void
  onToggle: (id: string) => void
  onMenu: (branch: GitRef, at: { clientX: number; clientY: number }) => void
}) {
  const t = useT()
  const rows = useMemo(() => branchRows(refs, query, toggled), [refs, query, toggled])

  const contentOf = (row: BranchRow): VirtualRow => {
    const base = { key: row.id, depth: row.depth }
    if (row.kind === 'all') {
      return {
        ...base,
        selected: scope === null,
        content: (
          <>
            <span className={s.caret} />
            <GitCommitHorizontal className={s.rowIcon} aria-hidden="true" />
            <span className={s.name}>{t('git.allBranches')}</span>
          </>
        ),
      }
    }
    if (row.kind === 'ref') {
      const Icon = row.elsewhere ? Folder : REF_ICON[row.ref.kind]
      return {
        ...base,
        selected: scope === row.ref.ref,
        tone: row.current ? 'current' : undefined,
        data: { 'data-git-ref': row.ref.ref },
        content: (
          <>
            <span className={s.caret} />
            <Icon className={s.rowIcon} aria-hidden="true" />
            <span className={s.name}>{row.label}</span>
            {row.current && <span className="visually-hidden">{t('git.current')}</span>}
            {row.elsewhere && <span className={s.aside}>{t('git.elsewhere')}</span>}
            <Sync branch={row.ref} />
          </>
        ),
      }
    }
    const Caret = row.open ? ChevronDown : ChevronRight
    return {
      ...base,
      open: row.open,
      tone: row.kind,
      content: (
        <>
          <Caret className={s.caret} aria-hidden="true" />
          {row.kind === 'folder' && <Folder className={s.rowIcon} aria-hidden="true" />}
          <span className={s.name}>{row.kind === 'folder' ? row.name : t(SECTION_LABEL[row.section])}</span>
        </>
      ),
    }
  }

  if (rows.length === 0) return <p className={s.none}>{t('git.noBranch')}</p>

  return (
    <VirtualList
      role="tree"
      label={t('git.branches')}
      count={rows.length}
      rowHeight={GIT_ROW_H}
      active={rows.findIndex((row) => row.id === active)}
      row={(index) => contentOf(rows[index])}
      onActiveChange={(index) => onActive(rows[index].id)}
      onPick={(index) => {
        const row = rows[index]
        if (row.kind === 'all') onScope(null)
        else if (row.kind === 'ref') onScope(row.ref.ref)
        else onToggle(row.id)
      }}
      onFold={(index) => onToggle(rows[index].id)}
      onMenu={(index, at) => {
        const row = rows[index]
        if (row?.kind !== 'ref') return
        onActive(row.id)
        onMenu(row.ref, at)
      }}
      testId="git-branches"
    />
  )
}
