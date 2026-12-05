import { useCallback, useState } from 'react'
import type { ReactElement } from 'react'
import { segmentKey } from '../assemble'
import type { BlockCtx } from '../blocks/registry'
import type { SegmentModel } from '../model/segments'
import { SegmentView } from '../SegmentView'
import { ToolCard } from '../tools/ToolCard'
import { hasWorkSegment, isAnswerSegment, splitTurnSegments } from './turn-split'
import { WorkingGroupEnd, WorkingGroupHead } from './WorkingGroup'

export function TurnReply({
  messageId,
  segments,
  streaming,
  startedAt,
  ctx,
  groupable = true,
}: {
  messageId: string
  segments: readonly SegmentModel[]
  streaming: boolean
  startedAt: number
  ctx: BlockCtx
  groupable?: boolean
}) {
  const [retired, setRetired] = useState(!streaming)
  const [wasStreaming, setWasStreaming] = useState(streaming)
  if (streaming !== wasStreaming) {
    setWasStreaming(streaming)
    if (streaming) setRetired(false)
  }
  const onRetire = useCallback(() => setRetired(true), [])

  const flat = () => (
    <>
      {segments.map((segment, index) => {
        const key = segmentKey(messageId, index, segment)
        return <SegmentView key={key} segment={segment} segmentKey={key} ctx={ctx} />
      })}
    </>
  )

  if (!groupable) return flat()

  const split = splitTurnSegments(segments)
  const working = split.process.some((segment) => segment.kind !== 'thinking' && !isAnswerSegment(segment))
  const answering = segments.length > 0 && !hasWorkSegment(split.process)
  const settled = retired || (streaming && !working && answering)
  if (settled && !retired) setRetired(true)
  if (!working && settled) return flat()
  const retire = !working && !streaming

  const finalFrom = segments.length - split.final.length
  const endKey = `turn-fold-end:${finalFrom}`
  const items: ReactElement[] = [
    <WorkingGroupHead
      key="turn-fold-head"
      process={split.process}
      streaming={streaming}
      hasFinal={split.final.length > 0}
      retire={retire}
      startedAt={startedAt}
      ctx={ctx}
      onRetire={onRetire}
    />,
  ]
  segments.forEach((segment, index) => {
    if (index === finalFrom) items.push(<WorkingGroupEnd key={endKey} />)
    const key = segmentKey(messageId, index, segment)
    if (segment.kind === 'tool-group') {
      items.push(
        <ToolCard key={key} card={segment.card} ctx={ctx} headerless forceOpen expandAggregates flipHeight={false} />,
      )
      return
    }
    items.push(<SegmentView key={key} segment={segment} segmentKey={key} ctx={ctx} />)
  })
  if (finalFrom === segments.length) items.push(<WorkingGroupEnd key={endKey} />)
  return <>{items}</>
}
