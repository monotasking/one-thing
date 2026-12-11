import { registerBlock } from '../../registry'
import { Properties } from './Properties'

registerBlock({
  kind: 'properties',
  presentation: 'flow',
  stream: { midway: 'hold', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Properties,
}, import.meta.hot)
