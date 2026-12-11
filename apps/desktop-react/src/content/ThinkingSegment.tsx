import { memo, useRef, useState } from 'react'
import { CARD_FLIP_MS, currentMotionTier } from '../components/motion'
import { useT } from '../i18n'
import { Fold, FoldTrigger } from '../ui/Fold'
import { useFlipHeight } from '../ui/flip-height'
import { useGeometryReport } from './geometry-report'
import { thoughtHeights } from './thought-heights'
import s from './SegmentView.module.css'
import type { TextBlock } from './text/text-stream'


const ThoughtBlock = memo(function ThoughtBlock({ text }: { text: string }) {
  return <p className={s.thoughtBlock}>{text}</p>
})

export function ThinkingSegment({
  blocks,
  tail,
  thinking,
  preview,
  latest,
}: {
  blocks: readonly TextBlock[]
  tail: string
  thinking: boolean
  preview: string
  latest: string
}) {
  const t = useT()
  const report = useGeometryReport()
  const [expanded, setExpanded] = useState(false)

  const boxRef = useRef<HTMLElement>(null)
  useFlipHeight(boxRef, expanded ? 'open' : 'closed', {
    book: thoughtHeights,
    durVar: '--dur-card-flip',
    durMs: CARD_FLIP_MS,
  })

  return (
    <Fold
      open={expanded}
      onOpenChange={(open) => setExpanded(report.toggle({
        el: boxRef.current,
        open,
        durationMs: currentMotionTier() === 'none' ? 0 : CARD_FLIP_MS,
      }))}
    >
      <FoldTrigger
        ref={boxRef}
        className={expanded ? `${s.thought} ${s.thoughtOpen}` : s.thought}
        aria-label={t('chat.thought')}
        data-slot="thought"
        data-testid="chat-thought"
      >
        {expanded ? (
          <>
            {blocks.map((block) => (
              <ThoughtBlock key={block.id} text={block.text} />
            ))}
            
            {tail !== '' && <p className={s.thoughtBlock}>{tail}</p>}
          </>
        ) : (
          <p
            className={s.thoughtPreview}
            data-live={thinking ? '' : undefined}
            data-thinking-shimmer={thinking ? '' : undefined}
          >
            <span className={s.thoughtLine}>{thinking ? latest : preview}</span>
          </p>
        )}
      </FoldTrigger>
    </Fold>
  )
}
