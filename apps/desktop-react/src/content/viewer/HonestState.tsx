import { resolveIcon } from '../../components/icons'
import { Button } from '../../ui/Button'
import { glyphOf } from '../../data/file-icons'
import { useT } from '../../i18n'
import { FileGlyphMark } from '../FileGlyph'
import s from './FileViewer.module.css'

const RevealIcon = resolveIcon('FolderOpen')

export function HonestState({
  name,
  title,
  note,
  onReveal,
}: {
  name: string
  title: string
  note?: string
  onReveal?: () => void
}) {
  const t = useT()
  return (
    <div className={s.honest} data-testid="viewer-honest">
      <FileGlyphMark glyph={glyphOf(name, 'file')} className={s.honestGlyph} size="lg" />
      <p className={s.honestTitle}>{title}</p>
      {note && <p className={s.honestNote}>{note}</p>}
      {onReveal && (
        <Button onClick={onReveal}>
          <RevealIcon className={s.actionIcon} strokeWidth={1.75} aria-hidden="true" />
          {t('files.reveal')}
        </Button>
      )}
    </div>
  )
}
