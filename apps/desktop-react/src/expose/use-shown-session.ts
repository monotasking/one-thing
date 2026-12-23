import { sessionShownIn } from '../content/session-ref'
import { useWorkbenchStore } from '../workbench/store'

export function useShownSession(): (sessionId: string) => boolean {
  const regions = useWorkbenchStore((st) => st.regions)
  return (sessionId) => sessionShownIn(regions, sessionId)
}
