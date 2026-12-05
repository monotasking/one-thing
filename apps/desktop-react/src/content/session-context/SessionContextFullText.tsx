import { useEffect, useRef, useState } from 'react'
import { COPY_FEEDBACK_MS } from '../../components/motion'
import type { RequestPreviewRead } from '../../data/session-context'
import type { TFn } from '../../i18n'
import { copyText } from '../../services/clipboard'
import { downloadTextFile } from '../../services/download'
import { announce } from '../../ui/a11y/live-region'
import { Button } from '../../ui/Button'
import { HelpTip } from '../../ui/HelpTip'
import s from './SessionContextFullText.module.css'

type Feedback = 'copied' | 'copyFailed' | 'exportFailed'

export function requestPreviewFileName(sessionId: string): string {
  return `onething-request-${sessionId}.txt`
}

export function SessionContextFullTextActions({ sessionId, read, t }: { sessionId: string; read: RequestPreviewRead; t: TFn }) {
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = (next: Feedback, spoken: string) => {
    announce(spoken)
    setFeedback(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setFeedback(null), COPY_FEEDBACK_MS)
  }
  const text = read.text
  const copy = async () => {
    if (text === undefined) return
    const ok = await copyText(text)
    show(ok ? 'copied' : 'copyFailed', t(ok ? 'common.copied' : 'common.copyFailed'))
  }
  const exportFile = () => {
    if (text === undefined) return
    if (!downloadTextFile(requestPreviewFileName(sessionId), text, 'text/plain')) show('exportFailed', t('sessionContext.exportFailed'))
  }
  const copyLabel = feedback === 'copied' ? t('common.copied') : feedback === 'copyFailed' ? t('common.copyFailed') : t('chat.copy')
  return (
    <div className={s.actions}>
      <Button variant="ghost" disabled={text === undefined} onClick={() => void copy()} data-testid="session-context-full-copy">
        {copyLabel}
      </Button>
      <Button variant="ghost" disabled={text === undefined} onClick={exportFile} data-testid="session-context-full-export">
        {feedback === 'exportFailed' ? t('sessionContext.exportFailed') : t('sessionContext.export')}
      </Button>
      <HelpTip content={t('sessionContext.fullHelp')} />
    </div>
  )
}

export function SessionContextFullText({ read, t }: { read: RequestPreviewRead; t: TFn }) {
  if (read.text === undefined) {
    return (
      <p className={s.lead} data-testid="session-context-full-state">
        {read.phase === 'error' ? t('sessionContext.failed', { reason: read.error ?? '' }) : t('sessionContext.loading')}
      </p>
    )
  }
  return (
    <pre className={s.text} data-testid="session-context-full-text">
      {read.text}
    </pre>
  )
}
