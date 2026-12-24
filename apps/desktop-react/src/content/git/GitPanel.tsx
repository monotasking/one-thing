import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Plus, Search } from '../../components/icons'
import { FocusScope } from '../../focus/FocusScope'
import { useQuery, useQueryHeld } from '../../data/kernel'
import { GIT_WORKTREE, gitChangesQuery, gitLogQuery, gitRefsQuery, useGitLive } from '../../data/git-source'
import type { GitChangedFile, GitCommitRow, GitRef, GitRefs } from '../../data/git-source'
import { DEFAULT_SPLIT_RATIOS, GIT_DETAIL_SPLIT_ID, GIT_TREE_SPLIT_ID, useSplitPrefs, useSplitRatio } from '../../data/split-prefs'
import { useT } from '../../i18n'
import { Alert, AlertAction, AlertDescription } from '../../ui/Alert'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { Splitter } from '../../ui/Splitter'
import { BranchTree } from './BranchTree'
import { CommitDetail } from './CommitDetail'
import { CommitLog, narrowsLog } from './CommitLog'
import { BranchMenu, CommitMenu, FileMenu } from './GitMenus'
import type { MenuAt } from './GitMenus'
import { LogTools } from './LogTools'
import { NewBranchDialog } from './NewBranchDialog'
import type { BranchStart } from './NewBranchDialog'
import { shortRefName } from './git-branch-tree'
import { openGitChanges } from './git-open'
import { toggledSet, useGitView, useGitViews } from './git-view-store'
import s from './GitPanel.module.css'

type OpenMenu =
  | { readonly on: 'commit'; readonly commit: GitCommitRow | null; readonly at: MenuAt }
  | { readonly on: 'branch'; readonly branch: GitRef; readonly at: MenuAt }
  | { readonly on: 'file'; readonly file: GitChangedFile; readonly at: MenuAt }

const pointOf = (at: { clientX: number; clientY: number }): MenuAt => ({ x: at.clientX, y: at.clientY })

export function headStart(refs: GitRefs): BranchStart {
  const { branch, oid } = refs.head
  return branch === null ? { rev: oid ?? '', name: oid?.slice(0, 7) ?? '' } : { rev: branch, name: shortRefName(branch) }
}

function Waiting() {
  return (
    <div className={s.waiting} aria-hidden="true" data-testid="git-skeleton">
      <span />
      <span />
      <span />
    </div>
  )
}

