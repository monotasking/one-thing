import { registerBlock } from '../../registry'
import { Terminal } from './Terminal'

registerBlock({
  kind: 'terminal',
  presentation: 'flow',
  stream: { midway: 'grow', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Terminal,
}, import.meta.hot)
