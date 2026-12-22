import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { segmentKey } from '../assemble'
import type { BlockCtx } from '../blocks/registry'
import type { SegmentModel } from '../model/segments'
import { SegmentView } from '../SegmentView'
import { RevealProgress, RevealProgressContext } from '../text/reveal-progress'
import { ToolCard, ToolStatusHead } from '../tools/ToolCard'

export function TurnReply({
  messageId,
  segments: all,
  streaming,
  ctx,
  groupable = true,
  arriving = false,
  awaitingReply = false,
}: {
  messageId: string
  segments: readonly SegmentModel[]
  streaming: boolean
  ctx: BlockCtx
  groupable?: boolean
  arriving?: boolean
  awaitingReply?: boolean
}) {
  const [progress] = useState(
    () => new RevealProgress(new Set(arriving ? [] : all.map((segment, index) => segmentKey(messageId, index, segment)))),
  )
  useSyncExternalStore(progress.subscribe, progress.getVersion, progress.getVersion)
  const revealed = useRef(0)
  const segments = all.slice(0, Math.max(revealed.current, revealableCount(all, messageId, progress)))
  useLayoutEffect(() => {
    revealed.current = segments.length
  })
  const open = groupable && streaming ? openToolGroupIndex(segments) : -1
  const lastStatus = useRef<TurnStatus | undefined>(arriving ? 'waiting' : undefined)
  const last = segments[segments.length - 1]
  const unstarted = last !== undefined && progress.isUnstarted(segmentKey(messageId, segments.length - 1, last), last)
  const current = groupable && streaming && open < 0 ? turnStatus(segments) ?? (awaitingReply ? 'waiting' : undefined) : undefined
  const status = current ?? (groupable && unstarted ? lastStatus.current : undefined)
  useLayoutEffect(() => {
    lastStatus.current = status
  }, [status])
  return (
    <RevealProgressContext.Provider value={progress}>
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
    </RevealProgressContext.Provider>
  )
}

type TurnStatus = 'thinking' | 'waiting'

function revealableCount(segments: readonly SegmentModel[], messageId: string, progress: RevealProgress): number {
  const blocked = segments.findIndex((segment, index) => progress.isBehind(segmentKey(messageId, index, segment), segment))
  return blocked < 0 ? segments.length : blocked + 1
}

function openToolGroupIndex(segments: readonly SegmentModel[]): number {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]
    if (segment.kind === 'tool-group') return index
    if (segment.kind !== 'thinking') return -1
  }
  return -1
}

function turnStatus(segments: readonly SegmentModel[]): TurnStatus | undefined {
  const last = segments[segments.length - 1]
  if (last === undefined) return 'waiting'
  if (last.kind === 'thinking' && last.thinking) return 'thinking'
  return undefined
}
