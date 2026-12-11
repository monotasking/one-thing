import { createElement, useEffect } from 'react'
import { blockKey } from '../../assemble/key'
import { forgetMarkdownFrame, markdownToFrame } from '../../assemble/markdown'
import { BlockView } from '../../blocks/BlockView'
import { StreamingReveal } from '../../blocks/inline/StreamingReveal'
import { currentMotionTier } from '../../../components/motion'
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
    return { kind: 'rich-text', blocks, offsets, ids }
  }

  if (node.text === '') return null
  return { kind: 'rich-text', blocks: [], offsets: [], live: true, text: node.text }
}

function RichTextView({ model, segmentKey, ctx }: SegmentViewProps<SegmentOf<'rich-text'>>) {
  const live = model.live === true && model.text !== undefined
  const animate = live && currentMotionTier() !== 'none'
  const paced = usePacedText(model.text ?? '', animate)

  useEffect(() => {
    if (!live) return
    return () => forgetMarkdownFrame(segmentKey)
  }, [live, segmentKey])

  const frame = live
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
