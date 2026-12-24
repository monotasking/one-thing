import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FocusScope } from '../../focus/FocusScope'
import type { GitFileText } from '../../data/changes-source'
import { useViewerSource } from '../../data/viewer-source'
import { langOfPath } from '../../data/languages'
import { GIT_WORKTREE } from '../../data/git-source'
import { baseNameOf } from '../../data/files-source'
import { useT } from '../../i18n'
import { useLiveTitleStore } from '../../stage/live-title'
import { Button } from '../../ui/Button'
import { linesOf, withPlainBreaks } from '../code/code-text'
import { ChangedFiles } from '../git/ChangedFiles'
import { toggledSet } from '../git/git-view-store'
import type { GitChangesPlace } from '../kinds/git-changes-ref'
import { refId } from '../../workbench/kinds'
import { focusIntoRefAfterCommit } from '../../workbench/focus-into'
import { fileRef, openFileInCurrentTarget } from '../viewer/open-target'
import { changeAtLine, editsBetween, layoutCompare } from './compare-layout'
import type { CompareShape } from './compare-layout'
import { useCompareOptions } from './compare-options'
import { useCommitSource, useWorktreeSource } from './compare-source'
import type { CompareSource, ListedFile } from './compare-source'
import { compareTabOf, landedInTab, leftTabAt, showInTab, useCompareTab } from './compare-tabs'
import { CompareBody } from './CompareBody'
import type { CompareBodyHandle } from './CompareBody'
import { CompareHeads } from './CompareHeads'
import { CompareLineMenu, lineMenuAt } from './CompareLineMenu'
import type { LineMenuAt } from './CompareLineMenu'
import { ComparePictures } from './ComparePictures'
import { CompareToolbar } from './CompareToolbar'
import s from './CompareView.module.css'

const NARROW_BELOW = 720
const HINT_MS = 4000
const TITLE_COMMIT = 7

const linesIn = (version: GitFileText | null): string[] => (version?.text ? linesOf(withPlainBreaks(version.text)) : [])

function useNarrow(ref: { current: HTMLElement | null }): boolean {
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const view = ref.current
    if (!view || typeof ResizeObserver === 'undefined') return
    const measure = () => setNarrow(view.clientWidth > 0 && view.clientWidth < NARROW_BELOW)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(view)
    return () => observer.disconnect()
  }, [ref])
  return narrow
}

interface Hint {
  readonly step: 1 | -1
  readonly text: string
}

function useHint() {
  const [hint, setHint] = useState<Hint | null>(null)
  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(() => setHint(null), HINT_MS)
    return () => clearTimeout(timer)
  }, [hint])
  return [hint, setHint] as const
}

type Content = 'loading' | 'failed' | 'none' | 'gone' | 'pictures' | 'binary' | 'moved' | 'unchanged' | 'lines'

function contentOf(source: CompareSource): Content {
  const { files, file, before, after, ready, error } = source
  if (files === null) return error ? 'failed' : 'loading'
  if (file === null) return files.length === 0 ? 'none' : 'gone'
  if (before.picture || after.picture) return 'pictures'
  if (!ready) return error ? 'failed' : 'loading'
  if (before.text?.binary || after.text?.binary) return 'binary'
  if ((before.text?.text ?? '') !== (after.text?.text ?? '')) return 'lines'
  return file.from === null ? 'unchanged' : 'moved'
}

function Said({ children }: { children: React.ReactNode }) {
  return <div className={s.said}>{children}</div>
}

function useCompareLayout(source: CompareSource, narrow: boolean, opened: ReadonlySet<number>) {
  const { view, spaces, foldSame } = useCompareOptions()
  const beforeText = source.before.text
  const afterText = source.after.text
  const before = useMemo(() => linesIn(beforeText), [beforeText])
  const after = useMemo(() => linesIn(afterText), [afterText])
  const shape: CompareShape = beforeText === null || afterText === null ? 'whole' : narrow || view === 'merged' ? 'merged' : 'split'
  const cutShort = beforeText?.truncated === true || afterText?.truncated === true
  const edits = useMemo(() => editsBetween(before, after, shape === 'whole' ? 'exact' : spaces, cutShort), [before, after, shape, spaces, cutShort])
  const layout = useMemo(() => layoutCompare({ before, after, edits, shape, foldSame, opened }), [before, after, edits, shape, foldSame, opened])
  return { before, after, shape, layout, cutShort, arrangement: `${shape}|${spaces}|${foldSame}` }
}

