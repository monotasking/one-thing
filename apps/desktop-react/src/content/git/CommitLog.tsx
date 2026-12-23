import { useCallback, useMemo } from 'react'
import { GIT_WORKTREE, loadMoreCommits } from '../../data/git-source'
import type { GitCommitRow, GitLog, GitLogFilter, GitRef, GitRefs } from '../../data/git-source'
import { useT } from '../../i18n'
import { VirtualList } from '../../ui/VirtualList'
import type { VirtualRow } from '../../ui/VirtualList'
import { CommitGraph, GIT_ROW_H } from './CommitGraph'
import { REF_ICON } from './BranchTree'
import { layoutGraph } from './git-graph'
import type { GraphRow } from './git-graph'
import { shortWhen } from './git-when'
import s from './GitPanel.module.css'

const LABELS_SHOWN = 2
const LONE_DOT: GraphRow = { lane: 0, color: 0, above: [], through: [], below: [], lanes: 1 }

export function narrowsLog(filter: GitLogFilter): boolean {
  return filter.search !== '' || filter.author !== null || filter.since !== null || filter.path !== ''
}

function labelsAt(refs: GitRefs): ReadonlyMap<string, readonly GitRef[]> {
  const localAt = new Set(refs.refs.filter((ref) => ref.kind === 'branch').map((ref) => `${ref.oid}/${ref.name}`))
  const repeats = (ref: GitRef) => ref.kind === 'remote' && localAt.has(`${ref.oid}/${ref.name.slice(ref.name.indexOf('/') + 1)}`)
  const rank = (ref: GitRef) => (ref.ref === refs.head.branch ? 0 : ref.ref === refs.main ? 1 : ref.kind === 'branch' ? 2 : ref.kind === 'tag' ? 3 : 4)
  const byOid = new Map<string, GitRef[]>()
  for (const ref of refs.refs) if (!repeats(ref)) byOid.set(ref.oid, [...(byOid.get(ref.oid) ?? []), ref])
  for (const list of byOid.values()) list.sort((a, b) => rank(a) - rank(b))
  return byOid
}

function RefLabels({ refs, head }: { refs: readonly GitRef[]; head: string | null }) {
  return (
    <span className={s.labels}>
      {refs.slice(0, LABELS_SHOWN).map((ref) => {
        const Icon = REF_ICON[ref.kind]
        return (
          <span key={ref.ref} className={s.label} data-git-label={ref.ref} data-current={ref.ref === head || undefined}>
            <Icon className={s.labelIcon} aria-hidden="true" />
            <span className={s.name}>{ref.name}</span>
          </span>
        )
      })}
      {refs.length > LABELS_SHOWN && <span className={s.label}>…</span>}
    </span>
  )
}

export function CommitLog({
  workdir,
  refs,
  log,
  filter,
  dirty,
  selected,
  onSelect,
  onScope,
  onMenu,
}: {
  workdir: string
  refs: GitRefs
  log: GitLog
  filter: GitLogFilter
  dirty: boolean
  selected: string | null
  onSelect: (id: string) => void
  onScope: (ref: string) => void
  onMenu: (commit: GitCommitRow | null, at: { clientX: number; clientY: number }) => void
}) {
  const t = useT()
  const narrowed = narrowsLog(filter)
  const showsWorktree = dirty && !narrowed && (filter.ref === null || filter.ref === refs.head.branch)
  const labels = useMemo(() => labelsAt(refs), [refs])
  const graph = useMemo(() => {
    if (narrowed) return null
    return layoutGraph(log.commits, {
      main: refs.refs.find((ref) => ref.ref === refs.main)?.oid ?? null,
      worktreeOn: showsWorktree ? refs.head.oid : null,
      unfinished: log.next !== null,
    })
  }, [log, refs, narrowed, showsWorktree])

  const lead = showsWorktree ? 1 : 0
  const now = Date.now()
  const idAt = (index: number) => (index < lead ? GIT_WORKTREE : log.commits[index - lead].oid)
  const active = useMemo(() => {
    if (selected === GIT_WORKTREE) return lead - 1
    const index = log.commits.findIndex((commit) => commit.oid === selected)
    return index < 0 ? -1 : index + lead
  }, [log, selected, lead])
  const onNearEnd = useCallback(() => loadMoreCommits(workdir, filter), [workdir, filter])

  const rowAt = (index: number): VirtualRow => {
    const lane = graph?.[index] ?? LONE_DOT
    if (index < lead) {
      return {
        key: GIT_WORKTREE,
        selected: selected === GIT_WORKTREE,
        data: { 'data-git-commit': GIT_WORKTREE },
        content: (
          <>
            <CommitGraph row={lane} mark="worktree" />
            <span className={s.name}>{t('git.uncommitted')}</span>
          </>
        ),
      }
    }
    const commit = log.commits[index - lead]
    const isHead = commit.oid === refs.head.oid
    return {
      key: commit.oid,
      selected: commit.oid === selected,
      tone: isHead ? 'head' : undefined,
      data: { 'data-git-commit': commit.oid },
      content: (
        <>
          <CommitGraph row={lane} mark={isHead ? 'head' : 'commit'} />
          <span className={s.name}>{commit.subject}</span>
          <RefLabels refs={labels.get(commit.oid) ?? []} head={refs.head.branch} />
          <span className={s.author}>{commit.author}</span>
          <time className={s.when}>{shortWhen(commit.committedAt, now)}</time>
        </>
      ),
    }
  }

  const count = log.commits.length + lead
  if (count === 0) return <p className={s.none}>{t(narrowed ? 'git.noMatch' : 'git.noCommits')}</p>

  return (
    <VirtualList
      role="listbox"
      label={t('git.commits')}
      count={count}
      rowHeight={GIT_ROW_H}
      active={active}
      row={rowAt}
      onActiveChange={(index) => onSelect(idAt(index))}
      onPick={(_, target) => {
        const ref = target?.closest('[data-git-label]')?.getAttribute('data-git-label')
        if (ref) onScope(ref)
      }}
      onMenu={(index, at) => {
        onSelect(idAt(index))
        onMenu(index < lead ? null : log.commits[index - lead], at)
      }}
      onNearEnd={onNearEnd}
      testId="git-commits"
    />
  )
}
