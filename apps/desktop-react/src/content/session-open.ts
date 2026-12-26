import { handOverComposerDraft, hasComposerDraft } from '../composer/drafts'
import { markFirstScreenPending } from '../data/first-screen'
import { useSessionOpenMode } from '../data/session-open-mode'
import { sideOfRegion } from '../stage/placement'
import { useStageStore, viewport } from '../stage/store'
import { canNailShelf } from '../stage/transitions'
import { CENTER_REGION } from '../workbench/regions'
import { regionOfLeafIn, useWorkbenchStore } from '../workbench/store'
import { leavesOf, previewIndexOf, seatOfRefIn } from '../workbench/tree'
import { flattenContent, partsOfContent, refId } from '../workbench/kinds'
import { sessionHomeOf } from './session-home'
import { parkSessionSwap } from './session-park'
import { sessionSplitGroupOf } from './session-pairs'
import {
  NEW_AUTOMATION_REF,
  leafSessionOf,
  leafSessionTabOf,
  regionReadOrder,
  sessionIdOfRef,
  sessionRefOf,
} from './session-ref'
import type { SessionOpenMode } from '../data/session-open-mode'
import type { ContentRef } from '../workbench/kinds'
import type { RegionId } from '../workbench/regions'
import type { PaneLeafNode, PaneNode } from '../workbench/tree'


export function enterSessionInWorkbench(sessionId: string): string | null {
  markFirstScreenPending(sessionId)
  const store = useWorkbenchStore.getState()
  const ref = sessionRefOf(sessionId)
  const seat = seatOfRefIn(store.regions, refId(ref))
  if (seat) {
    store.activateTab(seat.leafId, seat.index)
    return seat.leafId
  }
  const host = focusSessionLeafOf(store.regions, store.focusLeafId, takesOrdinarySession)
  if (host) {
    const region = regionOfLeafIn(store.regions, host.id)
    if (region && openIntoSessionLeaf(host, region, ref, useSessionOpenMode.getState().mode)) {
      return host.id
    }
  }
  store.openRef(ref, { region: CENTER_REGION })
  return useWorkbenchStore.getState().focusLeafId
}

export function openSessionAtHome(sessionId: string): boolean {
  const home = sessionHomeOf(sessionId)
  const side = home === null ? null : sideOfRegion(home)
  if (home === null || side === null) return false
  const store = useWorkbenchStore.getState()
  const ref = sessionRefOf(sessionId)
  const host = focusSessionLeafOf(store.regions, store.focusLeafId, (leaf, region) => !takesOrdinarySession(leaf, region))
  const region = host && regionOfLeafIn(store.regions, host.id)
  if (host && region) {
    markFirstScreenPending(sessionId)
    return openIntoSessionLeaf(host, region, ref, useSessionOpenMode.getState().mode)
  }
  if (!canNailShelf(useStageStore.getState(), side, viewport())) return false
  markFirstScreenPending(sessionId)
  useStageStore.getState().placeRef(ref, home)
  return true
}

function takesOrdinarySession(leaf: PaneLeafNode, region: string): boolean {
  return region === CENTER_REGION || sessionHomeOf(leafSessionOf(leaf) ?? '') === null
}

export function openSessionGroup(ids: readonly [string, string]): string | null {
  const store = useWorkbenchStore.getState()
  const current = sessionSplitGroupOf(store.regions)
  if (current && current.ids[0] === ids[0] && current.ids[1] === ids[1]) {
    return enterSessionInWorkbench(ids[0])
  }
  store.showSplitPair([sessionRefOf(ids[0]), sessionRefOf(ids[1])], CENTER_REGION)
  return useWorkbenchStore.getState().focusLeafId
}

function openIntoSessionLeaf(
  host: PaneLeafNode,
  region: RegionId,
  ref: ContentRef,
  mode: SessionOpenMode,
): boolean {
  const store = useWorkbenchStore.getState()
  const seed = placeholderIndexOf(host)
  if (seed >= 0) {
    parkSessionSwap(host.id, null, ref)
    store.replaceRef(host.id, host.tabs[seed], ref)
    if (mode === 'preview') store.previewTab(host.id, seed)
    store.activateTab(host.id, seed)
    return true
  }
  if (mode === 'newTab') {
    store.openRef(ref, { region, leafId: host.id })
    return true
  }
  if (mode === 'preview') {
    const at = previewSeatOf(host)
    if (at !== null) {
      parkSessionSwap(host.id, host.tabs[at], ref)
      store.replaceRef(host.id, host.tabs[at], ref)
      store.activateTab(host.id, at)
      return true
    }
    store.openRef(ref, { region, leafId: host.id, at: host.active + 1, preview: true })
    return true
  }
  if (mode === 'replace' && region === CENTER_REGION) {
    const center = store.regions[CENTER_REGION]
    if (center && leavesOf(center).length > 1) {
      store.replaceRegionWithRef(ref, CENTER_REGION)
      return true
    }
  }
  const current = leafSessionTabOf(host)
  if (!current) return false
  const active = host.tabs[host.active]
  const activeHasSession = active ? flattenContent(active).some((part) => sessionIdOfRef(part) !== null) : false
  if (active && activeHasSession && (partsOfContent(active)?.length ?? 0) > 1) {
    store.openRef(ref, { region, leafId: host.id })
    return true
  }
  parkSessionSwap(host.id, current, ref)
  const at = host.tabs.indexOf(current)
  store.replaceRef(host.id, current, ref)
  if (at >= 0) store.activateTab(host.id, at)
  return true
}

