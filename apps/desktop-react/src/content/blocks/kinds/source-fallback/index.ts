import { registerBlock } from '../../registry'
import { SourceFallback } from './SourceFallback'

registerBlock({
  kind: 'source-fallback',
  presentation: 'object',
  stream: { midway: 'hold', settled: 'same', failure: 'honest', identity: 'origin', geometry: 'flow' },
  Component: SourceFallback,
  chrome: (model) => ({ id: model.reason }),
  actions: (model) => [{ verb: 'copy', what: 'source', text: model.source }],
}, import.meta.hot)
