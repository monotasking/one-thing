import { useId, useMemo, useRef, useState } from 'react'
import { useT } from '../../i18n'
import { CARD_FLIP_MS } from '../../components/motion'
import { ButtonBase } from '../../ui/ButtonBase'
import { useFlipHeight } from '../../ui/flip-height'
import { segmentKey } from '../assemble/key'
import type { BlockCtx } from '../blocks/registry'
import type { ResearchEpisodeModel, SegmentModel } from '../model/segments'
import { FaviconStack } from './Favicon'
import { ResearchList, useAnchoredToggle } from './ResearchSegment'
import { stackDomains } from './episode'
import s from './Research.module.css'

export function MessageSourceFoot({
  segments,
  messageId,
  ctx,
}: {
  segments: readonly SegmentModel[]
  messageId: string
  ctx: BlockCtx
}) {
  const t = useT()
  const foots = useMemo(() => researchFoots(segments, messageId), [segments, messageId])
  const [openId, setOpenId] = useState<string | null>(null)
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set())
  const boxRef = useRef<HTMLDivElement>(null)
  useFlipHeight(boxRef, openId ?? 'closed', { durVar: '--dur-card-flip', durMs: CARD_FLIP_MS })
  const baseId = useId()
  const anchored = useAnchoredToggle(boxRef)

  if (foots.length === 0) return null

  const toggle = (id: string) => {
    setOpenId(anchored(openId !== id) ? id : null)
    if (!seen.has(id)) setSeen(new Set(seen).add(id))
  }

  return (
    <div ref={boxRef} className={s.footBox} data-testid="research-foot" data-slot="research">
      <div className={s.foot}>
        {foots.map((foot) => (
          <ButtonBase
            key={foot.id}
            className={s.footPill}
            onClick={() => toggle(foot.id)}
            aria-expanded={openId === foot.id}
            aria-controls={seen.has(foot.id) ? `${baseId}-${foot.id}` : undefined}
          >
            <FaviconStack domains={foot.domains} />
            {t('chat.research.sources', { n: foot.count })}
          </ButtonBase>
        ))}
      </div>
      {foots.map((foot) =>
        seen.has(foot.id) ? (
          <div
            key={foot.id}
            id={`${baseId}-${foot.id}`}
            className={s.footList}
            hidden={openId !== foot.id}
          >
            <ResearchList t={t} episode={foot.episode} ctx={ctx} anchorRef={boxRef} />
          </div>
        ) : null,
      )}
    </div>
  )
}

export interface ResearchFoot {
  id: string
  count: number
  domains: string[]
  episode: ResearchEpisodeModel
}

export function researchFoots(
  segments: readonly SegmentModel[],
  messageId: string,
): ResearchFoot[] {
  const out: ResearchFoot[] = []
  segments.forEach((segment, index) => {
    if (segment.kind !== 'research') return
    const { episode } = segment
    if (episode.running || episode.sources.length === 0) return
    out.push({
      id: segmentKey(messageId, index, segment),
      count: episode.sources.length,
      domains: stackDomains(episode.sources),
      episode,
    })
  })
  return out
}
