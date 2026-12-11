import { useEffect, useState } from 'react'
import { ButtonBase } from '../../ui/ButtonBase'
import { useT } from '../../i18n'
import { homePathFailureText, resolveHomePath } from '../../data/files-source'
import { useWorkbenchStore } from '../../workbench/store'
import { dirRef, normalizeDirPath } from '../kinds/dir-ref'
import { RootCrumbs } from './RootCrumbs'
import s from '../FilesPanel.module.css'

export function HomeRootResolver({ root }: { root: string }) {
  const t = useT()
  const [failure, setFailure] = useState<{ error: string | undefined } | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    resolveHomePath(root).then(
      (abs) => {
        useWorkbenchStore.getState().rekeyRef(dirRef(root), dirRef(normalizeDirPath(abs)))
      },
      (error: unknown) => {
        if (alive) setFailure({ error: homePathFailureText(error) })
      },
    )
    return () => {
      alive = false
    }
  }, [root, attempt])

  return (
    <div className={s.panel} data-testid="files-home-root" data-state={failure ? 'failed' : 'resolving'}>
      <div className={s.head} data-panel-head="">
        <nav className={s.crumbs} aria-label={t('files.breadcrumb')}>
          <RootCrumbs root={null} status={failure ? 'error' : 'loading'} t={t} onJump={() => {}} />
        </nav>
      </div>
      
      <div className={s.split} data-viewer="closed">
        <div className={s.body}>
          {failure ? (
            <div className={s.note}>
              <span className={s.noteFail}>{t('files.dirMissing')}</span>
              {failure.error && <span className={s.noteDetail}>{failure.error}</span>}
              <ButtonBase
                className={s.noteRetry}
                onClick={() => {
                  setFailure(undefined)
                  setAttempt((n) => n + 1)
                }}
              >
                {t('files.retry')}
              </ButtonBase>
            </div>
          ) : (
            <>
              
              <div className={s.skelRow} role="status" aria-label={t('files.dirLoading')}>
                <span className={`${s.skelBar} ${s.skelBar1}`} aria-hidden="true" />
              </div>
              <div className={s.skelRow}>
                <span className={`${s.skelBar} ${s.skelBar2}`} aria-hidden="true" />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
