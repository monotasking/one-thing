import { hasViewerInstance, useViewerSource } from '../../data/viewer-source'
import { homePathFailureText, isHomeRelativePath, resolveHomePath } from '../../data/files-source'
import { notify } from '../../services/notify'
import { t } from '../../i18n'
import { NEW_FLOAT_REGION, regionOfFileOpenMode, useFileOpenMode } from '../../data/file-open-mode'
import { useWorkbenchStore, regionOfRefIn } from '../../workbench/store'
import { floatRegion } from '../../workbench/regions'
import { refId } from '../../workbench/kinds'
import { leafHoldingKindIn, leavesOf, seatOfRefIn } from '../../workbench/tree'
import { useStageStore } from '../../stage/store'
import { nextFloatId } from '../../stage/placement'
import { textSymbolLocator } from './symbol-locator'
import type { SymbolLocator } from './symbol-locator'
import type { FileOpenMode } from '../../data/file-open-mode'
import type { ContentRef } from '../../workbench/kinds'
import type { RegionId } from '../../workbench/regions'


export const fileRef = (path: string): ContentRef => ({ kind: 'file', key: path })

function regionForMode(mode: FileOpenMode, ref: ContentRef): RegionId | 'panel' {
  const region = regionOfFileOpenMode(mode)
  if (region !== NEW_FLOAT_REGION) return region
  const already = regionOfRefIn(useWorkbenchStore.getState().regions, refId(ref))
  if (already?.startsWith('float:')) return already
  const winId = nextFloatId()
  useStageStore.getState().ensureFloatRect(winId)
  return floatRegion(winId)
}

export function openRefByFileMode(ref: ContentRef): RegionId | 'panel' {
  const mode = useFileOpenMode.getState().mode
  const workbench = useWorkbenchStore.getState()
  const seat = seatOfRefIn(workbench.regions, refId(ref))
  if (seat) {
    workbench.activateTab(seat.leafId, seat.index)
    useStageStore.getState().revealRegion(seat.region)
    return seat.region
  }
  const home = mode === 'panel' ? null : leafHoldingKindIn(workbench.regions, workbench.focusLeafId, ref.kind)
  if (home) {
    workbench.openRef(ref, { region: home.region, leafId: home.leafId })
    useStageStore.getState().revealRegion(home.region)
    return home.region
  }
  const region = regionForMode(mode, ref)
  if (region !== 'panel') {
    workbench.openRef(ref, { region })
    useStageStore.getState().revealRegion(region)
  }
  return region
}

export function openFileInCurrentTarget(path: string, line?: number): void {
  openFileAt(path, line === undefined ? undefined : { line })
}

export interface FileLocation {
  line?: number
  endLine?: number
  col?: number
  symbol?: string
}

export function openFileAt(path: string, loc?: FileLocation): void {
  if (!path) return
  if (isHomeRelativePath(path)) {
    void resolveHomePath(path).then(
      (abs) => openFileAt(abs, loc),
      (error) => {
        void notify({
          level: 'warn',
          source: 'chat.fileLink',
          title: t('chat.fileLink.openFailed'),
          detail: homePathFailureText(error),
        })
      },
    )
    return
  }
  if (openRefByFileMode(fileRef(path)) === 'panel') {
    useWorkbenchStore.getState().openInPanel(path)
  } else {
    useWorkbenchStore.getState().closePanel()
  }
  const read = useViewerSource.getState().openFile(path)
  if (loc?.line === undefined && !loc?.symbol) {
    void read
    return
  }
  void read.then(() => {
    if (!hasViewerInstance(path)) return
    const line = resolveLine(path, loc)
    if (line === undefined) return
    useViewerSource.getState().setView(path, { currentLine: line })
  })
}

function resolveLine(path: string, loc: FileLocation | undefined): number | undefined {
  if (!loc?.symbol) return loc?.line
  const file = useViewerSource.getState().instances[path]?.file
  const text = file && 'content' in file ? file.content : undefined
  const found = text ? symbolLocator.locate(text, loc.symbol, loc.line) : null
  return found ?? loc.line
}

const symbolLocator: SymbolLocator = textSymbolLocator

export function setFileOpenMode(mode: FileOpenMode): void {
  useFileOpenMode.getState().setMode(mode)
  const workbench = useWorkbenchStore.getState()
  const moving = focusedFilePath(workbench) ?? workbench.panelPath
  if (!moving) return
  const region = regionForMode(mode, fileRef(moving))
  if (region === 'panel') {
    closeFileEverywhere(moving, { keepInstance: true })
    workbench.openInPanel(moving)
    return
  }
  workbench.closePanel()
  workbench.moveRef(fileRef(moving), region)
  useStageStore.getState().revealRegion(region)
}

function focusedFilePath(state: ReturnType<typeof useWorkbenchStore.getState>): string | null {
  const leaves = Object.values(state.regions).flatMap((tree) => leavesOf(tree))
  const leaf = leaves.find((l) => l.id === state.focusLeafId) ?? leaves[0]
  const ref = leaf?.tabs[leaf.active]
  return ref?.kind === 'file' ? ref.key : null
}

export function closeFileEverywhere(path: string, opts: { keepInstance?: boolean } = {}): void {
  const state = useWorkbenchStore.getState()
  const id = refId(fileRef(path))
  for (const [region, tree] of Object.entries(state.regions)) {
    for (const leaf of leavesOf(tree)) {
      const at = leaf.tabs.findIndex((tab) => refId(tab) === id)
      if (at < 0) continue
      if (opts.keepInstance) {
        useWorkbenchStore.getState().hideTab(leaf.id, at)
        useWorkbenchStore.setState((s) => ({
          hidden: s.hidden.filter((entry) => refId(entry.ref) !== id),
        }))
      } else {
        useWorkbenchStore.getState().closeTab(leaf.id, at)
      }
      void region
    }
  }
  if (state.panelPath === path) useWorkbenchStore.getState().closePanel()
  const hiddenNow = useWorkbenchStore.getState().hidden.some((entry) => refId(entry.ref) === id)
  if (hiddenNow && !opts.keepInstance) {
    useWorkbenchStore.getState().dropHidden(id)
    return
  }
  if (!opts.keepInstance) useViewerSource.getState().dispose(path)
}
