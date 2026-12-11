import { useEffect, useRef, useState } from 'react'
import { useT, type MessageKey } from '../i18n'
import { COPY_FEEDBACK_MS } from '../components/motion'
import { canRunClientActions } from '../platform/host'
import { localFileActions } from './local-file-actions'
import { Menu, MenuItem } from '../ui/Menu'


export function LocalFileActionsMenu({
  path,
  x,
  y,
  onClose,
}: {
  path: string
  x: number
  y: number
  onClose(): void
}) {
  const t = useT()
  const [feedback, setFeedback] = useState<{ id: string; key: MessageKey } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const canOpen = canRunClientActions()

  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <Menu x={x} y={y} onClose={onClose}>
      {localFileActions(path).map((action) => (
        <MenuItem
          key={action.id}
          icon={action.icon}
          iconBox
          {...(action.iconTone ? { iconTone: action.iconTone } : {})}
          testId={`file-link-action-${action.id}`}
          disabled={action.desktopOnly === true && !canOpen}
          onClick={() => {
            if (action.feedback) {
              const keys = action.feedback
              void Promise.resolve(action.run())
                .then((ok) => {
                  setFeedback({ id: action.id, key: ok ? keys.done : keys.failed })
                })
                .catch(() => {
                  setFeedback({ id: action.id, key: keys.failed })
                })
                .finally(() => {
                  clearTimeout(timer.current)
                  timer.current = setTimeout(() => setFeedback(null), COPY_FEEDBACK_MS)
                })
              return
            }
            onClose()
            void action.run()
          }}
        >
          {feedback?.id === action.id ? t(feedback.key) : t(action.labelKey)}
        </MenuItem>
      ))}
    </Menu>
  )
}