function GitColumns({ workdir, refs }: { workdir: string; refs: GitRefs }) {
  const t = useT()
  const view = useGitView(workdir)
  const change = useGitViews((state) => state.change)
  const { filter } = view
  const logQuery = gitLogQuery(workdir, filter)
  const log = useQueryHeld(logQuery)
  const worktreeQuery = gitChangesQuery(workdir, { target: GIT_WORKTREE })
  const worktree = useQuery(worktreeQuery)
  useEffect(() => void logQuery.ensure(), [logQuery])
  useEffect(() => void worktreeQuery.ensure(), [worktreeQuery])

  const [activeBranch, setActiveBranch] = useState<string | null>(null)
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const [start, setStart] = useState<BranchStart | null>(null)

  const dirty = (worktree.data?.files.length ?? 0) > 0
  const commits = log.data?.commits
  const settled = commits !== undefined && (worktree.data !== undefined || worktree.error !== undefined)
  const listsWorktree = dirty && !narrowsLog(filter) && (filter.ref === null || filter.ref === refs.head.branch)
  const selected = useMemo(() => {
    if (commits === undefined) return null
    if (view.selected === GIT_WORKTREE ? listsWorktree : commits.some((commit) => commit.oid === view.selected)) return view.selected
    return listsWorktree ? GIT_WORKTREE : (commits[0]?.oid ?? null)
  }, [commits, listsWorktree, view.selected])
  const commit = useMemo(() => commits?.find((one) => one.oid === selected) ?? null, [commits, selected])

  const setFilter = useCallback(
    (patch: Partial<typeof filter>) => change(workdir, (now) => ({ filter: { ...now.filter, ...patch } })),
    [change, workdir],
  )

  const columnsRef = useRef<HTMLDivElement>(null)
  const treeRatio = useSplitRatio(GIT_TREE_SPLIT_ID)
  const detailRatio = useSplitRatio(GIT_DETAIL_SPLIT_ID)
  const setRatio = useSplitPrefs((state) => state.setRatio)
  const closeMenu = () => setMenu(null)

  return (
    <div ref={columnsRef} className={s.columns} style={{ '--git-tree-split': treeRatio, '--git-detail-split': detailRatio } as CSSProperties}>
      <section className={s.tree} aria-label={t('git.branches')}>
        <div className={s.tools}>
          <Input
            size="sm"
            className={s.search}
            prefix={<Search className={s.rowIcon} />}
            value={view.branchQuery}
            onValueChange={(branchQuery) => change(workdir, { branchQuery })}
            placeholder={t('git.findBranch')}
            aria-label={t('git.findBranch')}
          />
          <IconButton icon={Plus} label={t('git.newBranch')} disabled={refs.head.oid === null} onClick={() => setStart(headStart(refs))} testId="git-new-branch-button" />
        </div>
        <BranchTree
          refs={refs}
          query={view.branchQuery}
          toggled={view.toggled}
          scope={filter.ref}
          active={activeBranch}
          onActive={setActiveBranch}
          onScope={(ref) => setFilter({ ref })}
          onToggle={(id) => change(workdir, (now) => ({ toggled: toggledSet(now.toggled, id) }))}
          onMenu={(branch, at) => setMenu({ on: 'branch', branch, at: pointOf(at) })}
        />
      </section>
      <Splitter
        containerRef={columnsRef}
        value={treeRatio}
        max={35}
        defaultValue={DEFAULT_SPLIT_RATIOS[GIT_TREE_SPLIT_ID]}
        label={t('git.treeSplit')}
        liveVar="--git-tree-split"
        onCommit={(ratio) => setRatio(GIT_TREE_SPLIT_ID, ratio)}
      />
      <section className={s.log} aria-label={t('git.commits')} data-git-log="">
        <LogTools workdir={workdir} refs={refs} filter={filter} busy={log.inflight} onChange={setFilter} />
        {log.error && (
          <Alert variant="destructive" className={s.notice}>
            <AlertDescription>{log.error}</AlertDescription>
          </Alert>
        )}
        {settled && log.data ? (
          <CommitLog
            workdir={workdir}
            refs={refs}
            log={log.data}
            filter={filter}
            dirty={dirty}
            selected={selected}
            onSelect={(id) => change(workdir, { selected: id })}
            onScope={(ref) => setFilter({ ref })}
            onMenu={(one, at) => setMenu({ on: 'commit', commit: one, at: pointOf(at) })}
          />
        ) : (
          !log.error && <Waiting />
        )}
      </section>
      <Splitter
        containerRef={columnsRef}
        value={detailRatio}
        min={45}
        defaultValue={DEFAULT_SPLIT_RATIOS[GIT_DETAIL_SPLIT_ID]}
        label={t('git.detailSplit')}
        liveVar="--git-detail-split"
        onCommit={(ratio) => setRatio(GIT_DETAIL_SPLIT_ID, ratio)}
      />
      <section className={s.detail} aria-label={t('git.detail')} data-testid="git-detail">
        {settled && selected !== null && (
          <CommitDetail workdir={workdir} selected={selected} commit={commit} onFileMenu={(file, at) => setMenu({ on: 'file', file, at: pointOf(at) })} />
        )}
      </section>

      {menu?.on === 'commit' && <CommitMenu workdir={workdir} at={menu.at} commit={menu.commit} onClose={closeMenu} onNewBranch={setStart} />}
      {menu?.on === 'branch' && <BranchMenu workdir={workdir} at={menu.at} refs={refs} branch={menu.branch} onClose={closeMenu} onNewBranch={setStart} />}
      {menu?.on === 'file' && selected !== null && (
        <FileMenu
          at={menu.at}
          root={refs.root}
          file={menu.file}
          onClose={closeMenu}
          onOpen={() => openGitChanges({ workdir, target: selected, from: null, name: commit?.subject ?? '' }, menu.file.path)}
          onOpenInNewTab={() => openGitChanges({ workdir, target: selected, from: null, name: commit?.subject ?? '', pin: menu.file.path }, menu.file.path)}
          onHistory={() => setFilter({ path: menu.file.path })}
        />
      )}
      {start && <NewBranchDialog workdir={workdir} refs={refs} start={start} onClose={() => setStart(null)} />}
    </div>
  )
}

export function GitPanel({ workdir }: { workdir: string }) {
  const t = useT()
  useGitLive(workdir)
  const refs = useQuery(gitRefsQuery(workdir))
  const panelRef = useRef<HTMLDivElement>(null)
  const restingTarget = useCallback(() => panelRef.current?.querySelector<HTMLElement>('[data-testid="git-commits"]') ?? panelRef.current, [])

  return (
    <FocusScope scope="git" rootRef={panelRef} restingTarget={restingTarget}>
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.panel} data-testid="git-panel" data-git-workdir={workdir}>
          {refs.error && (
            <Alert variant="destructive" className={s.notice} data-testid="git-error">
              <AlertDescription>{refs.error}</AlertDescription>
              <AlertAction>
                <Button size="xs" onClick={() => void gitRefsQuery(workdir).refetch()}>
                  {t('diff.retry')}
                </Button>
              </AlertAction>
            </Alert>
          )}
          {refs.data ? (
            <GitColumns workdir={workdir} refs={refs.data} />
          ) : refs.data === null ? (
            <p className={s.none} data-testid="git-not-repo">
              {t('diff.notRepo')}
            </p>
          ) : (
            !refs.error && <Waiting />
          )}
        </div>
      )}
    </FocusScope>
  )
}
