import { useEffect, useMemo } from 'react'
import { useCurrentSpaceId } from '../workspace/current'
import { chooseBackend } from './backends'
import type { AutomationsBackend, AutomationView } from './automations-backend'
import { createQuery, useQuery, type Query } from './kernel'
import { NextAutomations } from './next/automations-next'

const built: { current?: AutomationsBackend & { close(): void } } = {}

const nextAutomations = (): AutomationsBackend => (built.current = new NextAutomations())

export function automationsBackend(): AutomationsBackend | undefined {
  return chooseBackend({ next: nextAutomations })
}

const NONE: readonly AutomationView[] = []
const NO_BACKEND: Query<readonly AutomationView[]> = createQuery('automations.none', async () => NONE)

export interface AutomationsRead {
  readonly automations: readonly AutomationView[]
  readonly loaded: boolean
}

export function useAutomations(): AutomationsRead {
  const spaceId = useCurrentSpaceId()
  const query = automationsBackend()?.list(spaceId) ?? NO_BACKEND
  const { data } = useQuery(query)
  useEffect(() => {
    void query.ensure()
  }, [query])
  return useMemo(() => ({ automations: data ?? NONE, loaded: data !== undefined }), [data])
}

export function useAutomationOf(sessionId: string): AutomationView | undefined {
  const { automations } = useAutomations()
  return useMemo(() => (sessionId ? automations.find((one) => one.sessionId === sessionId) : undefined), [automations, sessionId])
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    built.current?.close()
    built.current = undefined
  })
}
