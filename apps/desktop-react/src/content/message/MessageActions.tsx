import { useRef, useState } from 'react'
import { Check, Copy, RotateCcw, X } from '../../components/icons'
import { COPY_FEEDBACK_MS } from '../../components/motion'
import { selectEngineBusy, useChatSourceOf } from '../../data/chat-source'
import { useT } from '../../i18n'
import { announce } from '../../ui/a11y/live-region'
import { IconButton } from '../../ui/IconButton'
import s from './MessageChrome.module.css'


export async function copyMessageText(text: string): Promise<boolean> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (!clipboard?.writeText) return false
  return clipboard.writeText(text).then(() => true, () => false)
}

export function MessageActions({
  sessionId,
  messageId,
  text,
}: {
  sessionId: string
  messageId: string
  text: string
}) {
  const t = useT()
  const regenerate = useChatSourceOf(sessionId, (st) => st.regenerate)
  const busy = useChatSourceOf(sessionId, selectEngineBusy)
  const retryPending = useChatSourceOf(sessionId, (st) => st.retryPending !== undefined)
  const retryDisabled = busy || retryPending
  const retryHidden = useChatSourceOf(sessionId, (st) => st.retryHidden === true || st.oldVersion !== undefined)
  const [copied, setCopied] = useState<boolean | null>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  return (
    <div
      className={s.actions}
      data-testid="chat-actions"
      role="group"
      aria-label={t('chat.messageActions')}
    >
      <IconButton
        size="xs"
        look="ink"
        icon={copied === null ? Copy : copied ? Check : X}
        label={t(copied === null ? 'chat.copy' : copied ? 'common.copied' : 'common.copyFailed')}
        data-testid="chat-action-copy"
        onClick={() => {
          void copyMessageText(text).then((ok) => {
            announce(t(ok ? 'common.copied' : 'common.copyFailed'))
            setCopied(ok)
            clearTimeout(copiedTimer.current)
            copiedTimer.current = setTimeout(() => setCopied(null), COPY_FEEDBACK_MS)
          })
        }}
      />
      {!retryHidden && (
        <IconButton
          size="xs"
          look="ink"
          icon={RotateCcw}
          label={t('chat.retry')}
          data-testid="chat-action-retry"
          disabled={retryDisabled}
          onClick={() => {
            if (retryDisabled) return
            regenerate(messageId)
          }}
        />
      )}
    </div>
  )
}
