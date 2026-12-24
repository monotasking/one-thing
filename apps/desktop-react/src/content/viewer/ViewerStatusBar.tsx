import { Spinner } from '../../ui/Spinner'
import { ButtonBase } from '../../ui/ButtonBase'
import type { TFn } from '../../i18n'
import { formatBytes } from '../../format/quantity'
import type { ViewerFile, ViewerView } from '../../data/viewer-source'
import { listKeymaps } from './registry'
import type { ViewerStatusItem } from './registry'
import s from './FileViewer.module.css'

export interface ViewerStatusBarProps {
  t: TFn
  file: ViewerFile | null
  view: ViewerView
  lineCount: number | undefined
  status: string | undefined
  statusItems: ViewerStatusItem[]
  saving: boolean
  saveKey: string | undefined
  savedAt: number | undefined
  saveError: string | undefined
  conflict: boolean
  dirty: boolean
  reading: boolean
  onSave: () => void
  onShowChange: (() => void) | undefined
  onJump: () => void
  onFind: () => void
  onKeymap: (id: string) => void
  onLoadMore: () => void
  onReload: () => void
}

export function ViewerStatusBar({
  t,
  file,
  view,
  lineCount,
  status,
  statusItems,
  saving,
  saveKey,
  savedAt,
  saveError,
  conflict,
  dirty,
  reading,
  onSave,
  onShowChange,
  onJump,
  onFind,
  onKeymap,
  onLoadMore,
  onReload,
}: ViewerStatusBarProps) {
  const vim = view.keymap === 'vim'
  const keymaps = listKeymaps()
  const truncated = file && 'truncated' in file && file.truncated ? file : null
  const percent = truncated ? Math.min(99, Math.round((truncated.loaded / truncated.size) * 100)) : 0

  return (
    <div className={s.status} data-testid="viewer-status">
      {vim && (
        <span
          className={`${s.vimMode} ${view.vimMode === 'insert' ? s.vimInsert : s.vimNormal}`}
          data-testid="viewer-vim-mode"
        >
          {view.vimMode === 'insert' ? 'INSERT' : 'NORMAL'}
        </span>
      )}
      {status && <span className={s.statusFact}>{status}</span>}

      
      <span className={s.statusMid}>
        
        {reading ? (
          <span className={s.statusNote} data-testid="viewer-inflight">
            
            <Spinner label={t('viewer.reading')} />
            {t('viewer.reading')}
          </span>
        ) : truncated ? (
          <>
            <span className={s.statusNote}>
              {t('viewer.loadedPercent', { percent: `${percent}`, size: formatBytes(truncated.size) })}
            </span>
            <ButtonBase className={s.statusLink} onClick={onLoadMore}>
              {t('viewer.loadMore')}
            </ButtonBase>
          </>
        ) : conflict ? (
          <span className={s.statusWarn}>{t('viewer.conflict')}</span>
        ) : saveError ? (
          <span className={s.statusWarn}>{saveError}</span>
        ) : savedAt ? (
          <span className={s.statusNote} data-testid="viewer-saved">
            {t('viewer.saved')}
          </span>
        ) : null}
      </span>

      {onShowChange && (
        <ButtonBase className={s.statusLink} data-testid="viewer-show-change" onClick={onShowChange}>
          {t('compare.label')}
        </ButtonBase>
      )}
      {(dirty || saving) && (
        <ButtonBase
          className={s.statusLink}
          disabled={saving}
          aria-busy={saving || undefined}
          data-save-key={saveKey}
          data-testid="viewer-save"
          onClick={onSave}
        >
          {t(saving ? 'common.saving' : 'viewer.save')}
        </ButtonBase>
      )}
      {keymaps.length > 1 && (
        <ButtonBase
          className={vim ? `${s.statusLink} ${s.statusLinkOn}` : s.statusLink}
          aria-pressed={vim}
          data-testid="viewer-vim-toggle"
          onClick={() => onKeymap(vim ? 'default' : 'vim')}
        >
          {t('viewer.keymapVim')}
        </ButtonBase>
      )}

      {statusItems.map((item) => (
        <ButtonBase
          key={item.id}
          className={item.on ? `${s.statusLink} ${s.statusLinkOn}` : s.statusLink}
          aria-pressed={item.on}
          onClick={item.onToggle}
        >
          {t(item.labelKey)}
        </ButtonBase>
      ))}

      
      {file && (
        <ButtonBase
          className={s.statusLink}
          disabled={reading}
          aria-busy={reading || undefined}
          data-testid="viewer-reload"
          onClick={onReload}
        >
          {t('viewer.refresh')}
        </ButtonBase>
      )}

      
      {lineCount !== undefined && (
        <ButtonBase className={s.statusLink} data-testid="viewer-find" onClick={onFind}>
          {t('viewer.findReadout')}
        </ButtonBase>
      )}
      {lineCount !== undefined && (
        <ButtonBase className={s.statusLink} data-testid="viewer-jump" onClick={onJump}>
          {t('viewer.lineReadout', { line: `${view.caretLine || view.currentLine || 1}` })}
        </ButtonBase>
      )}
    </div>
  )
}
