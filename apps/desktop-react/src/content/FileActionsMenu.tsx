import { useEffect, useRef, useState } from 'react'
import { Menu, MenuItem, MenuSection, MenuSeparator, Submenu } from '../ui/Menu'
import { announce } from '../ui/a11y/live-region'
import { COPY_FEEDBACK_MS } from '../components/motion'
import { comboText, platformOf } from '../keymap/transitions'
import { copyText } from '../services/clipboard'
import { useT } from '../i18n'
import type { TFn } from '../i18n'
import { canRenameFiles, canSaveFiles, revealKey, revealMutation, useFilesSource } from '../data/files-source'
import { viewerKindOfPath } from '../data/viewer-kinds'
import { resolveViewerByKind } from './viewer/registry'
import { useViewerInstance, useViewerSource } from '../data/viewer-source'
import {
  FILE_OPEN_MODES,
  FILE_OPEN_MODE_LABELS,
  useFileOpenMode,
} from '../data/file-open-mode'
import {
  closeFileEverywhere,
  fileRef,
  openFileInCurrentTarget,
  setFileOpenMode,
} from './viewer/open-target'
import { refId } from '../workbench/kinds'
import { CENTER_REGION } from '../workbench/regions'
import { openStateOf, useWorkbenchStore } from '../workbench/store'
import { leavesOf } from '../workbench/tree'
import s from './FilesPanel.module.css'


export interface FileActionTarget {
  path: string
  name: string
  type: 'file' | 'directory'
  expanded?: boolean
}

export async function copyPathAnnouncing(text: string, t: TFn): Promise<boolean> {
  const ok = await copyText(text)
  announce(t(ok ? 'common.copied' : 'common.copyFailed'))
  return ok
}

function looksEditable(path: string): boolean {
  const kind = viewerKindOfPath(path)
  return kind === 'code' || kind === 'markdown'
}

