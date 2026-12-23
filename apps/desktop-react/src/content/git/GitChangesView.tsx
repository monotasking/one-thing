import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { FocusScope } from '../../focus/FocusScope'
import { useQuery } from '../../data/kernel'
import { GIT_WORKTREE, gitChangesQuery, gitCommitQuery, gitPatchQuery, useGitLive } from '../../data/git-source'
import type { GitChangedFile, GitChanges, GitPatch } from '../../data/git-source'
import { useT } from '../../i18n'
import { Alert, AlertDescription } from '../../ui/Alert'
import { Button } from '../../ui/Button'
import { Diff } from '../blocks/kinds/diff/Diff'
import type { DiffHunk } from '../model/blocks'
import type { GitChangesPlace } from '../kinds/git-changes-ref'
import { ChangeLetter, LineCounts } from './ChangedFileRow'
import { CopyOid } from './CopyOid'
import { changesTitleOf, useFileRequests } from './git-open'
import { fullWhen } from './git-when'
import s from './GitChangesView.module.css'

const SHOWN_LINES_MAX = 1500
const CONTEXT_LINES = 8
const GUESSED_LINES_MAX = 200
const NEAR = '800px'

const LINE_KIND = { context: 'ctx', add: 'add', delete: 'del' } as const

export function diffHunksOf(patch: GitPatch): DiffHunk[] {
  return patch.hunks.map((hunk, index) => ({
    ...(index === 0 && hunk.newStart <= 1 && hunk.section === '' ? {} : { header: hunk.section || ' ' }),
    oldStart: hunk.oldStart,
    newStart: hunk.newStart,
    lines: hunk.lines.map((line) => ({ kind: LINE_KIND[line.kind], text: line.text.replace(/\r$/, '') })),
  }))
}

const linesIn = (file: GitChangedFile): number => (file.lines ? file.lines.added + file.lines.deleted : 0)

function FileDiff({ workdir, changes, file }: { workdir: string; changes: GitChanges; file: GitChangedFile }) {
  const t = useT()
  const query = gitPatchQuery(workdir, { base: changes.base, target: changes.target, path: file.path, ...(file.from ? { from: file.from } : {}) })
  const patch = useQuery(query)
  useEffect(() => void query.ensure(), [query])
  const hunks = useMemo(() => (patch.data ? diffHunksOf(patch.data) : []), [patch.data])

  if (patch.error) {
    return (
      <Alert variant="destructive" className={s.notice}>
        <AlertDescription>{patch.error}</AlertDescription>
      </Alert>
    )
  }
  if (!patch.data) {
    const guess = Math.min(linesIn(file) + CONTEXT_LINES, GUESSED_LINES_MAX)
    return <div className={s.guess} style={{ '--git-lines': guess } as CSSProperties} aria-hidden="true" />
  }
  if (patch.data.binary) return <p className={s.said}>{t('diff.fileBinary')}</p>
  if (hunks.length === 0) return <p className={s.said}>{t(file.from ? 'git.onlyRenamed' : 'git.noLines')}</p>
  return (
    <>
      <div className={s.code}>
        <Diff model={{ kind: 'diff', file: file.path, source: '', hunks, stat: { add: file.lines?.added ?? 0, del: file.lines?.deleted ?? 0 } }} />
      </div>
      {patch.data.truncated && <p className={s.said}>{t('git.patchCut')}</p>}
    </>
  )
}

const FileSection = memo(function FileSection({ workdir, changes, file, wanted }: { workdir: string; changes: GitChanges; file: GitChangedFile; wanted: boolean }) {
  const t = useT()
  const ref = useRef<HTMLElement>(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  const [insisted, setInsisted] = useState(false)
  const huge = linesIn(file) > SHOWN_LINES_MAX && !insisted

  useEffect(() => {
    const section = ref.current
    if (!section || near) return
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setNear(true), {
      root: section.closest('[data-git-changes-scroll]'),
      rootMargin: NEAR,
    })
    observer.observe(section)
    return () => observer.disconnect()
  }, [near])

  return (
    <section ref={ref} className={s.file} data-git-section={file.path}>
      <header className={s.fileHead}>
        <ChangeLetter change={file.change} />
        <span className={s.path}>
          {file.from && <span className={s.was}>{`${file.from} → `}</span>}
          {file.path}
        </span>
        <LineCounts lines={file.lines} />
      </header>
      {huge ? (
        <div className={s.said}>
          <Button onClick={() => setInsisted(true)}>{t('git.showHuge', { count: linesIn(file) })}</Button>
        </div>
      ) : near || wanted ? (
        <FileDiff workdir={workdir} changes={changes} file={file} />
      ) : (
        <div className={s.guess} style={{ '--git-lines': Math.min(linesIn(file) + CONTEXT_LINES, GUESSED_LINES_MAX) } as CSSProperties} aria-hidden="true" />
      )}
    </section>
  )
})

function CommitLine({ workdir, oid }: { workdir: string; oid: string }) {
  const query = gitCommitQuery(workdir, oid)
  const commit = useQuery(query).data
  useEffect(() => void query.ensure(), [query])
  return (
    <p className={s.about}>
      <CopyOid oid={oid} />
      {commit && <span>{commit.author}</span>}
      {commit && <time>{fullWhen(commit.committedAt)}</time>}
    </p>
  )
}

function useScrollToWanted(scrollRef: { current: HTMLElement | null }, owner: string, ready: boolean): string | null {
  const request = useFileRequests((state) => state.byTab[owner])
  const wanted = request?.path ?? null
  useLayoutEffect(() => {
    if (!ready || wanted === null) return
    const section = [...(scrollRef.current?.querySelectorAll('[data-git-section]') ?? [])].find((one) => one.getAttribute('data-git-section') === wanted)
    section?.scrollIntoView({ block: 'start' })
  }, [scrollRef, ready, wanted, request?.at])
  return wanted
}

export function GitChangesView({ place, owner }: { place: GitChangesPlace; owner: string }) {
  const t = useT()
  const { workdir, target, from } = place
  useGitLive(workdir)
  const query = gitChangesQuery(workdir, { target, ...(from ? { from } : {}) })
  const changes = useQuery(query)
  useEffect(() => void query.ensure(), [query])
  const scrollRef = useRef<HTMLDivElement>(null)
  const wanted = useScrollToWanted(scrollRef, owner, changes.data !== undefined)
  const restingTarget = useCallback(() => scrollRef.current, [])
  const isCommit = target !== GIT_WORKTREE && from === null && !target.startsWith('refs/')

  return (
    <FocusScope scope="git" owner={owner} restingTarget={restingTarget}>
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.view} data-testid="git-changes">
          <div ref={scrollRef} className={s.scroll} tabIndex={-1} data-git-changes-scroll="">
            <div className={s.head}>
              <h2 className={s.title}>{changesTitleOf(place)}</h2>
              {isCommit && <CommitLine workdir={workdir} oid={target} />}
            </div>
            {changes.error && (
              <Alert variant="destructive" className={s.notice}>
                <AlertDescription>{changes.error}</AlertDescription>
              </Alert>
            )}
            {changes.data?.files.map((file) => (
              <FileSection key={file.path} workdir={workdir} changes={changes.data as GitChanges} file={file} wanted={file.path === wanted} />
            ))}
            {changes.data?.files.length === 0 && <p className={s.said}>{t('git.noFiles')}</p>}
            {changes.data?.truncated && <p className={s.said}>{t('git.filesCut')}</p>}
          </div>
        </div>
      )}
    </FocusScope>
  )
}
