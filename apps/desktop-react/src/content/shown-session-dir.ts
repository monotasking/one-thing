import { useSessionCwd } from '../data/files-source'
import { useNewSessionDir } from '../expose/store'
import { refId } from '../workbench/kinds'
import { CENTER_REGION } from '../workbench/regions'
import { useWorkbenchStore } from '../workbench/store'
import { homeTabOf } from '../workbench/home-tab'
import { leavesOf } from '../workbench/tree'
import { sessionRefIdOf } from './session-ref'

const NEW_SESSION_ID = sessionRefIdOf('')

export function useShownSessionDir(): string | null {
  const onNewSession = useWorkbenchStore((st) => {
    const center = st.regions[CENTER_REGION]
    return center !== undefined && leavesOf(center).some((leaf) => {
      const home = homeTabOf(leaf)
      return home !== null && refId(home) === NEW_SESSION_ID
    })
  })
  const chosen = useNewSessionDir()
  const bound = useSessionCwd()
  return onNewSession ? chosen : bound
}
