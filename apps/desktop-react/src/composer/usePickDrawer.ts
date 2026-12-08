import { useCallback } from 'react'
import type { RefObject } from 'react'
import { useSessionCwd } from '../data/files-source'
import { usePickRoots } from '../references/roots'
import { useListSelection } from '../ui/a11y/list-selection'
import '../references'
import { buildPickView, pickEntryAt, PICK_EMPTY } from '../references/drawer'
import { referenceKindOf, referencePickKinds } from '../references/registry'
import type { PickInput, PickView } from '../references/drawer'
import type { TokenHit } from '../references/registry'
import { composerStoreFor, useComposerStoreOf } from './store'
import { isPickDrawer } from './types'
import type { ComposerInputHandle } from './components/ComposerInput'
import type { AskSpec, DrawerKind } from './types'

export interface PickDrawer {
  picking: boolean
  view: PickView
  index: number
  move: (delta: number) => void
  rowRef: (i: number) => (el: HTMLElement | null) => void
  applyPick: (i: number) => void
  onToken: (hit: TokenHit | null) => void
}

export interface PickDrawerDeps {
  sessionId: string
  inputRef: RefObject<ComposerInputHandle | null>
  drawerKind: DrawerKind
  openAsk: (spec: AskSpec) => void
  closeDrawer: () => void
}

export function usePickDrawer({
  sessionId,
  inputRef,
  drawerKind,
  openAsk,
  closeDrawer,
}: PickDrawerDeps): PickDrawer {
  const pickQuery = useComposerStoreOf(sessionId, (st) => st.pickQuery)
  const pickIndex = useComposerStoreOf(sessionId, (st) => st.pickIndex)
  const setPickIndex = useComposerStoreOf(sessionId, (st) => st.setPickIndex)
  const showPick = useComposerStoreOf(sessionId, (st) => st.showPick)

  const picking = isPickDrawer(drawerKind)
  const trigger = picking ? drawerKind.trigger : null

  const cwd = useSessionCwd()
  const roots = usePickRoots(cwd)

  const kinds = referencePickKinds()
  const inputs: PickInput[] = kinds.map((kind) => ({
    kind,
    result: kind.source!.useQuery({
      trigger,
      query: pickQuery,
      cwd,
      roots,
      sessionId,
      active: trigger !== null && kind.source!.trigger === trigger,
    }),
  }))

  const view: PickView =
    trigger === null
      ? PICK_EMPTY
      : buildPickView(inputs.filter((i) => i.kind.source!.trigger === trigger))

  const pick = useListSelection({
    count: view.total,
    active: pickIndex,
    onActiveChange: setPickIndex,
    loop: false,
  })

  const onToken = useCallback(
    (hit: TokenHit | null) => {
      if (hit) {
        showPick(hit.trigger, hit.query)
        return
      }
      if (isPickDrawer(composerStoreFor(sessionId).getState().drawerKind)) closeDrawer()
    },
    [sessionId, showPick, closeDrawer],
  )

  const applyPick = useCallback(
    (i: number) => {
      const found = pickEntryAt(view, i)
      if (!found) return
      const source = referenceKindOf(found.kindId)?.source
      const hit = found.entry.hit
      const targetId = source?.kindOf?.(hit) ?? found.kindId
      const draft = referenceKindOf(targetId)?.draft
      if (!draft) return
      if (draft.onPick?.(hit, { clearDraft: () => inputRef.current?.clear(), openAsk })) return
      inputRef.current?.insert(targetId, draft.toRef(hit), { argHint: draft.argHint?.(hit) })
      closeDrawer()
    },
    [view, inputRef, openAsk, closeDrawer],
  )

  return {
    picking,
    view,
    index: pick.active,
    move: pick.move,
    rowRef: pick.rowRef,
    applyPick,
    onToken,
  }
}
