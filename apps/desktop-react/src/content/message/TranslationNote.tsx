import { memo, useMemo } from 'react'
import { ChevronDown } from '../../components/icons'
import type { ProjectedTranslation } from '../../data/chat-view-types'
import { useT } from '../../i18n'
import { Fold, FoldBody, FoldTrigger } from '../../ui/Fold'
import { blockKey } from '../assemble/key'
import { BlockView } from '../blocks/BlockView'
import chat from '../ChatStream.module.css'
import { parseMarkdown } from '../markdown/parse'
import s from './TranslationNote.module.css'

export const TranslationNote = memo(function TranslationNote({
  sessionId,
  messageId,
  translation,
}: {
  sessionId: string
  messageId: string
  translation: ProjectedTranslation
}) {
  const t = useT()
  const blocks = useMemo(() => parseMarkdown(translation.text), [translation.text])
  const origin = `${messageId}#translation`
  return (
    <Fold defaultOpen>
      <section className={s.note} data-testid="chat-translation" aria-label={t('chat.translation')}>
        <FoldTrigger className={s.head}>
          <span className={s.label}>{t('chat.translation')}</span>
          <span className={s.target}>{translation.target}</span>
          <ChevronDown className={s.chevron} strokeWidth={1.9} aria-hidden="true" />
        </FoldTrigger>
        <FoldBody className={`${chat.row} typeset ${s.body}`} data-testid="chat-translation-body">
          {blocks.map(({ block, offset }, index) => (
            <BlockView key={blockKey(origin, index, block, offset)} block={block} ctx={{ messageId: origin, streaming: false, sessionId }} />
          ))}
        </FoldBody>
      </section>
    </Fold>
  )
})
