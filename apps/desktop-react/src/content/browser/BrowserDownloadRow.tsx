import { useCallback, useState } from 'react'
import { X } from '../../components/icons'
import { Alert, AlertAction, AlertDescription } from '../../ui/Alert'
import { ButtonBase } from '../../ui/ButtonBase'
import { IconButton } from '../../ui/IconButton'
import { useT } from '../../i18n'
import { dismissBrowserDownload, type BrowserDownloadNotice } from '../../data/browser-notices'
import { revealPath } from '../../data/reveal-path'
import s from './BrowserDownloadRow.module.css'

export function BrowserDownloadRow({ notice }: { notice: BrowserDownloadNotice }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const reveal = useCallback(() => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    void revealPath(notice.path)
      .then((error) => { setProblem(error) })
      .finally(() => { setBusy(false) })
  }, [busy, notice.path])

  const text =
    notice.state === 'started'
      ? t('browser.downloadStarted', { name: notice.filename })
      : notice.state === 'done'
        ? t('browser.downloadDone', { name: notice.filename })
        : t('browser.downloadFailed', { name: notice.filename })

  return (
    <div className={s.row}>
      <Alert role="status" data-testid="browser-download" data-download-state={notice.state}>
        <AlertDescription>
          {text}
          {notice.state === 'done' && (
            <>
              {' '}
              <ButtonBase className={s.inlineLink} disabled={busy} onClick={reveal} data-testid="browser-download-reveal">
                {t('browser.downloadReveal')}
              </ButtonBase>
            </>
          )}
        </AlertDescription>
        
        {problem && <AlertDescription>{problem}</AlertDescription>}
        {notice.state !== 'started' && (
          <AlertAction>
            <IconButton
              icon={X}
              label={t('browser.downloadDismiss')}
              size="xs"
              onClick={() => dismissBrowserDownload(notice.tabId, notice.path)}
              testId="browser-download-dismiss"
            />
          </AlertAction>
        )}
      </Alert>
    </div>
  )
}
