import { textLatest, textPreview, textToFrame } from '../../assemble/text'
import {
  registerSegment,
  type NodeOf,
  type ProduceCtx,
  type SegmentOf,
  type SegmentViewProps,
} from '../registry'

function produce(node: NodeOf<'reasoning'>, ctx: ProduceCtx): SegmentOf<'thinking'> {
  const { blocks, tail } = textToFrame(ctx.id, node.text, ctx.live)
  return {
    kind: 'thinking',
    blocks,
    tail,
    live: ctx.live,
    thinking: ctx.live && ctx.isLast,
    preview: textPreview(blocks, tail),
    latest: textLatest(blocks, tail),
  }
}

function ThinkingView() {
  return null
}

registerSegment({
  kind: 'thinking',
  node: 'reasoning',
  produce,
  View: ThinkingView,
  geometry: { liveForm: 'fixed', settle: 'same-height', shrink: 'user-only' },
}, import.meta.hot)
