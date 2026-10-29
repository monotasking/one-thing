import { memo, useMemo } from 'react'
import { useT } from '../../i18n'
import { blockKey } from '../assemble/key'
import { BlockView } from '../blocks/BlockView'
import chat from '../ChatStream.module.css'
import { parseMarkdown } from '../markdown/parse'
import s from './Settings.module.css'

const SAMPLE_MESSAGE_ID = 'reading-sample'

export const ReadingSample = memo(function ReadingSample() {
  const t = useT()
  const answer = t('settings.readingSampleAnswer')
  const blocks = useMemo(() => parseMarkdown(answer), [answer])

  return (
    <div className={s.readingSample} data-testid="reading-sample">
      <div className={chat.user}>{t('settings.readingSampleQuestion')}</div>
      <div className={`${chat.row} typeset`}>
        {blocks.map(({ block, offset }, index) => (
          <BlockView
            key={blockKey(SAMPLE_MESSAGE_ID, index, block, offset)}
            block={block}
            ctx={{ messageId: SAMPLE_MESSAGE_ID, streaming: false }}
          />
        ))}
      </div>
    </div>
  )
})
