import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Eye, resolveIcon } from '../components/icons'
import { COPY_FEEDBACK_MS } from '../components/motion'
import { Button } from '../ui/Button'
import { ButtonBase } from '../ui/ButtonBase'
import { Popover } from '../ui/Popover'
import { useT, resolveLang } from '../i18n'
import type { Lang, MessageKey } from '../i18n'
import { useStageStore } from '../stage/store'
import { formatBytes } from '../format/quantity'
import { formatMtime, revealKey, revealMutation } from '../data/files-source'
import type { FileDetailState, FileFailure } from '../data/files-source'
import { useAsyncPending } from '../data/kernel'
import { glyphOf } from '../data/file-icons'
import { FileGlyphMark } from './FileGlyph'
import { copyPathAnnouncing } from './FileActionsMenu'
import { openFileInCurrentTarget } from './viewer/open-target'
import s from './FilesPanel.module.css'


const RevealIcon = resolveIcon('FolderOpen')

const DETAIL_FAILURE_LABELS: Record<FileFailure, MessageKey> = {
  denied: 'files.detailDenied',
  missing: 'files.detailMissing',
  failed: 'files.detailFailed',
}

const ABSENT = '—'

export function FileDetailPopover({
  detail,
  x,
  y,
  onClose,
  anchor,
  anchorPlace,
}: {
  detail: FileDetailState
  x: number
  y: number
  onClose: () => void
  anchor?: () => DOMRect | null
  anchorPlace?: 'below-start' | 'below-end' | 'right-start'
}) {
  const t = useT()
  const lang: Lang = resolveLang(useStageStore((st) => st.locale))
  const glyph = glyphOf(detail.name, detail.type)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])

  const copyPath = () => {
    void copyPathAnnouncing(detail.path, t).then((ok) => {
      setCopied(ok)
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
    })
  }

  const ready = detail.status === 'ready'
  const sizeText = ready && detail.size !== undefined ? formatBytes(detail.size) : ABSENT
  const mtimeText = (ready && formatMtime(detail.mtimeMs, lang)) || ABSENT
  const revealing = useAsyncPending(revealMutation, revealKey(detail.path))

  return (
    <Popover
      x={x}
      y={y}
      anchor={anchor}
      anchorPlace={anchorPlace}
      onClose={onClose}
      label={detail.name}
      testId="files-detail"
    >
      <div className={s.detail} data-file-path={detail.path}>
        <div className={s.detailHead}>
          <FileGlyphMark glyph={glyph} className={s.detailGlyph} size="lg" />
          <span className={s.detailName}>{detail.name}</span>
        </div>

        <div className={s.detailPathRow}>
          <span className={s.detailPath}>{detail.path}</span>
          
          <ButtonBase
            className={copied ? `${s.detailCopy} ${s.detailCopyDone}` : s.detailCopy}
            onClick={copyPath}
          >
            {copied ? (
              <Check className={s.detailBtnIcon} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Copy className={s.detailBtnIcon} strokeWidth={1.75} aria-hidden="true" />
            )}
            {t(copied ? 'common.copied' : 'files.copyPath')}
          </ButtonBase>
        </div>

        
        {detail.status === 'loading' && (
          <p className={s.detailNote}>
            <span className={s.noteDetail}>{t('files.detailLoading')}</span>
          </p>
        )}
        
        {detail.error && (
          <p className={s.detailNote}>
            <span className={s.noteFail}>{t(DETAIL_FAILURE_LABELS[detail.failure ?? 'failed'])}</span>
            <span className={s.noteDetail}>{detail.error}</span>
          </p>
        )}

        <dl className={s.detailList}>
          <div className={s.detailRow}>
            <dt className={s.detailLabel}>{t('files.detailTypeLabel')}</dt>
            <dd className={s.detailValue}>
              {t(detail.type === 'directory' ? 'files.typeDirectory' : 'files.typeFile')}
            </dd>
          </div>
          <div className={s.detailRow}>
            <dt className={s.detailLabel}>{t('files.detailSizeLabel')}</dt>
            <dd className={s.detailValue} data-testid="files-detail-size">
              {sizeText}
            </dd>
          </div>
          <div className={s.detailRow}>
            <dt className={s.detailLabel}>{t('files.detailModifiedLabel')}</dt>
            <dd className={s.detailValue} data-testid="files-detail-mtime">
              {mtimeText}
            </dd>
          </div>
        </dl>

        <div className={s.detailFoot}>
          
          <Button variant="ghost"
            aria-busy={revealing || undefined}
            onClick={() => {
              if (revealing) return
              void revealMutation.run(detail.path)
            }}
          >
            <RevealIcon className={s.detailBtnIcon} strokeWidth={1.75} aria-hidden="true" />
            {t('files.reveal')}
          </Button>
          <Button onClick={onClose}>{t('common.close')}</Button>
          
          {detail.type === 'file' && (
            <Button
              variant="primary"
              onClick={() => {
                onClose()
                openFileInCurrentTarget(detail.path)
              }}
            >
              <Eye className={s.detailBtnIcon} strokeWidth={1.75} aria-hidden="true" />
              {t('files.menuOpen')}
            </Button>
          )}
        </div>
      </div>
    </Popover>
  )
}

export const DETAIL_POPOVER_GAP = 4
