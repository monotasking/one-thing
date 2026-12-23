import { registerBlock } from '../../registry'
import { Code } from './Code'
import { isRunnableCode, runnableScriptOf } from './runnable'

registerBlock({
  kind: 'code',
  presentation: 'object',
  eave: 'hover',
  fullHeight: true,
  stream: { midway: 'grow', settled: 'same', failure: 'source', identity: 'origin', geometry: 'flow' },
  Component: Code,
  chrome: (model) => ({ id: model.lang ?? undefined, meta: model.file }),
  actions: (model) =>
    isRunnableCode(model)
      ? [
          { verb: 'run', shell: 'bash', script: runnableScriptOf(model.source) },
          { verb: 'copy', what: 'source', text: model.source },
        ]
      : [{ verb: 'copy', what: 'source', text: model.source }],
}, import.meta.hot)
