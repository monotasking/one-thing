import { registerBlock } from '../../registry'
import { Sources } from './Sources'

registerBlock({
  kind: 'sources',
  presentation: 'flow',
  stream: { midway: 'grow', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Sources,
}, import.meta.hot)
