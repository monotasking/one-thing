import { createElement, useEffect, useState } from 'react'
import { blockKey } from '../../assemble/key'
import { forgetMarkdownFrame, markdownToFrame } from '../../assemble/markdown'
import { BlockView } from '../../blocks/BlockView'
import { StreamingReveal } from '../../blocks/inline/StreamingReveal'
import { currentMotionTier, streamingTextMs } from '../../../components/motion'
import { useReportReveal, useRevealProgress } from '../../text/reveal-progress'
import { usePacedText } from '../../text/use-paced-text'
import {
  registerSegment,
  type NodeOf,
  type ProduceCtx,
  type SegmentOf,
  type SegmentViewProps,
} from '../registry'


function produce(node: NodeOf<'text'>, ctx: ProduceCtx): SegmentOf<'rich-text'> | null {
  if (!ctx.live) {
    const { blocks, offsets, ids } = markdownToFrame(ctx.id, node.text, false)
    if (blocks.length === 0) return null
    return { kind: 'rich-text', blocks, offsets, ids, text: node.text }
  }

  if (node.text === '') return null
  return { kind: 'rich-text', blocks: [], offsets: [], live: true, text: node.text, ...(ctx.isLast ? {} : { closed: true }) }
}

function RichTextView({ model, segmentKey, ctx }: SegmentViewProps<SegmentOf<'rich-text'>>) {
  const live = model.live === true && model.text !== undefined
  const source = model.text ?? ''
  const [lingering, setLingering] = useState(live)
  if (live && !lingering) setLingering(true)
  const moving = currentMotionTier() !== 'none'
  const flowing = live || (lingering && moving && model.text !== undefined)
  const animate = flowing && moving
  const progress = useRevealProgress()
  const fromStart = progress?.fromStart(segmentKey) ?? false

  const { text: paced, caughtUp } = usePacedText(source, {
    enabled: animate,
    closed: !live || model.closed === true,
    fromStart,
  })
  useReportReveal(progress, segmentKey, {
    flowing: animate,
    started: paced.trim() !== '',
    caughtUp,
    length: source.length,
  })

  const finished = flowing && !live && caughtUp
  useEffect(() => {
    if (!finished) return
    const timer = setTimeout(() => setLingering(false), streamingTextMs())
    return () => clearTimeout(timer)
  }, [finished])

  useEffect(() => {
    if (!flowing) return
    return () => forgetMarkdownFrame(segmentKey)
  }, [flowing, segmentKey])

  const frame = flowing
    ? markdownToFrame(segmentKey, paced, true)
    : { blocks: model.blocks, offsets: model.offsets, ids: model.ids }

  return createElement(
    StreamingReveal,
    {
      active: animate,
      children: frame.blocks.map((block, index) =>
        createElement(BlockView, {
          key: blockKey(segmentKey, index, block, frame.offsets[index], frame.ids?.[index]),
          block,
          ctx,
        }),
      ),
    },
  )
}

registerSegment({
  kind: 'rich-text',
  node: 'text',
  produce,
  View: RichTextView,
  geometry: { liveForm: 'grow', settle: 'same-height', shrink: 'never' },
  prose: (model) =>
    model.live === true ? (model.text?.length ?? 0) > 0 : model.blocks.length > 0,
}, import.meta.hot)
