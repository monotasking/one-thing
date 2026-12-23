import { useEffect } from 'react'
import { FolderTree } from '../../components/icons'
import { useQuery, useQueryHeld } from '../../data/kernel'
import { GIT_WORKTREE, gitChangesQuery, gitCommitQuery } from '../../data/git-source'
import type { GitChangedFile, GitCommitRow } from '../../data/git-source'
import { useT } from '../../i18n'
import { Alert, AlertDescription } from '../../ui/Alert'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { ChangedFiles } from './ChangedFiles'
import { CopyOid } from './CopyOid'
import { openGitChanges, quoteInChat } from './git-open'
import { toggledSet, useGitView, useGitViews } from './git-view-store'
import { fullWhen } from './git-when'
import s from './GitPanel.module.css'

const BRANCHES_SHOWN = 3

function CommitWords({ workdir, commit }: { workdir: string; commit: GitCommitRow }) {
  const t = useT()
  const query = gitCommitQuery(workdir, commit.oid)
  const full = useQuery(query)
  useEffect(() => void query.ensure(), [query])

  const [title, ...rest] = (full.data?.message ?? commit.subject).split('\n')
  const body = rest.join('\n').trim()
  const branches = full.data?.containedIn ?? []

  return (
    <div className={s.words} data-testid="git-commit-words">
      <h3 className={s.title}>{title}</h3>
      {body && <p className={s.message}>{body}</p>}
      <dl className={s.facts}>
        <dt>{t('git.oid')}</dt>
        <dd>
          <CopyOid oid={commit.oid} />
        </dd>
        <dt>{t('git.author')}</dt>
        <dd>{commit.author}</dd>
        <dt>{t('git.time')}</dt>
        <dd>{fullWhen(commit.committedAt)}</dd>
        {branches.length > 0 && (
          <>
            <dt>{t('git.onBranches')}</dt>
            <dd>
              {branches.slice(0, BRANCHES_SHOWN).join(t('git.listJoin'))}
              {branches.length > BRANCHES_SHOWN && t('git.andMore')}
            </dd>
          </>
        )}
      </dl>
    </div>
  )
}

export function CommitDetail({
  workdir,
  selected,
  commit,
  onFileMenu,
}: {
  workdir: string
  selected: string
  commit: GitCommitRow | null
  onFileMenu: (file: GitChangedFile, at: { clientX: number; clientY: number }) => void
}) {
  const t = useT()
  const { closedDirs } = useGitView(workdir)
  const flat = useGitViews((state) => state.flat)
  const setFlat = useGitViews((state) => state.setFlat)
  const change = useGitViews((state) => state.change)
  const query = gitChangesQuery(workdir, { target: selected })
  const changes = useQueryHeld(query)
  useEffect(() => void query.ensure(), [query])

  const name = commit?.subject ?? ''
  const place = { workdir, target: selected, from: null, name }
  const files = changes.data?.files ?? []

  return (
    <>
      <div className={s.tools}>
        <Button disabled={files.length === 0} onClick={() => openGitChanges(place)}>
          {t('git.showAll')}
        </Button>
        <Button onClick={() => quoteInChat(selected, selected === GIT_WORKTREE ? '' : name)}>{t('git.quote')}</Button>
        <span className={s.gap} />
        <IconButton icon={FolderTree} label={t('git.byDir')} pressed={!flat} onClick={() => setFlat(!flat)} />
      </div>
      {changes.error && (
        <Alert variant="destructive" className={s.notice}>
          <AlertDescription>{changes.error}</AlertDescription>
        </Alert>
      )}
      {files.length > 0 ? (
        <ChangedFiles
          files={files}
          flat={flat}
          closed={closedDirs}
          onToggle={(dir) => change(workdir, (view) => ({ closedDirs: toggledSet(view.closedDirs, dir) }))}
          onOpen={(file) => openGitChanges(place, file.path)}
          onMenu={onFileMenu}
        />
      ) : (
        <p className={s.none}>{changes.data && !changes.stale ? t('git.noFiles') : ''}</p>
      )}
      {commit && <CommitWords workdir={workdir} commit={commit} />}
    </>
  )
}
