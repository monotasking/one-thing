import { Fragment } from 'react'
import { ButtonBase } from '../../ui/ButtonBase'
import type { TFn } from '../../i18n'
import { breadcrumbsOf } from '../../data/files-source'
import type { Crumb, RootStatus } from '../../data/files-source'
import s from '../FilesPanel.module.css'

const CRUMB_MAX = 4

export function RootCrumbs({
  root,
  status,
  t,
  onJump,
}: {
  root: string | null
  status: RootStatus
  t: TFn
  onJump: (path: string) => void
}) {
  if (status === 'loading' || status === 'idle') {
    return <span className={s.crumbNote}>{t('files.rootLoading')}</span>
  }
  if (status === 'error' || !root) {
    return <span className={s.crumbNote}>{t('files.rootFailed')}</span>
  }
  const crumbs = breadcrumbsOf(root)
  if (crumbs.length === 0) return <span className={s.crumbSep}>/</span>
  const shown: (Crumb | 'ellipsis')[] =
    crumbs.length > CRUMB_MAX
      ? [crumbs[0], 'ellipsis', ...crumbs.slice(-2)]
      : crumbs
  return (
    <>
      {shown.map((crumb, index) => {
        if (crumb === 'ellipsis') {
          return (
            <Fragment key="ellipsis">
              <span className={s.crumbSep}>/</span>
              
              <span className={s.crumbFold} aria-hidden="true">
                …
              </span>
            </Fragment>
          )
        }
        const last = index === shown.length - 1
        return (
          <Fragment key={crumb.path}>
            
            <span className={s.crumbSep}>/</span>
            {last ? (
              <span className={s.crumbCurrent} aria-current="location">
                {crumb.name}
              </span>
            ) : (
              <ButtonBase className={s.crumb} onClick={() => onJump(crumb.path)}>
                {crumb.name}
              </ButtonBase>
            )}
          </Fragment>
        )
      })}
    </>
  )
}