function CompareBoard({ source, owner, tabTitle }: { source: CompareSource; owner: string; tabTitle: string | null }) {
  const t = useT()
  const { files, file } = source
  const tab = useCompareTab(owner)
  const viewRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<CompareBodyHandle>(null)
  const narrow = useNarrow(viewRef)
  const markWords = useCompareOptions((state) => state.marks === 'words')
  const [spot, setSpot] = useState<{ path: string; change: number } | null>(null)
  const [unfolded, setUnfolded] = useState<{ path: string | null; ids: ReadonlySet<number> }>({ path: null, ids: new Set() })
  const [closedDirs, setClosedDirs] = useState<ReadonlySet<string>>(new Set())
  const [menu, setMenu] = useState<LineMenuAt | null>(null)
  const [hint, setHint] = useHint()

  const path = file?.path ?? null
  const opened = useMemo<ReadonlySet<number>>(() => (unfolded.path === path ? unfolded.ids : new Set()), [unfolded, path])
  const { before, after, shape, layout, cutShort, arrangement } = useCompareLayout(source, narrow, opened)
  const content = contentOf(source)
  const lined = content === 'lines'
  const count = lined ? layout.changes.length : 0
  const current = spot !== null && spot.path === path && count > 0 ? Math.min(spot.change, count - 1) : null
  const index = files && file ? files.indexOf(file) : -1

  const goTo = useCallback((change: number) => {
    if (path === null) return
    setSpot({ path, change })
    bodyRef.current?.goTo(change)
  }, [path])

  const placed = useRef<string | null>(null)
  useLayoutEffect(() => {
    const already = placed.current
    placed.current = lined ? path : null
    if (path === null || !lined) return
    const { landing, top } = compareTabOf(owner)
    if (landing === null) {
      if (already !== path) bodyRef.current?.scrollTo(top)
      return
    }
    landedInTab(owner, path)
    if (shape === 'whole') return typeof landing === 'object' ? bodyRef.current?.goToLine(landing.line) : undefined
    const change = landing === 'first' ? 0 : landing === 'last' ? count - 1 : changeAtLine(layout.edits, landing.line)
    if (count > 0 && change !== null) goTo(change)
  }, [path, lined, owner, tab.landing, shape, count, layout.edits, goTo])

  const arranged = useRef(arrangement)
  useLayoutEffect(() => {
    if (arranged.current === arrangement) return
    arranged.current = arrangement
    if (current !== null) bodyRef.current?.goTo(current)
  }, [arrangement, current])

  const setLiveTitle = useLiveTitleStore((state) => state.setLiveTitle)
  useEffect(() => {
    if (tabTitle === null || path === null) return
    setLiveTitle(owner, { text: baseNameOf(path), ...(tabTitle ? { crumb: tabTitle } : {}) })
    return () => setLiveTitle(owner, null)
  }, [setLiveTitle, owner, path, tabTitle])

  const showFile = (next: ListedFile, landing: 'first' | 'last' = 'first') => {
    setHint(null)
    showInTab(owner, next.path, landing)
  }
  const fileAt = (step: 1 | -1): ListedFile | undefined => (index < 0 ? undefined : files?.[index + step])
  const toFile = (step: 1 | -1) => {
    const next = fileAt(step)
    return next && (() => showFile(next))
  }
  const toChange = (step: 1 | -1) => {
    const next = (current ?? -1) + step
    if (next >= 0 && next < count) {
      setHint(null)
      goTo(next)
      return
    }
    const neighbour = fileAt(step)
    if (!neighbour) {
      setHint({ step, text: t(step > 0 ? 'compare.noneAfter' : 'compare.noneBefore') })
    } else if (hint?.step === step || !lined) {
      showFile(neighbour, step > 0 ? 'first' : 'last')
    } else {
      setHint({ step, text: t(step > 0 ? 'compare.againNext' : 'compare.againPrevious', { file: baseNameOf(neighbour.path) }) })
    }
  }

  const absolute = path !== null && source.root !== null ? `${source.root}/${path}` : null
  const lineHere = () => {
    const band = current === null ? undefined : layout.changes[current]
    return band && Math.min(band.rightAt < layout.right.length ? layout.edits[current ?? 0].newAt + 1 : after.length, after.length)
  }
  const openFile = absolute !== null && file?.change !== 'deleted' ? (line?: number) => openFileInCurrentTarget(absolute, line ?? lineHere()) : undefined
  const moves = {
    previousChange: file ? () => toChange(-1) : undefined,
    nextChange: file ? () => toChange(1) : undefined,
    previousFile: toFile(-1),
    nextFile: toFile(1),
    openFile: openFile && (() => openFile()),
  }

  const body = () => {
    if (content === 'loading') return <div className={s.skeleton} aria-hidden="true" data-testid="compare-skeleton">{SKELETON.map((width) => <i key={width} style={{ width }} />)}</div>
    if (content === 'failed') {
      return (
        <Said>
          <p role="alert">{source.error}</p>
          <Button onClick={source.retry}>{t('diff.retry')}</Button>
        </Said>
      )
    }
    if (content === 'none') return <Said>{t('git.noFiles')}</Said>
    if (content === 'gone') return <Said>{t('compare.gone')}</Said>
    if (content === 'pictures') return <ComparePictures before={source.before.picture} after={source.after.picture} />
    if (content === 'binary') return <Said>{t('diff.fileBinary')}</Said>
    if (content === 'moved') return <Said>{t('compare.moved')}</Said>
    if (content === 'unchanged') return <Said>{t(file?.change === 'modified' ? 'compare.gone' : 'git.noLines')}</Said>
    return (
      <>
        {cutShort && <p className={s.banner}>{t('compare.cutShort')}</p>}
        {shape !== 'whole' && count === 0 && <p className={s.banner}>{t('compare.sameButSpaces')}</p>}
        <CompareBody
          key={path}
          ref={bodyRef}
          before={before}
          after={after}
          lang={path === null ? null : langOfPath(path)}
          layout={layout}
          shape={shape}
          side={source.after.text === null ? 'before' : 'after'}
          markWords={markWords}
          current={current}
          onCurrent={(change) => path !== null && setSpot({ path, change })}
          onUnfold={(id) => setUnfolded({ path, ids: new Set([...opened, id]) })}
          onLineMenu={(event) => {
            const at = lineMenuAt(event)
            if (!at) return
            event.preventDefault()
            setMenu(at)
          }}
          onLeave={(top) => path !== null && leftTabAt(owner, path, top)}
        />
      </>
    )
  }

  return (
    <FocusScope
      scope="compare"
      owner={owner}
      rootRef={viewRef}
      restingTarget={() => bodyRef.current?.element() ?? viewRef.current}
      commands={{
        'change.previous': moves.previousChange,
        'change.next': moves.nextChange,
        'change.previousFile': moves.previousFile,
        'change.nextFile': moves.nextFile,
        'change.swap': openFile && (() => {
          openFile()
          if (absolute === null) return
          useViewerSource.getState().startEditing(absolute)
          focusIntoRefAfterCommit(refId(fileRef(absolute)), 'open')
        }),
      }}
    >
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.view} tabIndex={-1} data-testid="compare-view" data-compare-file={path ?? undefined} data-compare-content={content}>
          <CompareToolbar
            place={`${index < 0 ? '–' : index + 1} / ${files?.length ?? 0}`}
            count={count}
            narrow={narrow}
            hasLines={lined && shape !== 'whole'}
            moves={moves}
            pickFile={
              files && files.length > 0
                ? (close) => (
                    <ChangedFiles
                      files={files}
                      flat={false}
                      chosen={path}
                      closed={closedDirs}
                      onToggle={(dir) => setClosedDirs((now) => toggledSet(now, dir))}
                      onOpen={(next) => {
                        close()
                        showFile(next)
                      }}
                    />
                  )
                : null
            }
          />
          {file && content !== 'loading' && content !== 'failed' && (
            <CompareHeads file={file} source={source} shape={content === 'pictures' && source.before.picture && source.after.picture ? 'split' : content === 'pictures' ? 'whole' : content === 'lines' ? shape : 'merged'} mapped={lined} />
          )}
          {source.filesCut && <p className={s.banner}>{t('git.filesCut')}</p>}
          {body()}
          <p className={s.hint} role="status" data-shown={hint ? '' : undefined}>
            {hint?.text}
          </p>
          {menu && <CompareLineMenu at={menu} path={absolute} onOpenFile={openFile} onClose={() => setMenu(null)} />}
        </div>
      )}
    </FocusScope>
  )
}

const SKELETON = ['34%', '72%', '58%', '66%', '40%', '70%', '52%']

interface CompareViewProps {
  readonly place: GitChangesPlace
  readonly owner: string
  readonly titled?: boolean
}

function WorktreeCompare({ place, owner, titled }: CompareViewProps) {
  const wanted = useCompareTab(owner).path ?? place.pin ?? null
  return <CompareBoard source={useWorktreeSource(place, wanted)} owner={owner} tabTitle={titled ? '' : null} />
}

function CommitCompare({ place, owner, titled }: CompareViewProps) {
  const wanted = useCompareTab(owner).path ?? place.pin ?? null
  const source = useCommitSource(place, wanted)
  const title = place.from === null ? (source.after.commit?.slice(0, TITLE_COMMIT) ?? '') : place.name
  return <CompareBoard source={source} owner={owner} tabTitle={titled ? title : null} />
}

export function CompareView(props: CompareViewProps) {
  const { target, from } = props.place
  return target === GIT_WORKTREE && from === null ? <WorktreeCompare {...props} /> : <CommitCompare {...props} />
}
