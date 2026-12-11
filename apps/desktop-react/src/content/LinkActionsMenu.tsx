import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { notify } from '../services/notify'
import { COPY_FEEDBACK_MS } from '../components/motion'
import { Menu, MenuItem } from '../ui/Menu'
import { linkActions } from './link-open'
import type { MessageKey } from '../i18n'

export function LinkActionsMenu({
  href,
  x,
  y,
  onClose,
}: {
  href: string
  x: number
  y: number
  onClose(): void
}) {
  const t = useT()
  const [feedback, setFeedback] = useState<{ index: number; key: MessageKey } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const failed = (): void =>
    void notify({ level: 'warn', source: 'chat.link', title: t('chat.ref.openLinkFailed') })

  const actions = linkActions(href)

  return (
    <Menu x={x} y={y} onClose={onClose}>
      {actions.map((action, index) => {
        const shown = feedback?.index === index ? feedback : null
        return (
          <MenuItem
            key={action.id}
            testId={`link-action-${action.id}`}
            icon={action.icon}
            iconBox
            iconTone={action.iconTone}
            onClick={() => {
              if (action.feedback) {
                const keys = action.feedback
                void Promise.resolve(action.open())
                  .then((ok) => {
                    setFeedback({ index, key: ok ? keys.done : keys.failed })
                  })
                  .catch(() => {
                    setFeedback({ index, key: keys.failed })
                  })
                  .finally(() => {
                    clearTimeout(timer.current)
                    timer.current = setTimeout(() => setFeedback(null), COPY_FEEDBACK_MS)
                  })
                return
              }
              onClose()
              void action
                .open()
                .then((ok) => {
                  if (!ok) failed()
                })
                .catch(() => failed())
            }}
          >
            {shown ? t(shown.key) : t(action.labelKey)}
          </MenuItem>
        )
      })}
    </Menu>
  )
}
