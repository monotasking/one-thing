import type { TFn } from '../../i18n'
import type { ViewerFile } from '../../data/viewer-source'
import s from './FileViewer.module.css'

export interface ViewerEditAreaProps {
  file: ViewerFile
  draft: string
  onDraft: (text: string) => void
  t: TFn
}

export function ViewerEditArea({ file, draft, onDraft, t }: ViewerEditAreaProps) {
  return (
    <textarea
      data-focus-ring="none"
      className={s.editor}
      data-testid="viewer-editor"
      value={draft}
      spellCheck={false}
      aria-label={t('viewer.editing', { name: file.name })}
      onChange={(e) => onDraft(e.target.value)}
    />
  )
}
