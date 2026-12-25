import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { DEFAULT_SETTINGS_PAGE, settingsPageIdFrom, type SettingsPageId } from './pages'
import { useStageStore } from '../../stage/store'
import { panelRef } from '../../stage/panel-ref'
import { SETTINGS_ITEM_ID } from '../../stage/items'

export type SettingsView = 'nav' | 'page' | 'detail'

interface SettingsNavStore {
  page: SettingsPageId
  view: SettingsView
  setPage: (page: SettingsPageId) => void
  setView: (view: SettingsView) => void
}

export const useSettingsNav = create<SettingsNavStore>()(
  persist(
    (set) => ({
      page: DEFAULT_SETTINGS_PAGE,
      view: 'page',
      setPage: (page) => set({ page, view: 'page' }),
      setView: (view) => set({ view }),
    }),
    {
      name: 'onething.settings-nav',
      storage: createJSONStorage(() => localStorage),
      merge: (persisted, current) => ({
        ...current,
        page: settingsPageIdFrom((persisted as { page?: unknown } | undefined)?.page),
      }),
      partialize: (s) => ({ page: s.page }),
    },
  ),
)

export function openSettingsPage(page: SettingsPageId): void {
  useSettingsNav.getState().setPage(page)
  const stage = useStageStore.getState()
  if (stage.summonRef(panelRef(SETTINGS_ITEM_ID), 'reveal') === null) {
    stage.summonItem(SETTINGS_ITEM_ID)
  }
}
