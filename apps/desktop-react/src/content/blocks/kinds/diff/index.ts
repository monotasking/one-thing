import { registerBlock } from '../../registry'
import { Diff } from './Diff'

registerBlock({
  kind: 'diff',
  presentation: 'object',
  stream: { midway: 'hold', settled: 'swap', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Diff,
  chrome: (model) => ({ id: 'diff', meta: model.file, stat: model.stat }),
  actions: (model) => [{ verb: 'copy', what: 'source', text: model.source }],
}, import.meta.hot)
