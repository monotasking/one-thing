import { useEffect, useRef, useState } from 'react'
import { RotateCcw, Search } from '../../components/icons'
import { useQuery } from '../../data/kernel'
import { gitAuthorsQuery, refreshGit } from '../../data/git-source'
import type { GitLogFilter, GitRefs } from '../../data/git-source'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { FilterChip } from '../../ui/FilterChip'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { Popover } from '../../ui/Popover'
import { shortRefName } from './git-branch-tree'
import { DAY_MS, startOfDay } from './git-when'
import s from './GitPanel.module.css'

const SEARCH_PAUSE_MS = 200

const PERIODS: readonly { readonly days: number; readonly label: MessageKey }[] = [
  { days: 1, label: 'git.sinceToday' },
  { days: 7, label: 'git.sinceWeek' },
  { days: 31, label: 'git.sinceMonth' },
  { days: 92, label: 'git.sinceQuarter' },
]

function usePausedText(value: string, commit: (text: string) => void): [string, (text: string) => void] {
  const [draft, setDraft] = useState(value)
  const latest = useRef(commit)
  useEffect(() => {
    latest.current = commit
  })
  useEffect(() => setDraft(value), [value])
  useEffect(() => {
    if (draft.trim() === value) return
    const timer = setTimeout(() => latest.current(draft.trim()), SEARCH_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [draft, value])
  return [draft, setDraft]
}

function PathFilter({ path, onChange }: { path: string; onChange: (path: string) => void }) {
  const t = useT()
  const wrapRef = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = usePausedText(path, onChange)
  const label = path === '' ? t('git.path') : (path.split('/').filter(Boolean).at(-1) ?? path)
  return (
    <span ref={wrapRef} className={s.pathPlace}>
      <FilterChip
        name="path"
        label={label}
        on={path !== ''}
        onToggle={() => setOpen((shown) => !shown)}
        onRemove={path === '' ? undefined : () => onChange('')}
        removeLabel={t('git.clearFilter', { name: t('git.path') })}
      />
      {open && (
        <Popover
          x={0}
          y={0}
          anchor={() => wrapRef.current?.getBoundingClientRect() ?? null}
          owner={wrapRef}
          label={t('git.path')}
          restingTarget={() => document.querySelector<HTMLElement>('[data-git-path-filter] input')}
          onClose={() => setOpen(false)}
        >
          <div className={s.pathFilter} data-git-path-filter="">
            <Input
              size="sm"
              value={draft}
              onValueChange={setDraft}
              placeholder={t('git.pathPlaceholder')}
              aria-label={t('git.path')}
              onKeyDown={(event) => {
                if (event.key === 'Enter') setOpen(false)
              }}
            />
          </div>
        </Popover>
      )}
    </span>
  )
}

export function LogTools({ workdir, refs, filter, busy, onChange }: { workdir: string; refs: GitRefs; filter: GitLogFilter; busy: boolean; onChange: (patch: Partial<GitLogFilter>) => void }) {
  const t = useT()
  const authorsQuery = gitAuthorsQuery(workdir)
  const authors = useQuery(authorsQuery).data ?? []
  useEffect(() => void authorsQuery.ensure(), [authorsQuery])
  const [search, setSearch] = usePausedText(filter.search, (text) => onChange({ search: text }))

  const today = startOfDay(Date.now())
  const periods = PERIODS.map(({ days, label }) => ({ value: String(today - (days - 1) * DAY_MS), label: t(label) }))
  const clear = (name: MessageKey) => t('git.clearFilter', { name: t(name) })

  return (
    <div className={s.tools}>
      <Input
        size="sm"
        className={s.search}
        prefix={<Search className={s.rowIcon} />}
        value={search}
        onValueChange={setSearch}
        placeholder={t('git.searchPlaceholder')}
        aria-label={t('git.searchPlaceholder')}
        data-testid="git-search"
      />
      <span className={s.branchChip} data-on={filter.ref !== null || undefined}>
        <FilterChip
          name="branch"
          label={t('git.branch')}
          on={filter.ref !== null}
          value={filter.ref ?? undefined}
          options={refs.refs.map((ref) => ({ value: ref.ref, label: shortRefName(ref.ref) }))}
          searchLabel={t('git.findBranch')}
          onSelect={(ref) => onChange({ ref })}
          onRemove={filter.ref === null ? undefined : () => onChange({ ref: null })}
          removeLabel={clear('git.branch')}
        />
      </span>
      <FilterChip
        name="author"
        label={t('git.author')}
        on={filter.author !== null}
        value={filter.author ?? undefined}
        options={authors.map((author) => ({ value: author, label: author }))}
        searchLabel={t('git.findAuthor')}
        onSelect={(author) => onChange({ author })}
        onRemove={filter.author === null ? undefined : () => onChange({ author: null })}
        removeLabel={clear('git.author')}
      />
      <FilterChip
        name="since"
        label={t('git.time')}
        on={filter.since !== null}
        value={filter.since === null ? undefined : String(filter.since)}
        options={periods}
        onSelect={(since) => onChange({ since: Number(since) })}
        onRemove={filter.since === null ? undefined : () => onChange({ since: null })}
        removeLabel={clear('git.time')}
      />
      <PathFilter path={filter.path} onChange={(path) => onChange({ path })} />
      <span className={s.gap} />
      <IconButton icon={RotateCcw} label={t('diff.refresh')} aria-busy={busy || undefined} onClick={() => refreshGit(refs.root)} testId="git-refresh" />
    </div>
  )
}
