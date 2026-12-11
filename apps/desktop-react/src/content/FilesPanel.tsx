import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronsUp, Info, RotateCcw } from '../components/icons'
import { ButtonBase } from '../ui/ButtonBase'
import { IconButton } from '../ui/IconButton'
import { Splitter } from '../ui/Splitter'
import { useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { useExposeStore } from '../expose/store'
import {
  dirsQuery,
  flattenTree,
  isUnder,
  renameCollidesHere,
  renamedPathOf,
  renameMutation,
  revealMutation,
  useDirStates,
  useFileDetail,
  useFilesSource,
} from '../data/files-source'
import type { FileFailure } from '../data/files-source'
import { useFileOpenMode } from '../data/file-open-mode'
import {
  DEFAULT_SPLIT_RATIOS,
  FILES_SPLIT_ID,
  SPLIT_MAX,
  SPLIT_MIN,
  useSplitPrefs,
  useSplitRatio,
} from '../data/split-prefs'
import { FileActionsMenu } from './FileActionsMenu'
import { FileDetailPopover } from './FileDetailPopover'
import { FocusScope } from '../focus/FocusScope'
import { activateScopeAfterCommit } from '../focus/after-commit'
import { focusTree } from '../focus/registry'
import { anchorBeside } from './file-floats'
import type { BesideAnchor } from './file-floats'
import { NoWorkdirNotice } from './files/NoWorkdirNotice'
import { RootCrumbs } from './files/RootCrumbs'
import { TreeEntryRow, depthVar } from './files/TreeEntryRow'
import { useContentDrag } from '../workbench/useContentDrag'
import { dirRef } from './kinds/dir-ref'
import type { EntryRow } from './files/TreeEntryRow'
import { useRowWindow } from './files/useRowWindow'
import { FileViewer } from './viewer/FileViewer'
import { closeFileEverywhere, fileRef, openFileInCurrentTarget } from './viewer/open-target'
import { openStateOf, useWorkbenchStore } from '../workbench/store'
import { leavesOf } from '../workbench/tree'
import { refId } from '../workbench/kinds'
import { SoloLeafStrip } from '../workbench/LeafStrip'
import s from './FilesPanel.module.css'


const NOTE_LABELS: Record<'empty' | FileFailure, MessageKey> = {
  empty: 'files.dirEmpty',
  denied: 'files.dirDenied',
  missing: 'files.dirMissing',
  failed: 'files.dirFailed',
}

export function FilesPanel({ root }: { root: string }) {
  const t = useT()
  const sessionId = useExposeStore((st) => st.envSessionId)
  const sessionRoot = useFilesSource((st) => st.root)
  const rootOrigin = useFilesSource((st) => st.rootOrigin)
  const expanded = useFilesSource((st) => st.expanded)
  const dirPaths = useMemo(
    () => [root, ...Object.keys(expanded).filter((path) => isUnder(path, root))],
    [root, expanded],
  )
  const dirs = useDirStates(dirPaths)
  const detail = useFileDetail()
  const toggleDir = useFilesSource((st) => st.toggleDir)
  const collapseAll = useFilesSource((st) => st.collapseAll)
  const retryDir = useFilesSource((st) => st.retryDir)
  const refresh = useFilesSource((st) => st.refresh)
  const openDetail = useFilesSource((st) => st.openDetail)
  const closeDetail = useFilesSource((st) => st.closeDetail)

  const panelPath = useWorkbenchStore((st) => st.panelPath)
  const regions = useWorkbenchStore((st) => st.regions)
  const hiddenTabs = useWorkbenchStore((st) => st.hidden)
  const restoreHidden = useWorkbenchStore((st) => st.restoreHidden)
  const openStateOfPath = useCallback(
    (path: string) => openStateOf({ regions, hidden: hiddenTabs, panelPath }, fileRef(path)),
    [regions, hiddenTabs, panelPath],
  )
  const openFile = openFileInCurrentTarget
  const closeViewer = useCallback(() => {
    if (panelPath) closeFileEverywhere(panelPath)
  }, [panelPath])
  const openMode = useFileOpenMode((st) => st.mode)
  const panelPathHere = panelPath !== null && isUnder(panelPath, root) ? panelPath : null
  const openPath = panelPathHere
  const viewerOpen = openPath !== null
  const splitOpen = viewerOpen && openMode === 'panel'

  const [selected, setSelected] = useState<string | null>(null)
  const [menuAnchor, setMenuAnchor] = useState<BesideAnchor | null>(null)
  const [detailAnchor, setDetailAnchor] = useState<BesideAnchor | null>(null)
  const [menuRow, setMenuRow] = useState<EntryRow | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [spins, setSpins] = useState(0)

  const splitRef = useRef<HTMLDivElement>(null)
  const splitRatio = useSplitRatio(FILES_SPLIT_ID)
  const setSplitRatio = useSplitPrefs((st) => st.setRatio)

  const panelRef = useRef<HTMLDivElement>(null)
  const onEscape = useCallback(() => {
    if (menuAnchor || detail) return false
    if (!splitOpen) return false
    closeViewer()
    return true
  }, [menuAnchor, detail, splitOpen, closeViewer])

  useEffect(() => {
    void dirsQuery.get(root).ensure()
  }, [root])

  const rows = useMemo(() => flattenTree(root, dirs, expanded), [root, dirs, expanded])
  const { bodyRef, onScroll, shown, padTop, padBottom } = useRowWindow(rows)

  const dragRow = useRef<EntryRow | null>(null)
  const startRowDrag = useContentDrag({
    ref: () => {
      const row = dragRow.current
      if (!row) return null
      return row.type === 'directory' ? dirRef(row.path) : fileRef(row.path)
    },
  })

  const openMenuFor = useCallback((row: EntryRow, rowRect: () => DOMRect | null) => {
    setSelected(row.path)
    setMenuRow(row)
    setMenuAnchor(anchorBeside(() => panelRef.current, rowRect))
  }, [])

  const dismissMenu = useCallback(() => {
    setMenuRow(null)
    setMenuAnchor(null)
  }, [])

  const startRename = useCallback((row: EntryRow) => {
    setSelected(row.path)
    setRenaming(row.path)
    activateScopeAfterCommit('files', { reason: 'open' })
  }, [])

  const commitRename = useCallback((row: EntryRow, draft: string) => {
    setRenaming(null)
    activateScopeAfterCommit('files', { reason: 'open' })
    const name = draft.trim()
    if (!name || name === row.name) return
    if (renameCollidesHere({ path: row.path, name })) {
      void renameMutation.run({ path: row.path, name })
      return
    }
    setSelected(renamedPathOf(row.path, name))
    void renameMutation.run({ path: row.path, name }).then((renamed) => {
      if (renamed === undefined) setSelected((at) => (at === renamedPathOf(row.path, name) ? row.path : at))
    })
  }, [])

  const cancelRename = useCallback(() => {
    setRenaming(null)
    activateScopeAfterCommit('files', { reason: 'open' })
  }, [])

  const openDetailFor = useCallback(
    (row: { path: string; name: string; type: 'file' | 'directory' }, anchor: BesideAnchor) => {
      setSelected(row.path)
      setDetailAnchor(anchor)
      void openDetail({ path: row.path, name: row.name, type: row.type })
    },
    [openDetail],
  )

  const noWorkdir = rootOrigin === 'home' && sessionRoot === root

  const wantViewer = useRef(false)
  const [openTick, setOpenTick] = useState(0)
  useEffect(() => {
    if (!wantViewer.current) return
    if (focusTree.activateScope('viewer', { reason: 'open' })) wantViewer.current = false
  }, [openTick, viewerOpen, openPath])

  const [current, setCurrent] = useState<{ row: EntryRow; el: HTMLElement } | null>(null)
  const onCurrent = useCallback((row: EntryRow, el: HTMLElement | null) => {
    setCurrent((at) => {
      if (el) return { row, el }
      return at && at.row.path === row.path ? null : at
    })
  }, [])

  const filesKeys = {
    'files.detail': current
      ? () =>
          openDetailFor(
            current.row,
            anchorBeside(
              () => panelRef.current,
              () => (current.el.isConnected ? current.el.getBoundingClientRect() : null),
            ),
          )
      : undefined,
  }

  const restingTarget = useCallback(() => {
    const body = bodyRef.current
    if (!body) return panelRef.current
    const hit
      = body.querySelector('[data-files-rename]')
        ?? body.querySelector('[data-file-selected="true"]')
        ?? body.querySelector('[data-file-path]')
    return hit instanceof HTMLElement ? hit : panelRef.current
  }, [bodyRef, panelRef])

  return (
    <FocusScope
      scope="files"
      rootRef={panelRef}
      restingTarget={restingTarget}
      onEscape={onEscape}
      commands={filesKeys}
    >
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.panel} data-testid="files-panel">
          <div className={s.head} data-panel-head="">
            
            <nav
              className={s.crumbs}
              aria-label={t('files.breadcrumb')}
              data-testid="files-root"
              data-root={root ?? ''}
            >
              
              <RootCrumbs
                root={root}
                status="ready"
                t={t}
                onJump={(at) => retargetFilesRoot(root, at)}
              />
            </nav>
            
            <IconButton
              icon={ChevronsUp}
              size="md"
              label={t('files.collapseAll')}
              disabled={dirPaths.length <= 1}
              onClick={() => collapseAll(root)}
            />
            
            <IconButton
              icon={RotateCcw}
              size="md"
              className={s.headSpin}
              style={{ '--files-spin': spins } as CSSProperties}
              label={t('files.refresh')}
              onClick={() => {
                setSpins((n) => n + 1)
                void refresh(root)
              }}
            />
          </div>

          {noWorkdir && <NoWorkdirNotice sessionId={sessionId} t={t} />}

          
          <div
            className={s.split}
            ref={splitRef}
            data-viewer={splitOpen ? 'open' : 'closed'}
            style={{ '--files-split': `${splitRatio}` } as CSSProperties}
          >
          <div
            className={s.body}
            ref={bodyRef}
            id="files-tree-column"
            aria-label={t('files.treeLabel')}
            data-testid="files-tree"
            onScroll={onScroll}
          >
            
            {padTop > 0 && <div style={{ height: padTop }} aria-hidden="true" />}
            {shown.map((row) =>
              row.kind === 'skeleton' ? (
                <div
                  key={row.id}
                  className={s.skelRow}
                  style={depthVar(row.depth)}
                  role={row.bar === 1 ? 'status' : undefined}
                  aria-label={row.bar === 1 ? t('files.dirLoading') : undefined}
                >
                  <span
                    className={row.bar === 1 ? `${s.skelBar} ${s.skelBar1}` : `${s.skelBar} ${s.skelBar2}`}
                    aria-hidden="true"
                  />
                </div>
              ) : row.kind === 'note' ? (
                <div key={row.id} className={s.note} style={depthVar(row.depth)}>
                  <span className={row.note === 'empty' ? s.noteEmpty : s.noteFail}>
                    {t(NOTE_LABELS[row.note])}
                  </span>
                  {row.error && <span className={s.noteDetail}>{row.error}</span>}
                  {row.note !== 'empty' && (
                    <ButtonBase className={s.noteRetry} onClick={() => void retryDir(row.dir)}>
                      {t('files.retry')}
                    </ButtonBase>
                  )}
                </div>
              ) : (
                <TreeEntryRow
                  key={row.path}
                  row={row}
                  t={t}
                  selected={selected === row.path}
                  openState={openStateOfPath(row.path)}
                  onRestore={() => restoreHidden(refId(fileRef(row.path)))}
                  onActivate={(viaKeyboard) => {
                    setSelected(row.path)
                    if (row.type === 'directory') {
                      void toggleDir(row.path)
                      return
                    }
                    wantViewer.current = viaKeyboard
                    if (viaKeyboard) setOpenTick((n) => n + 1)
                    openFile(row.path)
                  }}
                  onCurrent={onCurrent}
                  onMenu={(origin) => openMenuFor(row, origin)}
                  renaming={
                    renaming === row.path
                      ? { onCommit: (draft) => commitRename(row, draft), onCancel: cancelRename }
                      : undefined
                  }
                  onDragPointerDown={(e) => {
                    dragRow.current = row
                    startRowDrag(e)
                  }}
                />
              ),
            )}
            {padBottom > 0 && <div style={{ height: padBottom }} aria-hidden="true" />}
          </div>

            
            {splitOpen && (
              <Splitter
                containerRef={splitRef}
                value={splitRatio}
                min={SPLIT_MIN}
                max={SPLIT_MAX}
                defaultValue={DEFAULT_SPLIT_RATIOS[FILES_SPLIT_ID]}
                label={t('files.splitLabel')}
                controls="files-tree-column"
                liveVar="--files-split"
                testId="files-splitter"
                onCommit={(next) => setSplitRatio(FILES_SPLIT_ID, next)}
              />
            )}
            
            {splitOpen && openPath && (
              <FileViewer
                path={openPath}
                strip={
                  <SoloLeafStrip
                    contentRef={fileRef(openPath)}
                    onClose={closeViewer}
                    testId="viewer-strip"
                  />
                }
                onReveal={(path) => void revealMutation.run(path)}
              />
            )}
          </div>


          
          {!splitOpen && (
          <p className={s.hint} data-panel-hint="">
            <Info className={s.hintIcon} strokeWidth={1.75} aria-hidden="true" />
            <span className={s.hintText}>{t('files.hint')}</span>
          </p>
          )}

          
          {menuRow && menuAnchor && (
            <FileActionsMenu
              target={{
                path: menuRow.path,
                name: menuRow.name,
                type: menuRow.type,
                expanded: menuRow.expanded,
              }}
              x={menuAnchor.at.x}
              y={menuAnchor.at.y}
              anchor={menuAnchor.get}
              anchorPlace="right-start"
              onClose={dismissMenu}
              onDetail={() => openDetailFor(menuRow, menuAnchor)}
              onRename={() => startRename(menuRow)}
            />
          )}

          {detail && detailAnchor && (
            <FileDetailPopover
              detail={detail}
              x={detailAnchor.at.x}
              y={detailAnchor.at.y}
              anchor={detailAnchor.get}
              anchorPlace="right-start"
              onClose={() => {
                setDetailAnchor(null)
                closeDetail()
              }}
            />
          )}

        </div>
      )}
    </FocusScope>
  )
}

export function retargetFilesRoot(from: string, to: string): void {
  if (!to || to === from) return
  const store = useWorkbenchStore.getState()
  const fromRef = dirRef(from)
  const id = refId(fromRef)
  for (const tree of Object.values(store.regions)) {
    for (const leaf of leavesOf(tree)) {
      if (!leaf.tabs.some((tab) => refId(tab) === id)) continue
      store.replaceRef(leaf.id, fromRef, dirRef(to))
      store.rememberRoot(to)
      return
    }
  }
}
