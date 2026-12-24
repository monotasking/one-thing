import { useCallback } from 'react'
import { automationsBackend } from '../data/automations-source'
import { sessionSidebar } from '../data/sessions-sidebar'
import { sessionTitleOf } from '../expose/components/session-title'
import { useT } from '../i18n'
import type { useConfirm } from '../ui/Dialog'

export function useRemoveAutomation(confirm: ReturnType<typeof useConfirm>): (sessionId: string) => Promise<void> {
  const t = useT()
  return useCallback(
    async (sessionId) => {
      const card = sessionSidebar()?.store.getState().cards.get(sessionId)
      const ok = await confirm({
        title: t('automation.removeTitle', { name: card ? sessionTitleOf(card, t) : t('automation.section') }),
        description: t('automation.removeBody'),
        confirmLabel: t('automation.remove'),
        cancelLabel: t('automation.removeKeep'),
      })
      if (ok) await automationsBackend()?.remove.run({ sessionId })
    },
    [confirm, t],
  )
}
