import { memo, useMemo } from 'react'
import type { CSSProperties } from 'react'
import { useT } from '../../i18n'
import { readingVars, type ReadingMetrics } from '../../reading/types'
import { blockKey } from '../assemble/key'
import { BlockView } from '../blocks/BlockView'
import chat from '../ChatStream.module.css'
import { parseMarkdown } from '../markdown/parse'
import s from './Settings.module.css'

const SAMPLE_MESSAGE_ID = 'reading-sample'

const SampleBody = memo(function SampleBody() {
  const t = useT()
  const answer = t('settings.readingSampleAnswer')
  const blocks = useMemo(() => parseMarkdown(answer), [answer])

  return (
    <div className={`${chat.row} typeset`}>
      {blocks.map(({ block, offset }, index) => (
        <BlockView
          key={blockKey(SAMPLE_MESSAGE_ID, index, block, offset)}
          block={block}
          ctx={{ messageId: SAMPLE_MESSAGE_ID, streaming: false }}
        />
      ))}
    </div>
  )
})

export function ReadingSample({ metrics }: { metrics: ReadingMetrics }) {
  return (
    <div className={s.readingPreview}>
      <div
        className={s.readingSample}
        data-testid="reading-sample"
        data-reading-preview=""
        style={readingVars(metrics) as CSSProperties}
      >
        <SampleBody />
      </div>
    </div>
  )
}
