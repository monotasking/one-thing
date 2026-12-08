import { useRef } from 'react'
import { useT } from '../../i18n'
import { IconButton } from '../../ui/IconButton'
import { resolveIcon, X } from '../../components/icons'
import { useCardStackOpen } from '../../ui/card-stack'
import { useComposerStoreOf } from '../store'
import { useComposerSessionId } from '../session-context'
import { fileExt, layoutAttachments } from '../transitions'
import s from './Composer.module.css'

const FileIcon = resolveIcon('FolderTree')

export function AttachmentStack() {
  const t = useT()
  const sessionId = useComposerSessionId()
  const attachments = useComposerStoreOf(sessionId, (st) => st.attachments)
  const open = useComposerStoreOf(sessionId, (st) => st.attOpen)
  const setOpen = useComposerStoreOf(sessionId, (st) => st.setAttOpen)
  const remove = useComposerStoreOf(sessionId, (st) => st.removeAttachment)
  const stackRef = useRef<HTMLDivElement>(null)
  const gesture = useCardStackOpen(stackRef, open, setOpen)

  if (attachments.length === 0) return null

  const layout = layoutAttachments(attachments, open)
  const byId = new Map(attachments.map((a) => [a.id, a]))

  return (
    <div className={s.attFloat}>
      <div
        ref={stackRef}
        className={open ? `${s.attStack} ${s.attStackOpen}` : s.attStack}
        style={{ width: layout.stackWidth === null ? '100%' : `${layout.stackWidth}px` }}
        aria-label={t('composer.attachments')}
        onMouseEnter={gesture.onMouseEnter}
        onMouseLeave={gesture.onMouseLeave}
      >
        <div className={s.attRow} style={{ width: `${layout.rowWidth}px` }}>
          {layout.cards.map((card) => {
            const a = byId.get(card.id)
            if (!a) return null
            const cls = [s.attCard, a.url ? s.attPhoto : s.attDoc, card.hidden ? s.attHidden : '']
              .filter(Boolean)
              .join(' ')
            return (
              <span
                key={card.id}
                className={cls}
                style={{
                  left: `${card.left}px`,
                  transform: `rotate(${card.rotate}deg)`,
                  zIndex: card.zIndex,
                }}
              >
                {a.url ? (
                  <span
                    className={s.attPhotoImg}
                    style={{ backgroundImage: `url(${a.url})` }}
                    role="img"
                    aria-label={a.name}
                  />
                ) : (
                  <>
                    <FileIcon className={s.attDocIcon} strokeWidth={1.7} aria-hidden="true" />
                    <span className={s.attDocName}>{a.name}</span>
                    <span className={s.attDocExt}>{fileExt(a.name)}</span>
                  </>
                )}
                
                <IconButton
                  icon={X}
                  size="xs"
                  tip={false}
                  className={s.attX}
                  label={t('composer.removeAttachment')}
                  onClick={() => remove(card.id)}
                />
              </span>
            )
          })}
          
          <span className={open ? `${s.attCount} ${s.attCountHidden}` : s.attCount}>
            {attachments.length}
          </span>
        </div>
      </div>
    </div>
  )
}
