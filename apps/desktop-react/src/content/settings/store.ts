import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { DEFAULT_SETTINGS_PAGE, isSettingsPageId, type SettingsPageId } from './pages'
import { useStageStore } from '../../stage/store'
import { panelRef } from '../../stage/panel-ref'
import { SETTINGS_ITEM_ID } from '../../stage/items'

interface SettingsNavStore {
  page: SettingsPageId
  setPage: (page: SettingsPageId) => void
}

export const useSettingsNav = create<SettingsNavStore>()(
  persist(
    (set) => ({
      page: DEFAULT_SETTINGS_PAGE,
      setPage: (page) => set({ page }),
    }),
    {
      name: 'onething.settings-nav',
      storage: createJSONStorage(() => localStorage),
      merge: (persisted, current) => {
        const raw = (persisted as { page?: unknown } | undefined)?.page
        return { ...current, page: isSettingsPageId(raw) ? raw : DEFAULT_SETTINGS_PAGE }
      },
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

