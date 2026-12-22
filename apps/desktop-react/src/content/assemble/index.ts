import { perfSpan } from '../../services/perf'
import type { ProjectedMessage } from '../../data/chat-view-types'
import { messageStamp } from '../../data/chat-materialize'
import type { SegmentModel } from '../model/segments'
import '../segments'
import { claimSegment, segmentDefForNode } from '../segments/registry'
import { isRefCall } from '../message-refs'
import { anchorMessage } from './anchor'
import { endsWithThinking, groupNodes, holdsLastNode } from './group'


const CACHE = new WeakMap<ProjectedMessage, SegmentModel[]>()

const LRU_CAPACITY = 2000
const LRU = new Map<string, SegmentModel[]>()

export function assembleMessage(message: ProjectedMessage): SegmentModel[] {
  const cached = CACHE.get(message)
  if (cached) return cached
  const stamp = messageStamp(message)
  if (stamp !== undefined) {
    const reused = LRU.get(stamp)
    if (reused) {
      LRU.delete(stamp)
      LRU.set(stamp, reused)
      CACHE.set(message, reused)
      return reused
    }
  }
  const segments = perfSpan('assemble', () => runPipeline(message))
  CACHE.set(message, segments)
  if (stamp !== undefined) {
    LRU.set(stamp, segments)
    if (LRU.size > LRU_CAPACITY) {
      const oldest = LRU.keys().next()
      if (!oldest.done) LRU.delete(oldest.value)
    }
  }
  return segments
}

export function __resetAssembleCacheForTests(): void {
  LRU.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => __resetAssembleCacheForTests())
}

function runPipeline(message: ProjectedMessage): SegmentModel[] {
  const claimed = claimSegment(message)
  if (claimed) return [claimed]

  const segments: SegmentModel[] = []

  const anchored = anchorMessage(message)
  const lastAnchored = anchored[anchored.length - 1]
  const nodes = groupNodes(anchored.filter((node) => node.node !== 'tool' || !isRefCall(node.call)))
  const live = message.isStreaming === true
  const thinking = live && endsWithThinking(anchored)
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]
    const segment = segmentDefForNode(node).produce(node, {
      id: `${message.id}#${segments.length}`,
      live,
      isLast: holdsLastNode(node, lastAnchored),
      thinking,
    })
    if (segment) segments.push(segment)
  }

  return segments
}

export { segmentKey, blockKey } from './key'
