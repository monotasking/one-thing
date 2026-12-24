import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useT } from '../../i18n'
import { baseNameOf, useFileDetail, useFilesSource } from '../../data/files-source'
import { useLiveTitleStore } from '../../stage/live-title'
import { refId } from '../../workbench/kinds'
import { announce } from '../../ui/a11y/live-region'
import { acceptsTyping, isDirty, textOnScreen, isEditableFile, useViewerInstance, useViewerSource, viewerSaveKey, viewerSaveMutation } from '../../data/viewer-source'
import { useAsyncPending } from '../../data/kernel/react'
import { FileActionsMenu } from '../FileActionsMenu'
import { FileDetailPopover } from '../FileDetailPopover'
import { useFileFloats } from '../file-floats'
import { resolveViewer } from './registry'
import type { ViewerBodyProps } from './registry'
import { FocusScope } from '../../focus/FocusScope'
import { JumpBar } from './JumpBar'
import { ViewerStatusBar } from './ViewerStatusBar'
import { useViewerScroll } from './useViewerScroll'
import { useFileInRepo } from './useFileInRepo'
import { changeBeside, useViewerChanges } from './useViewerChanges'
import { ViewerChangeMap } from './ViewerChangeMap'
import { openWorktreeChange } from '../git/git-open'
import { gitChangesRef, worktreePlace } from '../kinds/git-changes-ref'
import { focusIntoRefAfterCommit } from '../../workbench/focus-into'
import './kinds'
import { SEARCH_SIGIL } from './navigators'
import './keymaps'
import s from './FileViewer.module.css'

