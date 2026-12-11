import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useT } from '../../i18n'
import { baseNameOf, useFileDetail, useFilesSource } from '../../data/files-source'
import { useLiveTitleStore } from '../../stage/live-title'
import { refId } from '../../workbench/kinds'
import { announce } from '../../ui/a11y/live-region'
import { isDirty, isEditableFile, useViewerInstance, useViewerSource, viewerSaveKey, viewerSaveMutation } from '../../data/viewer-source'
import { useAsyncPending } from '../../data/kernel/react'
import { FileActionsMenu } from '../FileActionsMenu'
import { FileDetailPopover } from '../FileDetailPopover'
import { useFileFloats } from '../file-floats'
import { resolveViewer } from './registry'
import type { ViewerBodyProps } from './registry'
import { FocusScope } from '../../focus/FocusScope'
import { JumpBar } from './JumpBar'
import { ViewerEditArea } from './ViewerEditArea'
import { ViewerStatusBar } from './ViewerStatusBar'
import { useViewerScroll } from './useViewerScroll'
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
  const setEditing = useViewerSource((st) => st.setEditing)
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

  const handler = file ? resolveViewer(file) : undefined
  const bodyProps: ViewerBodyProps | undefined = file
    ? {
        file,
        view,
        onView: (patch) => setView(path, patch),
        onReveal: onReveal ? () => onReveal(file.path) : undefined,
      }
    : undefined
  const lineCount =
    handler?.lineCount && bodyProps ? handler.lineCount(bodyProps) : undefined
  const { onScroll } = useViewerScroll(bodyRef, { currentLine: view.currentLine, path })

  const runReload = useCallback(() => {
    void reload(path)
  }, [reload, path])

  const runSave = useCallback(async () => {
    const outcome = await save(path)
    announce(t(outcome.ok ? 'viewer.saved' : 'viewer.saveFailed'))
    return outcome
  }, [save, path, t])

  const viewerKeys = {
    'view.save': edit.editing ? () => void runSave() : undefined,
    'viewer.gotoLine': lineCount === undefined ? undefined : () => setJumpQuery(''),
    'view.find': lineCount === undefined ? undefined : () => setJumpQuery(SEARCH_SIGIL),
  }

  return (
    <FocusScope scope="viewer" rootRef={rootRef} commands={viewerKeys}>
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

          <div
            className={s.body}
            ref={bodyRef}
            data-testid="viewer-body"
            onScroll={onScroll}
            onContextMenu={(e) => {
              if (!file) return
              if ((e.target as HTMLElement).closest('textarea')) return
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
              edit.editing ? (
                <ViewerEditArea
                  key={file.path}
                  file={file}
                  draft={edit.draft ?? ''}
                  onDraft={(text) => setDraft(path, text)}
                  t={t}
                />
              ) : (
                <handler.Body key={file.path} {...bodyProps} />
              )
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
            editing={edit.editing}
            reading={pending !== null}
            onSave={() => void runSave()}
            onEditDone={() => setEditing(path, false)}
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