function placeholderIndexOf(leaf: PaneLeafNode): number {
  return leaf.tabs.findIndex((tab) => sessionIdOfRef(tab) === '')
}

function previewSeatOf(leaf: PaneLeafNode): number | null {
  const at = previewIndexOf(leaf)
  if (at === undefined) return null
  const occupant = sessionIdOfRef(leaf.tabs[at])
  if (occupant && hasComposerDraft(occupant)) {
    useWorkbenchStore.getState().promoteTab(leaf.id, at)
    return null
  }
  return at
}

export function promoteSessionSeat(sessionId: string): void {
  const store = useWorkbenchStore.getState()
  const seat = seatOfRefIn(store.regions, refId(sessionRefOf(sessionId)))
  if (!seat) return
  store.promoteTab(seat.leafId, seat.index)
}

export function openNewSessionPlaceholder(): (() => void) | null {
  const store = useWorkbenchStore.getState()
  const placeholder = sessionRefOf('')
  const host = focusSessionLeafOf(store.regions, store.focusLeafId, takesOrdinarySession)
  const current = host ? leafSessionTabOf(host) : null
  /*
   * **没有宿主叶(启动后一片会话都没有)也要开得出来**:空白页现在就是「新建」
   * 的全部 —— 首次发送才落库,没有后面那次真建来兜底开叶,这里不开人就只能
   * 对着不动弹的屏幕。 undo = 把这片再收掉(兑现失败时「换回去」那一口)。
   */
  if (!host || !current) {
    store.openRef(placeholder, { region: CENTER_REGION })
    return () => {
      useWorkbenchStore.getState().closeRef(placeholder)
    }
  }
  if (current.kind === placeholder.kind && current.key === placeholder.key) return null
  parkSessionSwap(host.id, current, placeholder)
  store.replaceRef(host.id, current, placeholder)
  return () => {
    const now = useWorkbenchStore.getState()
    const seat = wholeTabSeatOf(now.regions, placeholder)
    if (seat) now.replaceRef(seat.leafId, placeholder, current)
  }
}

/**
 * **空白页已经开着 → 切过去,答 true**。
 *
 * 「新建」不落库之后,空白页可能长期活在某片叶的 tab 里(或架子 / 浮窗里)。
 * 再按一次新建该回到**那一片** —— 里面的草稿(键 `''`)还等人接着写;
 * 再开一片就是两个 `session:` 同 ref 的座位,兑现那一口只找得到第一个。
 * 走召唤(与 enterSession 同一台四态机器):露架子 / 置顶浮窗 / 点名 tab 都由它。
 */
export function summonNewSessionPlaceholder(): boolean {
  return useStageStore.getState().summonRef(sessionRefOf(''), 'reveal') !== null
}

export function bindNewSessionRef(
  sessionId: string,
  options: { readonly carryDraft?: boolean } = {},
): string | null {
  const store = useWorkbenchStore.getState()
  const placeholder = sessionRefOf('')
  const seat = wholeTabSeatOf(store.regions, placeholder)
  if (!seat) return enterSessionInWorkbench(sessionId)
  if (options.carryDraft !== false) handOverComposerDraft('', sessionId)
  store.replaceRef(seat.leafId, placeholder, sessionRefOf(sessionId))
  return seat.leafId
}

export function focusSessionSeat(): { region: string; leafId: string } | null {
  const { regions, focusLeafId } = useWorkbenchStore.getState()
  const leaf = focusSessionLeafOf(regions, focusLeafId)
  if (!leaf) return null
  for (const [region, tree] of Object.entries(regions)) {
    if (leavesOf(tree).some((node) => node.id === leaf.id)) return { region, leafId: leaf.id }
  }
  return null
}

function focusSessionLeafOf(
  regions: Readonly<Record<string, PaneNode>>,
  focusLeafId: string | null,
  accepts: (leaf: PaneLeafNode, region: string) => boolean = () => true,
): PaneLeafNode | null {
  if (focusLeafId) {
    for (const region of regionReadOrder(regions)) {
      const tree = regions[region]
      if (!tree) continue
      for (const leaf of leavesOf(tree)) {
        if (leaf.id === focusLeafId && leafSessionOf(leaf) !== null && accepts(leaf, region)) return leaf
      }
    }
  }
  for (const region of regionReadOrder(regions)) {
    const tree = regions[region]
    if (!tree) continue
    for (const leaf of leavesOf(tree)) {
      if (leafSessionOf(leaf) !== null && accepts(leaf, region)) return leaf
    }
  }
  return null
}

function wholeTabSeatOf(
  regions: Readonly<Record<string, PaneNode>>,
  ref: ContentRef,
): { leafId: string; index: number } | null {
  const seat = seatOfRefIn(regions, refId(ref))
  return seat && seat.partIndex === null ? { leafId: seat.leafId, index: seat.index } : null
}

export function openNewAutomation(): void {
  const store = useWorkbenchStore.getState()
  const open = wholeTabSeatOf(store.regions, NEW_AUTOMATION_REF)
  if (open) {
    store.activateTab(open.leafId, open.index)
    return
  }
  const host = focusSessionLeafOf(store.regions, store.focusLeafId, takesOrdinarySession)
  const current = host ? leafSessionTabOf(host) : null
  if (!host || !current) {
    store.openRef(NEW_AUTOMATION_REF, { region: CENTER_REGION })
    return
  }
  parkSessionSwap(host.id, current, NEW_AUTOMATION_REF)
  const at = host.tabs.indexOf(current)
  store.replaceRef(host.id, current, NEW_AUTOMATION_REF)
  if (at >= 0) store.activateTab(host.id, at)
}
