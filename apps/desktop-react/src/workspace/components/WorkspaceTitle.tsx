import { useBackendHas } from '../../platform/backend-capabilities'
import { Tooltip } from '../../ui/Tooltip'
import { currentWorkspace } from '../projection'
import { useWorkspaceViews } from '../store'
import s from './WorkspaceTitle.module.css'

export function WorkspaceTitle() {
  const hasSpaces = useBackendHas()('spaces')
  const name = currentWorkspace(useWorkspaceViews())?.name
  if (!hasSpaces || !name) return null
  return (
    <Tooltip content={name}>
      <span className={s.title} data-testid="workspace-title">
        {name}
      </span>
    </Tooltip>
  )
}
