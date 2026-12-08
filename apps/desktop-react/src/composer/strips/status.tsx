import { useMemo } from 'react'
import { useT } from '../../i18n'
import { DrawerStatus } from '../components/DrawerStatus'
import type { ComposerStrip, StripBarModel } from '../strip'
import { useComposerStoreOf } from '../store'
import { truncate } from '../transitions'

const HEADLINE_MAX = 24

function useStatusBar(sessionId: string): StripBarModel | null {
  const t = useT()
  const status = useComposerStoreOf(sessionId, (st) => st.status)
  return useMemo(() => {
    if (!status) return null
    const step = status.steps[status.stepIdx]
    const text = status.running
      ? t('status.running', {
          name: status.name,
          step: step ? truncate(`${step.label} ${step.detail}`, HEADLINE_MAX) : '',
        })
      : t('status.done', { name: status.name, count: status.steps.length })
    return {
      indicator: { kind: status.running ? 'spinner' : 'done' },
      text,
      label: t('status.toggle'),
    }
  }, [status, t])
}

function StatusDrawer({ sessionId }: { sessionId: string }) {
  const status = useComposerStoreOf(sessionId, (st) => st.status)
  return status ? <DrawerStatus status={status} /> : null
}

export const statusStrip: ComposerStrip = {
  id: 'status',
  order: 0,
  useBar: useStatusBar,
  Drawer: StatusDrawer,
}
