import { sessionSidebar } from '../data/sessions-sidebar'
import { BOARD_ITEM_ID } from '../stage/items'
import { setTileDot } from '../stage/tile-dots'
import { boardOwnerOf } from './project-board-model'
import { projectLight, statusesOf } from './sidebar-model'
import { useExposeStore } from './store'

const state: { off?: () => void } = {}

export function startBoardAttention(): void {
  if (state.off) return
  const sidebar = sessionSidebar()
  if (sidebar === undefined) return
  sidebar.start()
  const sync = () => {
    const { cards, threads } = sidebar.store.getState()
    const owner = boardOwnerOf(cards, useExposeStore.getState().currentSessionId)
    setTileDot(BOARD_ITEM_ID, projectLight(statusesOf(threads.get(owner))) !== null)
  }
  const offs = [sidebar.store.subscribe(sync), useExposeStore.subscribe((now, before) => {
    if (now.currentSessionId !== before.currentSessionId) sync()
  })]
  state.off = () => offs.forEach((off) => off())
  sync()
}

export function stopBoardAttention(): void {
  state.off?.()
  state.off = undefined
  setTileDot(BOARD_ITEM_ID, false)
}

if (import.meta.hot) import.meta.hot.dispose(stopBoardAttention)