export function FileActionsMenu({
  target,
  x,
  y,
  onClose,
  onDetail,
  onRename,
  anchor,
  anchorPlace,
}: {
  target: FileActionTarget
  x: number
  y: number
  onClose: () => void
  onDetail: () => void
  onRename?: () => void
  anchor?: () => DOMRect | null
  anchorPlace?: 'below-start' | 'below-end' | 'right-start'
}) {
  const t = useT()
  const mode = useFileOpenMode((st) => st.mode)
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const platform = platformOf(typeof navigator === 'undefined' ? '' : navigator.userAgent)
  const detailKeys = comboText({ meta: true, key: 'i' }, platform)

  const file = target.type === 'file'
  const editingThis = useViewerSource((st) => st.instances[target.path]?.edit.editing === true)
  const regions = useWorkbenchStore((st) => st.regions)
  const hiddenTabs = useWorkbenchStore((st) => st.hidden)
  const panelPath = useWorkbenchStore((st) => st.panelPath)
  const openState = file
    ? openStateOf({ regions, hidden: hiddenTabs, panelPath }, fileRef(target.path))
    : null
  const seat = file ? seatOf(regions, target.path) : null
  const viewModes = (() => {
    if (!file) return null
    const handler = resolveViewerByKind(viewerKindOfPath(target.path))
    if (!handler?.viewModes || !handler.viewModesLabelKey) return null
    return { modes: handler.viewModes, labelKey: handler.viewModesLabelKey }
  })()
  const viewNow = useViewerInstance(target.path).view
  const openLabel = file
    ? t('files.menuOpen')
    : t(target.expanded ? 'files.menuCollapse' : 'files.menuExpand')

  const activate = () => {
    if (file) openFileInCurrentTarget(target.path)
    else void useFilesSource.getState().toggleDir(target.path)
  }

  return (
    <Menu
      x={x}
      y={y}
      anchor={anchor}
      anchorPlace={anchorPlace}
      onClose={onClose}
      label={t('files.rowMenu')}
      minWidth="var(--files-menu-w)"
    >
      <MenuSection>{target.name}</MenuSection>
      <MenuItem
        shortcut={file ? t(FILE_OPEN_MODE_LABELS[mode]) : undefined}
        onClick={() => {
          activate()
          onClose()
        }}
      >
        {openLabel}
      </MenuItem>
      
      {file && looksEditable(target.path) && canSaveFiles() && (
        <MenuItem
          onClick={() => {
            if (editingThis) {
              useViewerSource.getState().setEditing(target.path, false)
            } else {
              openFileInCurrentTarget(target.path)
              useViewerSource.getState().setEditing(target.path, true)
            }
            onClose()
          }}
        >
          {t(editingThis ? 'viewer.editDone' : 'viewer.edit')}
        </MenuItem>
      )}

      
      {file && seat && (
        <MenuItem
          onClick={() => {
            useWorkbenchStore.getState().hideTab(seat.leafId, seat.index)
            onClose()
          }}
        >
          {t('files.menuHide')}
        </MenuItem>
      )}
      {file && openState !== null && (
        <MenuItem
          onClick={() => {
            onClose()
            closeFileEverywhere(target.path)
          }}
        >
          {t('files.menuClose')}
        </MenuItem>
      )}
      {file && (
        <>
          <MenuItem
            onClick={() => {
              openBeside(target.path, 'row')
              onClose()
            }}
          >
            {t('files.menuOpenRight')}
          </MenuItem>
          <MenuItem
            onClick={() => {
              openBeside(target.path, 'col')
              onClose()
            }}
          >
            {t('files.menuOpenBelow')}
          </MenuItem>
        </>
      )}

      
      {file && viewModes && (
        <>
          <MenuSeparator />
          <MenuSection>{t(viewModes.labelKey)}</MenuSection>
          {viewModes.modes.map((mode2) => (
            <MenuItem
              key={mode2.id}
              checked={mode2.on(viewNow)}
              onClick={() => {
                useViewerSource.getState().setView(target.path, mode2.patch)
                onClose()
              }}
            >
              {t(mode2.labelKey)}
            </MenuItem>
          ))}
        </>
      )}

      
      {file && (
        <>
          <MenuSeparator />
          <Submenu
            label={
              <span className={s.menuLine}>
                <span className={s.menuMain}>{t('files.openWith')}</span>
                <span className={s.menuTrail}>{t(FILE_OPEN_MODE_LABELS[mode])}</span>
              </span>
            }
          >
            {FILE_OPEN_MODES.map((option) => (
              <MenuItem
                key={option}
                checked={option === mode}
                onClick={() => {
                  setFileOpenMode(option)
                  onClose()
                }}
              >
                {t(FILE_OPEN_MODE_LABELS[option])}
              </MenuItem>
            ))}
          </Submenu>
        </>
      )}

      <MenuSeparator />
      <MenuItem
        shortcut={detailKeys}
        onClick={() => {
          onClose()
          onDetail()
        }}
      >
        {t('files.detailAction')}
      </MenuItem>
      {onRename && canRenameFiles() && (
        <MenuItem
          onClick={() => {
            onClose()
            onRename()
          }}
        >
          {t('files.menuRename')}
        </MenuItem>
      )}
      <MenuItem
        onClick={() => {
          void copyPathAnnouncing(target.path, t).then((ok) => {
            setCopied(ok)
            clearTimeout(timer.current)
            timer.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
          })
        }}
      >
        <span className={copied ? s.menuDone : undefined}>{t(copied ? 'files.copiedPath' : 'files.copyPath')}</span>
      </MenuItem>
      
      <MenuItem
        onClick={() => {
          onClose()
          if (revealMutation.isPending(revealKey(target.path))) return
          void revealMutation.run(target.path)
        }}
      >
        {t('files.reveal')}
      </MenuItem>
    </Menu>
  )
}

function seatOf(
  regions: Record<string, import('../workbench/tree').PaneNode>,
  path: string,
): { region: string; leafId: string; index: number } | null {
  const id = refId(fileRef(path))
  for (const [region, tree] of Object.entries(regions)) {
    for (const leaf of leavesOf(tree)) {
      const at = leaf.tabs.findIndex((tab) => refId(tab) === id)
      if (at >= 0) return { region, leafId: leaf.id, index: at }
    }
  }
  return null
}

function openBeside(path: string, dir: 'row' | 'col'): void {
  const state = useWorkbenchStore.getState()
  const tree = state.regions[CENTER_REGION]
  const leaves = tree ? leavesOf(tree) : []
  const leaf = leaves.find((l) => l.id === state.focusLeafId) ?? leaves[0]
  if (leaf && leaf.tabs.length > 1) state.splitLeaf(leaf.id, dir)
  openFileInCurrentTarget(path)
}
