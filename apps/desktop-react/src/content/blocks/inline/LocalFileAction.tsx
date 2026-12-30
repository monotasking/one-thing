import { useState } from 'react'
import type { ReactNode } from 'react'
import { InlineAction } from '../../../ui/InlineAction'
import { LocalFileActionsMenu } from '../../LocalFileActionsMenu'
import type { LocalFileTarget } from '../../link-open'
import { openLocalTarget } from '../../local-file-actions'

export function LocalFileAction({ target, className, children }: { target: LocalFileTarget; className?: string; children: ReactNode }) {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const { path, ...loc } = target

  return (
    <>
      <InlineAction
        className={className}
        onClick={() => openLocalTarget(path, loc)}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setMenuAt({ x: event.clientX, y: event.clientY })
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
          const rect = event.currentTarget.getBoundingClientRect()
          event.preventDefault()
          event.stopPropagation()
          setMenuAt({ x: rect.left, y: rect.bottom })
        }}
      >
        {children}
      </InlineAction>
      {menuAt && <LocalFileActionsMenu path={path} x={menuAt.x} y={menuAt.y} onClose={() => setMenuAt(null)} />}
    </>
  )
}
