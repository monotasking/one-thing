import { segmentKey } from '../assemble'
import type { BlockCtx } from '../blocks/registry'
import type { SegmentModel } from '../model/segments'
import { SegmentView } from '../SegmentView'
import { ToolCard, ToolStatusHead } from '../tools/ToolCard'

export function TurnReply({
  messageId,
  segments,
  streaming,
  ctx,
  groupable = true,
}: {
  messageId: string
  segments: readonly SegmentModel[]
  streaming: boolean
  ctx: BlockCtx
  groupable?: boolean
}) {
  const open = groupable && streaming ? openToolGroupIndex(segments) : -1
  const status = groupable && streaming && open < 0 ? turnStatus(segments) : undefined
  return (
    <>
      {segments.map((segment, index) => {
        const key = segmentKey(messageId, index, segment)
        if (groupable && segment.kind === 'tool-group') {
          return (
            <ToolCard
              key={key}
              card={segment.card}
              ctx={ctx}
              settled={index !== open}
              expandAggregates
              flipHeight={false}
            />
          )
        }
        return <SegmentView key={key} segment={segment} segmentKey={key} ctx={ctx} />
      })}
      {status !== undefined && <ToolStatusHead key="turn-status" thinking={status === 'thinking'} />}
    </>
  )
}

function openToolGroupIndex(segments: readonly SegmentModel[]): number {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]
    if (segment.kind === 'tool-group') return index
    if (segment.kind !== 'thinking') return -1
  }
  return -1
}

function turnStatus(segments: readonly SegmentModel[]): 'thinking' | 'waiting' | undefined {
  const last = segments[segments.length - 1]
  if (last === undefined) return 'waiting'
  if (last.kind === 'thinking' && last.thinking) return 'thinking'
  return undefined
}
