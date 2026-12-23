import { RotateCcw } from '../../components/icons'
import { IconButton } from '../../ui/IconButton'
import { Tooltip } from '../../ui/Tooltip'
import { baseNameOf } from '../../data/files-source'
import type { GitStatusView } from '../../data/changes-source'
import type { MessageKey } from '../../i18n'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import s from './ChangesPanel.module.css'


export interface ChangesHeaderProps {
  root: string
  view: GitStatusView | undefined
  spins: number
  onRefresh: () => void
  refreshing: boolean
  onDragPointerDown: (event: ReactPointerEvent) => void
  t: (key: MessageKey, vars?: Record<string, string | number>) => string
}

export function ChangesHeader({
  root,
  view,
  spins,
  onRefresh,
  refreshing,
  onDragPointerDown,
  t,
}: ChangesHeaderProps) {
  const repoRoot = view?.root ?? root
  const stat = view?.stat

  return (
    <div className={s.head} data-panel-head="" data-testid="changes-head">
      
      
      <Tooltip content={view?.branch ? `${repoRoot} · ${view.branch}` : repoRoot}>
        <div
          className={s.repo}
          data-testid="changes-repo"
          data-repo-root={repoRoot}
          onPointerDown={onDragPointerDown}
        >
          <span className={s.repoName}>{baseNameOf(repoRoot) || repoRoot}</span>
          
          {view?.branch && <span className={s.branch}>{view.branch}</span>}
        </div>
      </Tooltip>
      
      {stat && (stat.add > 0 || stat.del > 0) && (
        <span className={s.total} data-testid="changes-total">
          {stat.add > 0 && <span className={s.statAdd}>{`+${stat.add}`}</span>}
          {stat.del > 0 && <span className={s.statDel}>{`−${stat.del}`}</span>}
        </span>
      )}
      <IconButton
        icon={RotateCcw}
        size="md"
        className={s.headSpin}
        style={{ '--changes-spin': spins } as CSSProperties}
        label={t('diff.refresh')}
        aria-busy={refreshing || undefined}
        onClick={onRefresh}
        data-testid="changes-refresh"
      />
    </div>
  )
}