export function FileViewer({
  path,
  onReveal,
  strip,
}: {
  path: string
  onReveal?: (path: string) => void
  strip?: ReactNode
}) {
  const t = useT()
  const { file, pending, view, edit } = useViewerInstance(path)
  const ensureFile = useViewerSource((st) => st.ensureFile)
  const reload = useViewerSource((st) => st.reload)
  const loadMore = useViewerSource((st) => st.loadMore)
  const setView = useViewerSource((st) => st.setView)
  const setDraft = useViewerSource((st) => st.setDraft)
  const save = useViewerSource((st) => st.save)
  const saveKey = viewerSaveKey(path)
  const saving = useAsyncPending(viewerSaveMutation, saveKey)

  const setLiveTitle = useLiveTitleStore((st) => st.setLiveTitle)
  const liveName = file?.name ?? (pending ? baseNameOf(pending) : baseNameOf(path))
  const liveDirty = isDirty(file, edit)
  useEffect(() => {
    const id = refId({ kind: 'file', key: path })
    setLiveTitle(id, { text: liveName, dirty: liveDirty, tip: { path } })
    return () => setLiveTitle(id, null)
  }, [path, liveName, liveDirty, setLiveTitle])

  useLayoutEffect(() => {
    void ensureFile(path)
  }, [ensureFile, path])

  const rootRef = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [jumpQuery, setJumpQuery] = useState<string | null>(null)
  const floats = useFileFloats()
  const detail = useFileDetail()
  const openDetail = useFilesSource((st) => st.openDetail)
  const closeDetail = useFilesSource((st) => st.closeDetail)

  const inRepo = useFileInRepo(path)
  const handler = file ? resolveViewer(file) : undefined
  const changes = useViewerChanges(file && acceptsTyping(file) && isEditableFile(file) ? textOnScreen(file, edit) : null, inRepo?.base ?? null)
  const changed = changes !== null && changes.edits.length > 0 ? changes : null
  const lineNow = view.caretLine || view.currentLine || 1
  const showChange = inRepo && changed ? (line: number) => openWorktreeChange(inRepo.workdir, inRepo.path, { line }) : undefined
  const toChange = (step: 1 | -1) => () => {
    const line = changeBeside(changed?.edits ?? [], lineNow, step)
    announce(line === null ? t(step > 0 ? 'compare.noneAfter' : 'compare.noneBefore') : t('viewer.lineReadout', { line: `${line}` }))
    if (line !== null) setView(path, { currentLine: line })
  }
  const bodyProps: ViewerBodyProps | undefined = file
    ? {
        file,
        view,
        onView: (patch) => setView(path, patch),
        onReveal: onReveal ? () => onReveal(file.path) : undefined,
        typing: {
          text: edit.draft,
          base: inRepo?.base ?? null,
          takeFocus: edit.editing && edit.draft === null,
          onText: (text) => setDraft(path, text),
          onShowChange: showChange,
        },
      }
    : undefined
  const lineCount =
    handler?.lineCount && bodyProps ? handler.lineCount(bodyProps) : undefined
  const { onScroll } = useViewerScroll(bodyRef, path)

  const runReload = useCallback(() => {
    void reload(path)
  }, [reload, path])

  const runSave = useCallback(async () => {
    const outcome = await save(path)
    announce(t(outcome.ok ? 'viewer.saved' : 'viewer.saveFailed'))
    return outcome
  }, [save, path, t])

  const viewerKeys = {
    'view.save': acceptsTyping(file) ? () => void (liveDirty && runSave()) : undefined,
    'viewer.gotoLine': lineCount === undefined ? undefined : () => setJumpQuery(''),
    'view.find': lineCount === undefined ? undefined : () => setJumpQuery(SEARCH_SIGIL),
    'change.previous': changed ? toChange(-1) : undefined,
    'change.next': changed ? toChange(1) : undefined,
    'change.swap': showChange && (() => {
      showChange(lineNow)
      if (inRepo) focusIntoRefAfterCommit(refId(gitChangesRef(worktreePlace(inRepo.workdir))), 'open')
    }),
  }

  return (
    <FocusScope
      scope="viewer"
      owner={refId({ kind: 'file', key: path })}
      rootRef={rootRef}
      restingTarget={() => bodyRef.current?.querySelector('textarea') ?? null}
      commands={viewerKeys}
    >
      {({ scopeProps }) => (
        <section
          {...scopeProps}
          className={s.viewer}
          data-testid="file-viewer"
          data-viewer-path={path}
          data-viewer-kind={handler?.id}
          aria-label={t('viewer.label')}
        >
          
          {strip}

          <div className={s.stage}>
            <div
              className={s.body}
              ref={bodyRef}
              data-code-scroller=""
              data-testid="viewer-body"
              onScroll={onScroll}
              onContextMenu={(e) => {
                if (!file) return
                e.preventDefault()
                floats.openMenuAt(e)
              }}
            >
              {jumpQuery !== null && lineCount !== undefined && file && (
                <JumpBar
                  file={file}
                  lineCount={lineCount}
                  initialQuery={jumpQuery}
                  onClose={() => setJumpQuery(null)}
                  onJump={(line) => setView(path, { currentLine: line })}
                />
              )}
              {file && bodyProps && handler ? (
                <handler.Body key={file.path} {...bodyProps} />
              ) : pending ? (
                <p className={s.note} data-testid="viewer-first-load">
                  <span className={s.noteDetail}>{t('viewer.reading')}</span>
                </p>
              ) : (
                <p className={s.note} data-testid="viewer-empty">
                  <span className={s.noteDetail}>{t('viewer.noFile')}</span>
                </p>
              )}
            </div>
            {changed && !view.wrap && handler?.lineCount && lineCount !== undefined && <ViewerChangeMap changes={changed} scrollerRef={bodyRef} />}
          </div>

          <ViewerStatusBar
            t={t}
            file={file}
            view={view}
            lineCount={lineCount}
            status={handler?.status && bodyProps ? handler.status(bodyProps) : undefined}
            statusItems={handler?.statusItems && bodyProps ? handler.statusItems(bodyProps) : []}
            saving={saving}
            saveKey={saveKey}
            savedAt={edit.savedAt}
            saveError={edit.error}
            conflict={edit.conflict}
            dirty={liveDirty}
            reading={pending !== null}
            onSave={() => void runSave()}
            onShowChange={showChange && (() => showChange(lineNow))}
            onJump={() => setJumpQuery('')}
            onFind={() => setJumpQuery(SEARCH_SIGIL)}
            onKeymap={(id) => setView(path, { keymap: id })}
            onLoadMore={() => void loadMore(path)}
            onReload={runReload}
          />

          
          {floats.menuAt && file && (
            <FileActionsMenu
              target={{ path: file.path, name: file.name, type: 'file' }}
              x={floats.menuAt.x}
              y={floats.menuAt.y}
              onClose={floats.closeMenu}
              onDetail={() => {
                floats.openDetailAt(floats.menuAt)
                void openDetail({ path: file.path, name: file.name, type: 'file' })
              }}
            />
          )}
          {detail && floats.detailAt && (
            <FileDetailPopover
              detail={detail}
              x={floats.detailAt.x}
              y={floats.detailAt.y}
              onClose={() => {
                floats.closeDetail()
                closeDetail()
              }}
            />
          )}
        </section>
      )}
    </FocusScope>
  )
}

export { isEditableFile, isDirty }
